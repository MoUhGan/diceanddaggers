/**
 * T2.34 — token commands and drag preview over real Socket.IO against real PostgreSQL.
 * Fixture: campaign A (Alice DM, Bob player owning the PC "Sir Clumsy", Carmen co-DM
 * without grants, Drew spectator), an active 10×8-cell cave (50 px cells) and a prepared lair.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  GameAck,
  MemberToken,
  SnapshotResponse,
  TokenEvent,
  TokenPreviewEvent,
  TokenRemovedEvent,
  type ManagerSnapshot,
} from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createCommandPipeline } from '../live/command-pipeline.js';
import { createSnapshotStore } from '../live/snapshot-store.js';
import { previewTarget } from '../live/token-commands.js';
import { createViewCursorCodec } from '../live/view-cursor.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createActiveSessionsQuery, createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createCanaries, type Canaries } from '../test-support/secret-canary.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { SocketRevocationHub } from './revocation-hub.js';
import { attachSocketServer } from './socket-server.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let url = '';
let w: World;
let canary: Canaries;
let open: Socket[] = [];
/** When set, the next drag-preview permission lookup takes this long (race tests). */
let slowNextPreviewMs = 0;

function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
const A = () => w.campaigns.A.id;

async function sock(who: IdentityName): Promise<Socket> {
  const s = connect(url, {
    transports: ['websocket'],
    extraHeaders: { origin: env.webOrigin },
    reconnection: false,
    auth: { token: await w.people[who].token() },
  });
  open.push(s);
  await new Promise<void>((res, rej) => {
    s.once('connect', () => res());
    s.once('connect_error', rej);
  });
  return s;
}
const ask = (s: Socket, event: string, payload: unknown) =>
  s.timeout(5_000).emitWithAck(event, payload) as Promise<unknown>;
async function joined(s: Socket, sceneId?: string) {
  const r = (await ask(s, 'campaign.join', {
    protocolVersion: 1,
    campaignId: A(),
    ...(sceneId ? { sceneId } : {}),
  })) as { ok: boolean };
  if (!r.ok) throw new Error('join failed');
}
const command = async (s: Socket, type: string, payload: unknown, expectedVersion?: string) =>
  GameAck.parse(
    await ask(s, type, {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      payload,
    }),
  );

type Inbox = { name: string; data: unknown }[];
function inbox(s: Socket): Inbox {
  const got: Inbox = [];
  for (const name of [
    'token.created',
    'token.moved',
    'token.updated',
    'token.deleted',
    'token.dragPreviewed',
  ]) {
    s.on(name, (data: unknown) => got.push({ name, data }));
  }
  return got;
}
async function until(cond: () => boolean, ms = 3_000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 15));
  }
}
const quiet = (ms = 250) => new Promise((r) => setTimeout(r, ms));

async function newScene(name: string) {
  const r = await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name, dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  expect(r.statusCode).toBe(201);
  return (r.json() as { data: { id: string } }).data.id;
}
async function seedToken(
  sceneId: string,
  label: string,
  opts: { actorId?: string; visibility?: string; layer?: string; locked?: boolean } = {},
) {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y, visibility, is_locked)
     SELECT $1, $2, l.id, $3, $4, 2.5, 3.5, $5, $6 FROM scene_layers l WHERE l.scene_id = $2 AND l.layer_key = $7
     RETURNING id`,
    [
      A(),
      sceneId,
      opts.actorId ?? null,
      label,
      opts.visibility ?? 'party',
      opts.locked ?? false,
      opts.layer ?? 'tokens',
    ],
  );
  return must(r.rows[0]).id;
}
const row = async (id: string) =>
  (
    await pool.query<{
      position_x: string;
      position_y: string;
      version: string;
      rotation_degrees: string;
      width_cells: string;
      label: string;
    }>(
      `SELECT position_x::text, position_y::text, version::text, rotation_degrees::text, width_cells::text, label FROM tokens WHERE id = $1`,
      [id],
    )
  ).rows[0];
const deniedAudits = async (action: string) =>
  Number(
    must(
      (
        await pool.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM audit_log WHERE campaign_id = $1 AND action = $2 AND outcome = 'denied'`,
          [A(), action],
        )
      ).rows[0],
    ).n,
  );

let cave = '';
let lair = '';
let bobPc = '';
let bobsToken = '';
let npc = '';
let hidden = '';

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  const snapshots = createSnapshotStore(pool, createViewCursorCodec());
  const hub = new SocketRevocationHub();
  app = await buildFullApp(env, pool, key, { revocations: hub, snapshotStore: snapshots });
  const io = attachSocketServer(
    app,
    env,
    createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    {
      activeSessions: createActiveSessionsQuery(pool),
      revalidateEveryMs: 60_000,
      live: {
        snapshots,
        pipeline: createCommandPipeline(pool),
        previews: async (a, c, t) => {
          const delay = slowNextPreviewMs;
          slowNextPreviewMs = 0;
          if (delay) await new Promise((r) => setTimeout(r, delay));
          return previewTarget(pool, a, c, t);
        },
      },
    },
  );
  hub.bind(io);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key, { requireCharacters: false }); // live rooms, not the PC gate
  canary = createCanaries();
  cave = await newScene('Cave');
  lair = await newScene(canary.text('lair name'));
  bobPc = must(
    (
      await pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status)
         VALUES ($1, $2, 'pc', 'Sir Clumsy', 'draft') RETURNING id`,
        [A(), w.people.bob.profileId],
      )
    ).rows[0],
  ).id;
  bobsToken = await seedToken(cave, 'Sir Clumsy', { actorId: bobPc });
  npc = await seedToken(cave, 'Innkeeper');
  hidden = canary.id(
    'hidden token',
    await seedToken(cave, canary.text('hidden ogre'), { visibility: 'dm' }),
  );
  await pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    cave,
  ]);
});
afterEach(() => {
  for (const s of open) s.disconnect();
  open = [];
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

/** DM, player and spectator sockets, joined to the active scene, with inboxes. */
async function table() {
  const alice = await sock('alice');
  const bob = await sock('bob');
  const drew = await sock('drew');
  for (const s of [alice, bob, drew]) await joined(s);
  return { alice, bob, drew, got: { alice: inbox(alice), bob: inbox(bob), drew: inbox(drew) } };
}

describe('token.create (T2.34)', () => {
  it('DM places a token: the server snaps it; every viewer gets their own projection', async () => {
    const t = await table();
    const ack = await command(t.alice, 'token.create', {
      sceneId: cave,
      label: 'Goblin',
      position: { x: 4.2, y: 1.9 },
    });
    expect(ack).toMatchObject({ ok: true, resourceVersion: '0', wasDuplicate: false });
    await until(
      () => t.got.alice.length === 1 && t.got.bob.length === 1 && t.got.drew.length === 1,
    );
    const forAlice = TokenEvent.parse(must(t.got.alice[0]).data).token;
    const forBob = TokenEvent.parse(must(t.got.bob[0]).data).token;
    expect(forAlice).toMatchObject({
      label: 'Goblin',
      position: { x: 4.5, y: 1.5 },
      visibility: 'party',
    });
    expect(MemberToken.parse(forBob)).toMatchObject({ label: 'Goblin', controlledByViewer: false });
    expect(forBob).not.toHaveProperty('version');
    expect(must(await row(forAlice.id))).toMatchObject({
      position_x: '4.5000',
      position_y: '1.5000',
    });
  });

  it('a hidden or gm-layer token reaches managers only; members get nothing at all', async () => {
    const t = await table();
    const secret = canary.text('new hidden spy');
    expect(
      await command(t.alice, 'token.create', {
        sceneId: cave,
        label: secret,
        position: { x: 1.5, y: 1.5 },
        visibility: 'dm',
      }),
    ).toMatchObject({ ok: true });
    expect(
      await command(t.alice, 'token.create', {
        sceneId: cave,
        label: canary.text('gm marker'),
        position: { x: 2.5, y: 1.5 },
        layer: 'gm',
      }),
    ).toMatchObject({ ok: true });
    await until(() => t.got.alice.length === 2);
    await quiet();
    expect(t.got.bob).toEqual([]);
    expect(t.got.drew).toEqual([]);
  });

  it('refusals: player/spectator/plain co-DM FORBIDDEN (audited), off-map, locked layer, foreign actor, prepared scene stays private', async () => {
    const t = await table();
    for (const s of [t.bob, t.drew, await sock('carmen')]) {
      expect(
        await command(s, 'token.create', { sceneId: cave, position: { x: 1.5, y: 1.5 } }),
      ).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    expect(await deniedAudits('token.create')).toBe(3);
    expect(
      await command(t.alice, 'token.create', {
        sceneId: cave,
        position: { x: 9.9, y: 1.5 },
        size: { width: 2, height: 2 },
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await command(t.alice, 'token.create', { sceneId: cave, position: { x: 20, y: 1 } }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await command(t.alice, 'token.create', {
        sceneId: cave,
        position: { x: 1.5, y: 1.5 },
        actorId: randomUUID(),
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    // A token on the prepared lair: nobody viewing the cave hears of it.
    expect(
      await command(t.alice, 'token.create', {
        sceneId: lair,
        label: canary.text('lair boss'),
        position: { x: 1.5, y: 1.5 },
      }),
    ).toMatchObject({ ok: true });
    await quiet();
    for (const who of ['alice', 'bob', 'drew'] as const)
      canary.assertAbsent(t.got[who], `${who} inbox`);
  });
});

describe('token.move (T2.34)', () => {
  it('Bob moves his own token; everyone sees it; only Bob gets its new version', async () => {
    const t = await table();
    const ack = await command(
      t.bob,
      'token.move',
      { tokenId: bobsToken, position: { x: 5.1, y: 5.9 } },
      '0',
    );
    expect(ack).toMatchObject({ ok: true, resourceVersion: '1' });
    await until(
      () => t.got.drew.length === 1 && t.got.bob.length === 1 && t.got.alice.length === 1,
    );
    const forBob = TokenEvent.parse(must(t.got.bob[0]).data).token;
    const forDrew = TokenEvent.parse(must(t.got.drew[0]).data).token;
    expect(must(t.got.drew[0]).name).toBe('token.moved');
    expect(forBob).toMatchObject({
      position: { x: 5.5, y: 5.5 },
      controlledByViewer: true,
      version: 1,
    });
    expect(forDrew).toMatchObject({ position: { x: 5.5, y: 5.5 }, controlledByViewer: false });
    expect(forDrew).not.toHaveProperty('version');
  });

  it("refuses others' tokens, hidden tokens (as not-found), spectators, locked tokens, stale versions and off-map", async () => {
    const t = await table();
    const move = (s: Socket, tokenId: string, v = '0', x = 1.5) =>
      command(s, 'token.move', { tokenId, position: { x, y: 1.5 } }, v);
    expect(await move(t.bob, npc)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const hiddenRefusal = await move(t.bob, hidden);
    const randomRefusal = await move(t.bob, randomUUID());
    expect(hiddenRefusal).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect({ ...hiddenRefusal, commandId: 'x' }).toEqual({ ...randomRefusal, commandId: 'x' });
    expect(await move(t.drew, bobsToken)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(await deniedAudits('token.move')).toBe(2);
    expect(await move(t.bob, bobsToken, '7')).toMatchObject({
      ok: false,
      error: { code: 'STALE_VERSION', retryable: true },
    });
    expect(await move(t.bob, bobsToken, '0', 10.5)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    await pool.query(`UPDATE tokens SET is_locked = true WHERE id = $1`, [bobsToken]);
    expect(await move(t.bob, bobsToken)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await move(t.alice, bobsToken)).toMatchObject({ ok: true }); // the DM may
    expect(must(await row(npc)).version).toBe('0');
    await quiet();
    canary.assertAbsent([t.got.bob, t.got.drew], 'member inboxes');
  });

  it('two simultaneous moves on the same version: exactly one applies, the other is stale', async () => {
    const t = await table();
    const [a, b] = await Promise.all([
      command(t.bob, 'token.move', { tokenId: bobsToken, position: { x: 1.5, y: 1.5 } }, '0'),
      command(t.alice, 'token.move', { tokenId: bobsToken, position: { x: 8.5, y: 6.5 } }, '0'),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].find((x) => !x.ok)).toMatchObject({ error: { code: 'STALE_VERSION' } });
    expect(must(await row(bobsToken)).version).toBe('1');
  });

  it('positions persist: the REST snapshot after moves shows the final positions', async () => {
    const t = await table();
    await command(t.bob, 'token.move', { tokenId: bobsToken, position: { x: 3.5, y: 3.5 } }, '0');
    await command(t.bob, 'token.move', { tokenId: bobsToken, position: { x: 6.5, y: 2.5 } }, '1');
    const r = await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/snapshot`);
    const snap = SnapshotResponse.parse(r.json()).data as ManagerSnapshot;
    expect(snap.tokens.find((x) => x.id === bobsToken)).toMatchObject({
      position: { x: 6.5, y: 2.5 },
      version: 2,
    });
  });
});

describe('token.update and token.delete (T2.34)', () => {
  it('hiding a token removes it for members; revealing it makes it appear (no trace while hidden)', async () => {
    const t = await table();
    expect(
      await command(t.alice, 'token.update', { tokenId: npc, changes: { visibility: 'dm' } }, '0'),
    ).toMatchObject({ ok: true });
    await until(() => t.got.bob.length === 1 && t.got.drew.length === 1);
    expect(t.got.bob[0]).toEqual({
      name: 'token.deleted',
      data: TokenRemovedEvent.parse({
        protocolVersion: 1,
        campaignId: A(),
        sceneId: cave,
        tokenId: npc,
      }),
    });
    // While hidden, a rename reaches the DM only.
    const secretName = canary.text('secret rename');
    await command(t.alice, 'token.update', { tokenId: npc, changes: { label: secretName } }, '1');
    await quiet();
    expect(t.got.bob).toHaveLength(1);
    // Moving it to the gm layer and back to party/tokens: members see it appear with the new label.
    await command(
      t.alice,
      'token.update',
      { tokenId: npc, changes: { visibility: 'party', layer: 'gm' } },
      '2',
    );
    await quiet();
    expect(t.got.bob).toHaveLength(1);
    await command(t.alice, 'token.update', { tokenId: npc, changes: { layer: 'tokens' } }, '3');
    await until(() => t.got.bob.length === 2);
    expect(must(t.got.bob[1]).name).toBe('token.created');
    expect(TokenEvent.parse(must(t.got.bob[1]).data).token.label).toBe(secretName);
  });

  it('owners may only turn their token; size changes re-snap and are bounds-checked', async () => {
    const t = await table();
    expect(
      await command(t.bob, 'token.update', { tokenId: bobsToken, changes: { rotation: 450 } }, '0'),
    ).toMatchObject({
      ok: true,
      resourceVersion: '1',
    });
    expect(must(await row(bobsToken)).rotation_degrees).toBe('90.000');
    for (const changes of [
      { label: 'Sir Brave' },
      { isLocked: false },
      { visibility: 'dm' },
      { size: { width: 2, height: 2 } },
    ]) {
      expect(
        await command(t.bob, 'token.update', { tokenId: bobsToken, changes }, '1'),
      ).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    expect(
      await command(t.bob, 'token.update', { tokenId: npc, changes: { rotation: 10 } }, '0'),
    ).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    // DM grows the token: centre (2.5,3.5) → nearest 2×2 centre (3,4).
    expect(
      await command(
        t.alice,
        'token.update',
        { tokenId: bobsToken, changes: { size: { width: 2, height: 2 } } },
        '1',
      ),
    ).toMatchObject({ ok: true });
    expect(must(await row(bobsToken))).toMatchObject({
      position_x: '3.0000',
      position_y: '4.0000',
      width_cells: '2.000',
    });
    // Too big for that corner of a 10×8 map.
    await pool.query(`UPDATE tokens SET position_x = 9.5, position_y = 7.5 WHERE id = $1`, [npc]);
    expect(
      await command(
        t.alice,
        'token.update',
        { tokenId: npc, changes: { size: { width: 4, height: 4 } } },
        '0',
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
  });

  it('delete: visible tokens disappear for everyone; hidden ones only for managers', async () => {
    const t = await table();
    expect(await command(t.bob, 'token.delete', { tokenId: npc })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(await command(t.alice, 'token.delete', { tokenId: npc })).toMatchObject({ ok: true });
    expect(await command(t.alice, 'token.delete', { tokenId: hidden }, '0')).toMatchObject({
      ok: true,
    });
    await until(() => t.got.alice.length === 2 && t.got.bob.length === 1);
    await quiet();
    expect(t.got.bob.map((e) => (e.data as { tokenId: string }).tokenId)).toEqual([npc]);
    expect(t.got.drew.map((e) => (e.data as { tokenId: string }).tokenId)).toEqual([npc]);
    expect(await row(npc)).toBeUndefined();
  });
});

describe('token.dragPreview (T2.34)', () => {
  const preview = (s: Socket, tokenId: string, x: number | null) =>
    s.emit('token.dragPreview', {
      protocolVersion: 1,
      campaignId: A(),
      tokenId,
      position: x === null ? null : { x, y: 2.5 },
    });
  const previews = (got: Inbox) =>
    got.filter((e) => e.name === 'token.dragPreviewed').map((e) => TokenPreviewEvent.parse(e.data));

  it("goes to the other viewers of a visible token, not the sender; nobody can preview what isn't theirs", async () => {
    const t = await table();
    preview(t.bob, bobsToken, 4.5);
    await until(() => previews(t.got.alice).length === 1 && previews(t.got.drew).length === 1);
    expect(must(previews(t.got.drew)[0])).toMatchObject({
      tokenId: bobsToken,
      position: { x: 4.5, y: 2.5 },
    });
    await quiet();
    expect(previews(t.got.bob)).toEqual([]);

    preview(t.bob, npc, 4.5); // not his
    preview(t.drew, bobsToken, 4.5); // spectators never preview
    await quiet(300);
    expect(previews(t.got.alice)).toHaveLength(1);
    expect(t.bob.connected && t.drew.connected).toBe(true); // ignored, not disconnected
  });

  it('a DM dragging a hidden token is seen by other managers only', async () => {
    const t = await table();
    const alice2 = await sock('alice');
    await joined(alice2);
    const got2 = inbox(alice2);
    preview(t.alice, hidden, 6.5);
    await until(() => previews(got2).length === 1);
    await quiet();
    expect(previews(t.got.bob)).toEqual([]);
    expect(previews(t.got.drew)).toEqual([]);
  });

  it('is throttled (~15/s): a burst of 30 delivers only a few; the end-of-drag null always passes', async () => {
    const t = await table();
    for (let i = 0; i < 30; i += 1) preview(t.bob, bobsToken, (i % 9) + 0.5);
    preview(t.bob, bobsToken, null);
    await quiet(400);
    const got = previews(t.got.drew);
    // Far fewer than 30 get through (the exact count depends on how fast the burst
    // arrives), and the end-of-drag `null` is always delivered, last.
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(got.length).toBeLessThanOrEqual(12);
    expect(got.at(-1)?.position).toBeNull();
  });

  it('a drag stays in order even when its first permission lookup is slow (end-of-drag last)', async () => {
    const t = await table();
    slowNextPreviewMs = 150;
    preview(t.bob, bobsToken, 4.5); // lookup is slow…
    preview(t.bob, bobsToken, null); // …and the drag ends at once
    await until(() => previews(t.got.drew).length === 2);
    await quiet();
    expect(previews(t.got.drew).map((e) => e.position)).toEqual([{ x: 4.5, y: 2.5 }, null]);
  });

  it('locking the token stops previews right after the commit (permission cache cleared)', async () => {
    const t = await table();
    preview(t.bob, bobsToken, 4.5);
    await until(() => previews(t.got.drew).length === 1);
    await command(
      t.alice,
      'token.update',
      { tokenId: bobsToken, changes: { isLocked: true } },
      '0',
    );
    await quiet(100);
    preview(t.bob, bobsToken, 5.5);
    await quiet(300);
    expect(previews(t.got.drew)).toHaveLength(1);
  });
});
