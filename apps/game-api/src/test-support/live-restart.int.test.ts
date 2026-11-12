/**
 * T2.36 — live game state across REAL game-api process restarts (`src/server.ts` in its own
 * process; RT-008, API-014):
 *   1. a graceful restart leaves every person's projected snapshot identical;
 *   2. a hard kill RIGHT AFTER a commit (the answer may never have been sent) converges:
 *      on the new process the client re-joins, sees the change, and the same commandId is
 *      recognized as a duplicate — applied exactly once.
 * PostgreSQL restarts: `persistence-drill.ts` (elevated service restart).
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { GameAck, SnapshotAck } from '@vtt/shared';
import type pg from 'pg';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { startServer, type ServerProcess } from './server-process.js';
import { createWorld, IDENTITY_NAMES, type IdentityName, type World } from './world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let w: World;
let server: ServerProcess | null = null;
let sockets: Socket[] = [];

function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
const A = () => w.campaigns.A.id;

async function rest(who: IdentityName, method: string, path: string, body?: unknown, headers = {}) {
  const res = await fetch(`${must(server).url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await w.people[who].token()}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, json: res.status === 204 ? null : ((await res.json()) as unknown) };
}

async function sock(who: IdentityName): Promise<Socket> {
  const s = connect(must(server).url, {
    transports: ['websocket'],
    extraHeaders: { origin: env.webOrigin },
    reconnection: false,
    auth: { token: await w.people[who].token() },
  });
  sockets.push(s);
  await new Promise<void>((res, rej) => {
    s.once('connect', () => res());
    s.once('connect_error', rej);
  });
  return s;
}
const ask = (s: Socket, event: string, payload: unknown) =>
  s.timeout(8_000).emitWithAck(event, payload) as Promise<unknown>;
const cmd = async (s: Socket, type: string, payload: unknown, expectedVersion?: string) =>
  GameAck.parse(
    await ask(s, type, {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      payload,
    }),
  );
async function joined(s: Socket) {
  const r = SnapshotAck.parse(
    await ask(s, 'campaign.join', { protocolVersion: 1, campaignId: A() }),
  );
  if (!r.ok) throw new Error('join failed');
  return r.snapshot;
}

/** Every person's projected snapshot, without the per-process cursor and request id. */
async function views(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const who of IDENTITY_NAMES) {
    const r = await rest(who, 'GET', `/api/campaigns/${A()}/snapshot`);
    const data = (r.json as { data?: Record<string, unknown> } | null)?.data;
    out[who] = { status: r.status, data: data ? { ...data, viewCursor: '-' } : null };
  }
  return out;
}
const stateVersion = async () =>
  must(
    (
      await pool.query<{ v: string }>(
        `SELECT state_version::text AS v FROM campaign_state WHERE campaign_id = $1`,
        [A()],
      )
    ).rows[0],
  ).v;

let cave = '';
let bobsToken = '';

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  w = await createWorld(pool, key, { requireCharacters: false }); // maps, not the PC gate
  server = await startServer(key);
  const r = await rest(
    'alice',
    'POST',
    `/api/campaigns/${A()}/scenes`,
    { name: 'Cave', dimensions: { widthPixels: 500, heightPixels: 400 } },
    { 'idempotency-key': randomUUID() },
  );
  cave = (r.json as { data: { id: string } }).data.id;
  const pc = must(
    (
      await pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Sir Clumsy', 'draft') RETURNING id`,
        [A(), w.people.bob.profileId],
      )
    ).rows[0],
  ).id;
  bobsToken = must(
    (
      await pool.query<{ id: string }>(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
         SELECT $1, $2, id, $3, 'Sir Clumsy', 2.5, 3.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
        [A(), cave, pc],
      )
    ).rows[0],
  ).id;
}, 90_000);
afterEach(() => {
  for (const s of sockets) s.disconnect();
  sockets = [];
});
afterAll(async () => {
  await server?.stop();
  await w?.cleanup();
  await pool.end();
});

describe('live state across API restarts (T2.36)', () => {
  it('a graceful restart leaves every projected view identical', async () => {
    const alice = await sock('alice');
    await joined(alice);
    expect(await cmd(alice, 'scene.activate', { sceneId: cave })).toMatchObject({ ok: true });
    expect(
      await cmd(alice, 'token.create', {
        sceneId: cave,
        label: 'Hidden ogre',
        position: { x: 7.5, y: 6.5 },
        visibility: 'dm',
      }),
    ).toMatchObject({ ok: true });
    expect(
      await cmd(alice, 'object.create', {
        sceneId: cave,
        transform: { x: 1.5, y: 1.5, width: 1, height: 1 },
        object: { kind: 'pin', properties: { label: 'Well' } },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await cmd(alice, 'object.create', {
        sceneId: cave,
        layer: 'gm',
        transform: { x: 5, y: 5, width: 2, height: 2 },
        object: { kind: 'shape', properties: { label: 'Ambush' } },
      }),
    ).toMatchObject({ ok: true });
    expect(
      await cmd(alice, 'layer.update', { sceneId: cave, layer: 'objects', isLocked: true }),
    ).toMatchObject({ ok: true });
    const bob = await sock('bob');
    await joined(bob);
    expect(
      await cmd(bob, 'token.move', { tokenId: bobsToken, position: { x: 4.5, y: 3.5 } }, '0'),
    ).toMatchObject({ ok: true });

    const before = await views();
    const version = await stateVersion();
    expect((before.bob as { data: { tokens: unknown[] } }).data.tokens).toHaveLength(1);
    expect((before.alice as { data: { tokens: unknown[] } }).data.tokens).toHaveLength(2);

    for (const s of sockets) s.disconnect();
    expect(await must(server).stop()).toBe(0);
    server = await startServer(key);

    expect(await views()).toEqual(before);
    expect(await stateVersion()).toBe(version);
    // A client reconnecting to the new process gets the same view over the socket.
    const again = await joined(await sock('bob'));
    expect({ ...again, viewCursor: '-' }).toEqual((before.bob as { data: unknown }).data);
  }, 90_000);

  it('killed right after a commit: clients converge and the retry applies once', async () => {
    const bob = await sock('bob');
    const start = await joined(bob);
    const mine = must(start.tokens.find((t) => t.id === bobsToken));
    const envelope = {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      expectedVersion: String(mine.version),
      payload: { tokenId: bobsToken, position: { x: 8.5, y: 1.5 } },
    };
    const eventsBefore = await pool.query(`SELECT 1 FROM game_events WHERE campaign_id = $1`, [
      A(),
    ]);
    bob.emit('token.move', envelope, () => undefined);
    // Wait for the durable commit, then kill the process at once (no graceful shutdown).
    const end = Date.now() + 5_000;
    for (;;) {
      const r = await pool.query(
        `SELECT 1 FROM command_receipts WHERE campaign_id = $1 AND command_id = $2`,
        [A(), envelope.commandId],
      );
      if (r.rowCount) break;
      if (Date.now() > end) throw new Error('never committed');
      await new Promise((res) => setTimeout(res, 10));
    }
    const exited = new Promise((res) => must(server).child.once('exit', res));
    must(server).child.kill('SIGKILL');
    await exited;
    server = await startServer(key);

    // Bob reconnects to the new process: his view already has the move…
    const back = await sock('bob');
    const view = await joined(back);
    expect(view.tokens.find((t) => t.id === bobsToken)).toMatchObject({
      position: { x: 8.5, y: 1.5 },
    });
    // …and his retry of the SAME command is recognized, not applied again.
    const retry = GameAck.parse(await ask(back, 'token.move', envelope));
    expect(retry).toMatchObject({ ok: true, wasDuplicate: true });
    const eventsAfter = await pool.query(`SELECT 1 FROM game_events WHERE campaign_id = $1`, [A()]);
    expect(eventsAfter.rowCount).toBe((eventsBefore.rowCount ?? 0) + 1);
    // Another viewer converges on the same state.
    const drew = await joined(await sock('drew'));
    expect(drew.tokens.find((t) => t.id === bobsToken)).toMatchObject({
      position: { x: 8.5, y: 1.5 },
    });
  }, 90_000);
});
