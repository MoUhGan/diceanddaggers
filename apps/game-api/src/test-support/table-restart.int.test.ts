/**
 * T2.22 — a full table against a REAL game-api process: the DM, a co-DM, a spectator and
 * FIVE players, each with their own eligible chosen character (made, submitted and chosen
 * through the API with the play gate ON). Players place and move their tokens at the same
 * time; every connected client converges on the same board. Then the server is killed
 * without warning and restarted: everyone reconnects to identical game state and identical
 * sheets, live play carries on, and campaign B stays invisible throughout.
 * (Browser-level version with throttling and a one-week resume: T2.39.)
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { GameAck, SnapshotAck, noGrants, type Snapshot } from '@vtt/shared';
import type pg from 'pg';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey, signTestToken } from '../security/test-tokens.js';
import { createCanaries } from './secret-canary.js';
import { startServer, type ServerProcess } from './server-process.js';
import { createWorld, type World } from './world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let w: World;
let server: ServerProcess | null = null;
const canary = createCanaries('TABLE');
const HIDDEN = canary.text('hidden monster');
const B_SCENE = canary.text('B scene');
const B_TOKEN = canary.text('B token');

function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
const A = () => w.campaigns.A.id;
const B = () => w.campaigns.B.id;

type Person = { profileId: string; token(): Promise<string> };
const people: Record<string, Person> = {};
const extraAuthIds: string[] = [];
const PLAYERS = ['bob', 'erin', 'finn', 'gwen', 'hal'] as const;
const EVERYONE = ['alice', 'carmen', 'drew', ...PLAYERS] as const;
type Who = (typeof EVERYONE)[number];

async function addPlayer(name: string): Promise<Person> {
  const authUserId = `fx-${name}-${randomUUID().slice(0, 8)}`;
  const sid = `fx-s-${authUserId}`;
  extraAuthIds.push(authUserId);
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)`,
    [authUserId, name, `${authUserId}@example.test`],
  );
  const profileId = must(
    (
      await pool.query<{ id: string }>(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $2) RETURNING id`,
        [authUserId, name],
      )
    ).rows[0],
  ).id;
  await pool.query(
    `INSERT INTO session (id, user_id, token, expires_at, updated_at)
     VALUES ($1, $2, $3, now() + interval '2 hours', now())`,
    [sid, authUserId, `fx-tok-${sid}`],
  );
  return { profileId, token: () => signTestToken({ key, sub: authUserId, sid }) };
}

async function rest(who: Who, method: string, path: string, body?: unknown, headers = {}) {
  const res = await fetch(`${must(server).url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await must(people[who]).token()}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, json: res.status === 204 ? null : ((await res.json()) as unknown) };
}
const data = <T>(r: { json: unknown }) => (r.json as { data: T }).data;

/** A connected client: its socket, everything it heard, and the board it has built. */
type Client = { s: Socket; heard: { name: string; data: unknown }[]; board: Map<string, string> };
const clients = new Map<Who, Client>();
const pos = (p: { x: number; y: number }) => `${p.x},${p.y}`;

async function join(who: Who, campaignId = A()): Promise<{ c: Client; snap: Snapshot }> {
  const s = connect(must(server).url, {
    transports: ['websocket'],
    extraHeaders: { origin: env.webOrigin },
    reconnection: false,
    auth: { token: await must(people[who]).token() },
  });
  await new Promise<void>((res, rej) => {
    s.once('connect', () => res());
    s.once('connect_error', rej);
  });
  const c: Client = { s, heard: [], board: new Map() };
  s.onAny((name: string, d: unknown) => {
    if (name.startsWith('presence.')) return;
    c.heard.push({ name, data: d });
    const t = (d as { token?: { id: string; position: { x: number; y: number } } }).token;
    if (t && (name === 'token.created' || name === 'token.moved'))
      c.board.set(t.id, pos(t.position));
  });
  const ack = SnapshotAck.parse(
    await s.timeout(8_000).emitWithAck('campaign.join', { protocolVersion: 1, campaignId }),
  );
  if (!ack.ok) {
    s.disconnect();
    throw Object.assign(new Error(`${who} could not join`), { code: ack.error.code });
  }
  for (const t of ack.snapshot.tokens) c.board.set(t.id, pos(t.position));
  if (campaignId === A()) clients.set(who, c);
  return { c, snap: ack.snapshot };
}
const command = async (who: Who, type: string, payload: unknown, expectedVersion?: string) =>
  GameAck.parse(
    await must(clients.get(who))
      .s.timeout(8_000)
      .emitWithAck(type, {
        protocolVersion: 1,
        commandId: randomUUID(),
        campaignId: A(),
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        payload,
      }),
  );
const closeAll = () => {
  for (const c of clients.values()) c.s.disconnect();
  clients.clear();
};
async function until(cond: () => boolean, what: string, ms = 8_000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Everyone's REST snapshot and character list, minus per-process/request ids. */
async function everything(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const who of EVERYONE) {
    const snap = await rest(who, 'GET', `/api/campaigns/${A()}/snapshot`);
    const sheets = await rest(who, 'GET', `/api/campaigns/${A()}/actors?kind=pc`);
    const ready = await rest(who, 'GET', `/api/campaigns/${A()}/character-readiness`);
    out[who] = {
      snapshot: { status: snap.status, data: { ...data<object>(snap), viewCursor: '-' } },
      sheets: { status: sheets.status, data: data(sheets) },
      readiness: { status: ready.status, data: data(ready) },
    };
  }
  return out;
}

let scene = '';
const pcOf: Record<string, string> = {};
const tokenOf: Record<string, string> = {};
const versionOf: Record<string, string> = {};

/** All five players move their own tokens at once; returns the expected board. */
async function moveRound(row: number): Promise<Map<string, string>> {
  const expected = new Map<string, string>();
  const acks = await Promise.all(
    PLAYERS.map((p, i) => {
      const position = { x: i * 2 + 0.5, y: row + 0.5 };
      expected.set(must(tokenOf[p]), pos(position));
      return command(p, 'token.move', { tokenId: tokenOf[p], position }, versionOf[p]);
    }),
  );
  for (const [i, a] of acks.entries()) {
    expect(a, PLAYERS[i]).toMatchObject({ ok: true, wasDuplicate: false });
    if (a.ok) versionOf[must(PLAYERS[i])] = must(a.resourceVersion);
  }
  return expected;
}
const converged = (expected: Map<string, string>) => () =>
  [...clients.values()].every((c) => [...expected].every(([id, p]) => c.board.get(id) === p));

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  w = await createWorld(pool, key); // the character play gate stays ON
  for (const n of ['alice', 'bob', 'carmen', 'drew', 'erin'] as const) people[n] = w.people[n];
  for (const n of ['finn', 'gwen', 'hal']) people[n] = await addPlayer(n);
  const none = JSON.stringify({ schemaVersion: 1, grants: noGrants() });
  for (const n of ['erin', 'finn', 'gwen', 'hal']) {
    await pool.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'player', $3)`,
      [A(), must(people[n]).profileId, none],
    );
  }
  await w.grant('A', 'carmen', ['scene.manage', 'actor.manage_all']);
  server = await startServer(key);
}, 90_000);
afterAll(async () => {
  closeAll();
  await server?.stop();
  await w?.cleanup();
  await pool.query(
    `DELETE FROM http_idempotency_keys WHERE profile_id IN (
                      SELECT id FROM profiles WHERE auth_user_id = ANY($1))`,
    [extraAuthIds],
  );
  await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [extraAuthIds]);
  await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [extraAuthIds]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [extraAuthIds]);
  await pool.end();
});

describe('a DM, a co-DM, a spectator and five players (T2.22)', () => {
  it('every player makes, submits and chooses a character through the API and becomes eligible', async () => {
    for (const [i, p] of PLAYERS.entries()) {
      const made = await rest(
        p,
        'POST',
        `/api/campaigns/${A()}/actors`,
        {
          name: `Hero ${i + 1}`,
          classLabel: 'Fighter',
          speciesLabel: 'Human',
          backgroundLabel: 'Soldier',
          level: 1,
          abilityScores: { str: 15, dex: 12, con: 14, int: 10, wis: 11, cha: 8 },
          hpMax: 12,
          hpCurrent: 12,
          armorClass: 16,
          speed: { walk: 30 },
          backstory: canary.text(`backstory ${p}`),
        },
        { 'idempotency-key': randomUUID() },
      );
      expect(made.status, p).toBe(201);
      const id = data<{ sheet: { id: string } }>(made).sheet.id;
      pcOf[p] = id;
      const sub = await rest(p, 'POST', `/api/campaigns/${A()}/actors/${id}/submit`, undefined, {
        'if-match': '"0"',
      });
      expect(sub.status, p).toBe(200);
      expect((await rest(p, 'POST', `/api/campaigns/${A()}/actors/${id}/select`)).status).toBe(200);
    }
    const ready = data<{ view: string; players: { eligible: boolean }[] }>(
      await rest('alice', 'GET', `/api/campaigns/${A()}/character-readiness`),
    );
    expect(ready.players).toHaveLength(5);
    expect(ready.players.every((r) => r.eligible)).toBe(true);
  }, 60_000);

  it('the DM sets the table; a hidden monster and campaign B content exist but stay out of sight', async () => {
    const made = await rest(
      'alice',
      'POST',
      `/api/campaigns/${A()}/scenes`,
      { name: 'Crossroads', dimensions: { widthPixels: 600, heightPixels: 400 } },
      { 'idempotency-key': randomUUID() },
    );
    scene = data<{ id: string }>(made).id;
    await join('alice');
    expect(await command('alice', 'scene.activate', { sceneId: scene })).toMatchObject({
      ok: true,
    });
    expect(
      await command('alice', 'token.create', {
        sceneId: scene,
        label: HIDDEN,
        position: { x: 10.5, y: 6.5 },
        visibility: 'dm',
      }),
    ).toMatchObject({ ok: true });

    // Campaign B (Bob is its DM, Erin plays there too) has its own scene and token.
    const bScene = data<{ id: string }>(
      await rest(
        'bob',
        'POST',
        `/api/campaigns/${B()}/scenes`,
        { name: B_SCENE, dimensions: { widthPixels: 300, heightPixels: 300 } },
        { 'idempotency-key': randomUUID() },
      ),
    ).id;
    await pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
      B(),
      bScene,
    ]);
    const bTok = must(
      (
        await pool.query<{ id: string }>(
          `INSERT INTO tokens (campaign_id, scene_id, layer_id, label, position_x, position_y)
           SELECT $1, $2, id, $3, 1.5, 1.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
          [B(), bScene, B_TOKEN],
        )
      ).rows[0],
    ).id;
    canary.id('B scene', bScene);
    canary.id('B token', bTok);
  });

  it('everyone joins; all five place their characters at once — one token each, seen by all', async () => {
    for (const who of ['carmen', 'drew', ...PLAYERS] as const) await join(who);
    const placed = await Promise.all(
      PLAYERS.map((p) =>
        must(clients.get(p))
          .s.timeout(8_000)
          .emitWithAck('token.place_own', {
            protocolVersion: 1,
            commandId: randomUUID(),
            campaignId: A(),
            payload: {},
          })
          .then((r) => GameAck.parse(r)),
      ),
    );
    expect(placed.every((a) => a.ok)).toBe(true);
    for (const p of PLAYERS) {
      const rows = (
        await pool.query<{ id: string; version: string }>(
          `SELECT id, version::text FROM tokens WHERE actor_id = $1`,
          [pcOf[p]],
        )
      ).rows;
      expect(rows, p).toHaveLength(1);
      tokenOf[p] = must(rows[0]).id;
      versionOf[p] = must(rows[0]).version;
    }
    const all = new Map(PLAYERS.map((p) => [must(tokenOf[p]), 'any']));
    await until(
      () => [...clients.values()].every((c) => [...all.keys()].every((id) => c.board.has(id))),
      'every client sees all five tokens',
    );
    // A spectator cannot place anything.
    const spectator = GameAck.parse(
      await must(clients.get('drew')).s.timeout(8_000).emitWithAck('token.place_own', {
        protocolVersion: 1,
        commandId: randomUUID(),
        campaignId: A(),
        payload: {},
      }),
    );
    expect(spectator.ok).toBe(false);
  });

  it('simultaneous moves converge on every client; moving someone else’s token is refused', async () => {
    for (const row of [1, 3, 5]) {
      const expected = await moveRound(row);
      await until(converged(expected), `round ${row} converges`);
    }
    expect(
      await command(
        'bob',
        'token.move',
        { tokenId: tokenOf.erin, position: { x: 3.5, y: 3.5 } },
        '0',
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(
      await command(
        'drew',
        'token.move',
        { tokenId: tokenOf.bob, position: { x: 3.5, y: 3.5 } },
        versionOf.bob,
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    // The DM adjusts a sheet mid-session (HP after a fight).
    const hal = data<{ sheet: { version: number } }>(
      await rest('hal', 'GET', `/api/campaigns/${A()}/actors/${pcOf.hal}`),
    ).sheet;
    expect(
      (
        await rest(
          'alice',
          'PATCH',
          `/api/campaigns/${A()}/actors/${pcOf.hal}`,
          { changes: { hpCurrent: 5 } },
          { 'if-match': `"${hal.version}"` },
        )
      ).status,
    ).toBe(200);
  });

  it('the server is killed and restarted: everyone reconnects to identical game state and sheets, and play continues', async () => {
    const before = await everything();
    const stateBefore = await pool.query(
      `SELECT state_version::text FROM campaign_state WHERE campaign_id = $1`,
      [A()],
    );
    const exited = new Promise((res) => must(server).child.once('exit', res));
    must(server).child.kill('SIGKILL');
    await exited;
    closeAll();
    server = await startServer(key);

    expect(await everything()).toEqual(before);
    expect(
      (
        await pool.query(`SELECT state_version::text FROM campaign_state WHERE campaign_id = $1`, [
          A(),
        ])
      ).rows,
    ).toEqual(stateBefore.rows);

    // Everyone reconnects over sockets: each gets the same view REST showed before.
    for (const who of EVERYONE) {
      const { snap } = await join(who);
      const was = (before[who] as { snapshot: { data: unknown } }).snapshot.data;
      expect({ ...snap, viewCursor: '-' }, who).toEqual(was);
    }
    // Tokens and HP survived exactly.
    const hal = data<{ sheet: { hpCurrent: number } }>(
      await rest('hal', 'GET', `/api/campaigns/${A()}/actors/${pcOf.hal}`),
    ).sheet;
    expect(hal.hpCurrent).toBe(5);

    // Play carries on: another simultaneous round reaches everyone on the new process.
    const expected = await moveRound(7);
    await until(converged(expected), 'post-restart round converges');
  }, 120_000);

  it('privacy and isolation held throughout: no hidden monster, no other sheets, nothing of campaign B', async () => {
    const memberViews: unknown[] = [];
    for (const who of ['drew', ...PLAYERS] as const) {
      memberViews.push(must(clients.get(who)).heard);
      memberViews.push((await rest(who, 'GET', `/api/campaigns/${A()}/snapshot`)).json);
      const sheets = data<{ view: string; sheet?: { id: string } }[]>(
        await rest(who, 'GET', `/api/campaigns/${A()}/actors?kind=pc`),
      );
      // Full sheets only for your own character; everyone else's as a summary.
      const full = sheets.filter((e) => e.view === 'full').map((e) => e.sheet?.id);
      expect(full, who).toEqual(who === 'drew' ? [] : [pcOf[who]]);
    }
    // Live events and snapshots never carry the hidden monster, any backstory or campaign B.
    canary.assertAbsent(memberViews, 'member views');
    // The DM sees the hidden monster; campaign B never appears for anyone in A.
    const dm = JSON.stringify((await rest('alice', 'GET', `/api/campaigns/${A()}/snapshot`)).json);
    expect(dm).toContain(HIDDEN);
    expect(dm).not.toContain(B_TOKEN);
    for (const who of ['carmen', 'drew', 'finn', 'gwen', 'hal'] as const) {
      expect((await rest(who, 'GET', `/api/campaigns/${B()}/snapshot`)).status, who).toBe(404);
      await expect(join(who, B())).rejects.toMatchObject({ code: expect.any(String) });
    }
  });
});
