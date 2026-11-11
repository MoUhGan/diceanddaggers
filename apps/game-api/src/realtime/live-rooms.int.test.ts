/**
 * T2.32 — campaign rooms over real Socket.IO against real PostgreSQL: join / leave /
 * scene.view / scene.activate, per-viewer fan-out, durable receipts, the join race in
 * both orders, and eviction (T1.17) through the shared revocation hub.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  GameAck,
  LeaveAck,
  ManagerSnapshot,
  MemberSnapshot,
  SceneActivatedEvent,
  SnapshotAck,
  type Snapshot,
} from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { z } from 'zod';
import { createCommandPipeline, lockRows, type CommandSpec } from '../live/command-pipeline.js';
import { can } from '../security/capabilities.js';
import { createSnapshotStore, type SnapshotStore } from '../live/snapshot-store.js';
import { createViewCursorCodec } from '../live/view-cursor.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createActiveSessionsQuery, createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createCanaries, type Canaries } from '../test-support/secret-canary.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { SocketRevocationHub } from './revocation-hub.js';
import { LIVE_COMMANDS } from './commands.js';
import { defineLiveCommand } from './live-rooms.js';
import { attachSocketServer } from './socket-server.js';

// TEST-ONLY durable command exercising the generic per-viewer fan-out (T2.33).
const Relabel = z
  .object({
    protocolVersion: z.literal(1),
    commandId: z.uuid(),
    campaignId: z.uuid(),
    payload: z.object({ tokenId: z.uuid(), label: z.string().max(120) }).strict(),
  })
  .strict();
type Relabel = z.infer<typeof Relabel>;
type Relabelled = { tokenId: string; label: string; visibility: string; sceneId: string };
const relabelSpec: CommandSpec<Relabel, Relabelled> = {
  type: 'test.relabel',
  eventType: 'test.relabelled',
  allowed: (a) => can(a, 'scenes.manage'),
  denied: { message: 'No.', targetType: 'token', targetId: (c) => c.payload.tokenId },
  async execute({ tx, cmd }) {
    const rows = await lockRows<{
      id: string;
      visibility: string;
      scene_id: string;
      version: string;
    }>(
      tx,
      'tokens',
      cmd.campaignId,
      [cmd.payload.tokenId],
      'id, visibility, scene_id, version::text',
    );
    const t = rows.get(cmd.payload.tokenId.toLowerCase());
    if (!t) return { reject: 'NOT_FOUND', message: 'Not found.' };
    await tx.query('UPDATE tokens SET label = $2, version = version + 1 WHERE id = $1', [
      t.id,
      cmd.payload.label,
    ]);
    const data = {
      tokenId: t.id,
      label: cmd.payload.label,
      visibility: t.visibility,
      sceneId: t.scene_id,
    };
    return {
      event: { sceneId: t.scene_id, payload: data },
      data,
      resourceVersion: Number(t.version) + 1,
    };
  },
};
const relabelCommand = defineLiveCommand({
  schema: Relabel,
  spec: relabelSpec,
  fanout: (p, { cmd, committedVersion, data }) =>
    p.publish(cmd.campaignId, committedVersion, (v) => {
      if (v.sceneId !== data.sceneId) return null; // only viewers of that scene
      if (!v.manager && data.visibility !== 'party') return null; // hidden: absent
      return {
        kind: 'event',
        name: 'test.relabelled',
        payload: v.manager ? data : { tokenId: data.tokenId, label: data.label },
      };
    }),
});

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let url = '';
let w: World;
let canary: Canaries;
let open: Socket[] = [];

function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

// A snapshot loader that can pause one viewer's next load, before or after its DB read.
type Gate = { profileId: string; when: 'before' | 'after'; entered: () => void; go: Promise<void> };
let gate: Gate | null = null;
let inner: SnapshotStore;
const gated: SnapshotStore = {
  async load(c, p, s) {
    const g = gate;
    if (!g || g.profileId !== p) return inner.load(c, p, s);
    gate = null;
    if (g.when === 'before') {
      g.entered();
      await g.go;
      return inner.load(c, p, s);
    }
    const r = await inner.load(c, p, s);
    g.entered();
    await g.go;
    return r;
  },
};
function pause(who: IdentityName, when: 'before' | 'after') {
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const reached = new Promise<void>((r) => (entered = r));
  const go = new Promise<void>((r) => (release = r));
  gate = { profileId: w.people[who].profileId, when, entered, go };
  return { reached, release };
}

const A = () => w.campaigns.A.id;
const B = () => w.campaigns.B.id;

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

async function join(s: Socket, campaignId = A(), sceneId?: string) {
  return SnapshotAck.parse(
    await ask(s, 'campaign.join', {
      protocolVersion: 1,
      campaignId,
      ...(sceneId ? { sceneId } : {}),
    }),
  );
}
const joined = async (s: Socket, campaignId = A()) => {
  const r = await join(s, campaignId);
  if (!r.ok) throw new Error(`join failed: ${r.error.code}`);
  return r.snapshot;
};
const activate = async (s: Socket, sceneId: string | null, commandId = randomUUID(), extra = {}) =>
  GameAck.parse(
    await ask(s, 'scene.activate', {
      protocolVersion: 1,
      commandId,
      campaignId: A(),
      payload: { sceneId },
      ...extra,
    }),
  );

/** Record every `scene.activated` a socket receives. */
function recorder(s: Socket) {
  const got: Snapshot[] = [];
  s.on('scene.activated', (e: unknown) => got.push(SceneActivatedEvent.parse(e).snapshot));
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
    body: { name, dimensions: { widthPixels: 1000, heightPixels: 800 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  expect(r.statusCode).toBe(201);
  const id = (r.json() as { data: { id: string } }).data.id;
  const tokensLayer = must(
    (
      await pool.query<{ id: string }>(
        `SELECT id FROM scene_layers WHERE scene_id = $1 AND layer_key = 'tokens'`,
        [id],
      )
    ).rows[0],
  ).id;
  return { id, tokensLayer };
}
async function token(scene: { id: string; tokensLayer: string }, label: string, vis = 'party') {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO tokens (campaign_id, scene_id, layer_id, label, visibility) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [A(), scene.id, scene.tokensLayer, label, vis],
  );
  return must(r.rows[0]).id;
}
const state = async () =>
  must(
    (
      await pool.query<{ v: string; active: string | null }>(
        `SELECT state_version::text AS v, active_scene_id AS active FROM campaign_state WHERE campaign_id = $1`,
        [A()],
      )
    ).rows[0],
  );
const count = async (sql: string, args: unknown[]) =>
  Number(must((await pool.query<{ n: string }>(sql, args)).rows[0]).n);

let cave: Awaited<ReturnType<typeof newScene>>;
let lair: Awaited<ReturnType<typeof newScene>>;

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  inner = createSnapshotStore(pool, createViewCursorCodec());
  const hub = new SocketRevocationHub();
  app = await buildFullApp(env, pool, key, { revocations: hub, snapshotStore: inner });
  const io = attachSocketServer(
    app,
    env,
    createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    {
      activeSessions: createActiveSessionsQuery(pool),
      revalidateEveryMs: 60_000,
      live: {
        snapshots: gated,
        pipeline: createCommandPipeline(pool),
        commands: [...LIVE_COMMANDS, relabelCommand],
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
  w = await createWorld(pool, key);
  canary = createCanaries();
  cave = await newScene('Cave Entrance');
  lair = await newScene(canary.text('prepared lair name'));
  canary.id('prepared lair id', lair.id);
  canary.id('hidden cave token', await token(cave, canary.text('hidden goblin'), 'dm'));
  await pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    cave.id,
  ]);
});
afterEach(() => {
  for (const s of open) s.disconnect();
  open = [];
  gate = null;
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('campaign.join (T2.32)', () => {
  it('each role gets its own projected snapshot; members never see hidden data', async () => {
    const alice = await sock('alice');
    const a = ManagerSnapshot.parse(await joined(alice));
    expect(a.scene?.id).toBe(cave.id);
    canary.assertPresent(a, 'DM join', ['hidden cave token', 'hidden goblin']);
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      const s = MemberSnapshot.parse(await joined(await sock(who)));
      expect(s.scene?.id, who).toBe(cave.id);
      canary.assertAbsent(s, `${who} join`);
    }
  });

  it('non-members, bad payloads, old protocol and missing acks are refused safely', async () => {
    const erin = await sock('erin');
    const r = await join(erin);
    expect(r).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Not found.', retryable: false },
    });
    canary.assertAbsent(r, 'non-member join');
    const bob = await sock('bob');
    for (const bad of [{}, { protocolVersion: 1 }, { protocolVersion: 1, campaignId: 'x' }, 'x']) {
      expect(SnapshotAck.parse(await ask(bob, 'campaign.join', bad))).toMatchObject({
        ok: false,
        error: { code: 'INVALID_PAYLOAD' },
      });
    }
    expect(
      SnapshotAck.parse(await ask(bob, 'campaign.join', { protocolVersion: 2, campaignId: A() })),
    ).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_PROTOCOL' } });
    // No ack function: ignored, and the socket stays usable.
    bob.emit('campaign.join', { protocolVersion: 1, campaignId: A() });
    expect((await joined(bob)).scene?.id).toBe(cave.id);
    // A member naming the prepared scene on join: the same refusal as a random id.
    const drew = await sock('drew');
    expect(await join(drew, A(), lair.id)).toEqual(await join(drew, A(), randomUUID()));
  });

  it('a signed-out session is refused on the next request and disconnected', async () => {
    const bob = await sock('bob');
    await pool.query(`DELETE FROM session WHERE id = $1`, [w.people.bob.sessionId]);
    const revoked = new Promise((r) => bob.once('session.revoked', r));
    expect(await join(bob)).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    await revoked;
    await until(() => !bob.connected);
  });
});

describe('scene.activate (T2.32)', () => {
  it('DM switches scenes: one commit, one event, one receipt; every viewer gets a fresh projected snapshot', async () => {
    const alice = await sock('alice');
    const bob = await sock('bob');
    const drew = await sock('drew');
    const erinInB = await sock('erin');
    await joined(alice);
    await joined(bob);
    await joined(drew);
    await joined(erinInB, B());
    const got = {
      alice: recorder(alice),
      bob: recorder(bob),
      drew: recorder(drew),
      erin: recorder(erinInB),
    };
    const before = Number((await state()).v);

    const ack = await activate(alice, lair.id);
    expect(ack).toMatchObject({
      ok: true,
      wasDuplicate: false,
      committedVersion: String(before + 1),
    });
    const after = await state();
    expect(after).toEqual({ v: String(before + 1), active: lair.id });
    expect(
      await count(
        `SELECT count(*) AS n FROM game_events WHERE campaign_id = $1 AND event_type = 'scene.activated' AND state_version = $2 AND scene_id = $3`,
        [A(), before + 1, lair.id],
      ),
    ).toBe(1);
    expect(
      await count(
        `SELECT count(*) AS n FROM command_receipts WHERE campaign_id = $1 AND command_type = 'scene.activate' AND result_status = 'applied'`,
        [A()],
      ),
    ).toBe(1);

    await until(() => got.alice.length === 1 && got.bob.length === 1 && got.drew.length === 1);
    expect(ManagerSnapshot.parse(got.alice[0]).scene?.id).toBe(lair.id);
    for (const who of ['bob', 'drew'] as const) {
      const s = MemberSnapshot.parse(got[who][0]);
      expect(s.scene?.id, who).toBe(lair.id);
      canary.assertAbsent(
        s.tokens,
        `${who} tokens after activation`, // the lair is now public; the cave's secrets are not
      );
      expect(JSON.stringify(s)).not.toContain('hidden goblin');
    }
    await quiet();
    expect(got.erin).toEqual([]); // campaign B hears nothing
  });

  it('players, spectators and co-DMs without the grant are refused and audited', async () => {
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      const s = await sock(who);
      const r = await activate(s, lair.id);
      expect(r, who).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      canary.assertAbsent(r, `${who} refusal`);
    }
    expect((await state()).active).toBe(cave.id);
    expect(
      await count(
        `SELECT count(*) AS n FROM audit_log WHERE campaign_id = $1 AND action = 'scene.activate' AND outcome = 'denied'`,
        [A()],
      ),
    ).toBe(3);
    // Erin (not a member) gets NOT_FOUND, not FORBIDDEN.
    expect(await activate(await sock('erin'), lair.id)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    // A co-DM WITH scene.manage may.
    await w.grant('A', 'carmen', ['scene.manage']);
    expect(await activate(await sock('carmen'), lair.id)).toMatchObject({ ok: true });
  });

  it('retries with the same commandId apply once; a reused id with another body is refused', async () => {
    const alice = await sock('alice');
    const alice2 = await sock('alice');
    const bob = await sock('bob');
    await joined(bob);
    const got = recorder(bob);
    const id = randomUUID();
    const before = Number((await state()).v);
    const acks = await Promise.all([
      activate(alice, lair.id, id),
      activate(alice2, lair.id, id),
      activate(alice, lair.id, id),
      activate(alice2, lair.id, id),
    ]);
    for (const a of acks) {
      expect(a).toMatchObject({ ok: true, committedVersion: String(before + 1) });
    }
    expect(acks.filter((a) => a.ok && !a.wasDuplicate)).toHaveLength(1);
    expect((await state()).v).toBe(String(before + 1));
    expect(await count(`SELECT count(*) AS n FROM game_events WHERE campaign_id = $1`, [A()])).toBe(
      1,
    );
    await until(() => got.length === 1);
    await quiet();
    expect(got).toHaveLength(1); // duplicates do not fan out again
    expect(await activate(alice, cave.id, id)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('stale expectedVersion, archived or foreign scenes are refused with no commit', async () => {
    const alice = await sock('alice');
    const v = (await state()).v;
    expect(
      await activate(alice, lair.id, randomUUID(), { expectedVersion: String(Number(v) + 5) }),
    ).toMatchObject({ ok: false, error: { code: 'STALE_VERSION', retryable: true } });
    expect(await activate(alice, lair.id, randomUUID(), { expectedVersion: v })).toMatchObject({
      ok: true,
    });
    const v2 = (await state()).v;
    await pool.query(`UPDATE scenes SET is_archived = true WHERE id = $1`, [cave.id]);
    expect(await activate(alice, cave.id)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    const bScene = must(
      (
        await pool.query<{ id: string }>(
          `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, 'B map', 100, 100) RETURNING id`,
          [B()],
        )
      ).rows[0],
    ).id;
    expect(await activate(alice, bScene)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect((await state()).v).toBe(v2);
  });

  it('activating nothing clears the table for members', async () => {
    const alice = await sock('alice');
    const bob = await sock('bob');
    await joined(bob);
    const got = recorder(bob);
    expect(await activate(alice, null)).toMatchObject({ ok: true });
    await until(() => got.length === 1);
    expect(MemberSnapshot.parse(got[0])).toMatchObject({ scene: null, tokens: [] });
  });
});

describe('scene.view and campaign.leave (T2.32)', () => {
  it('a manager can preview a prepared scene; a member cannot and keeps the current view', async () => {
    const alice = await sock('alice');
    await joined(alice);
    const view = SnapshotAck.parse(
      await ask(alice, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: lair.id }),
    );
    expect(view.ok && ManagerSnapshot.parse(view.snapshot).scene?.id).toBe(lair.id);

    const bob = await sock('bob');
    await joined(bob);
    const refused = SnapshotAck.parse(
      await ask(bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: lair.id }),
    );
    expect(refused).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    canary.assertAbsent(refused, 'member scene.view refusal');
    // Still subscribed: the next activation reaches Bob.
    const got = recorder(bob);
    await activate(alice, lair.id);
    await until(() => got.length === 1);
  });

  it('scene.view without joining, and after leaving, is NOT_SUBSCRIBED; a left socket hears nothing', async () => {
    const alice = await sock('alice');
    const bob = await sock('bob');
    const ask2 = () =>
      ask(bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: cave.id });
    expect(SnapshotAck.parse(await ask2())).toMatchObject({ error: { code: 'NOT_SUBSCRIBED' } });
    await joined(bob);
    const got = recorder(bob);
    expect(
      LeaveAck.parse(await ask(bob, 'campaign.leave', { protocolVersion: 1, campaignId: A() })),
    ).toEqual({
      ok: true,
    });
    expect(SnapshotAck.parse(await ask2())).toMatchObject({ error: { code: 'NOT_SUBSCRIBED' } });
    await activate(alice, lair.id);
    await quiet();
    expect(got).toEqual([]);
  });

  it('joining another campaign leaves the first', async () => {
    const alice = await sock('alice'); // owner of A, player in B
    await joined(alice);
    expect((await joined(alice, B())).campaignId).toBe(B());
    const got = recorder(alice);
    await activate(await sock('alice'), lair.id);
    await quiet();
    expect(got).toEqual([]);
  });
});

describe('race-free join (T2.32, RT-019)', () => {
  for (const when of ['before', 'after'] as const) {
    it(`a scene change committed while the snapshot is read (${when} the DB read) is neither lost nor doubled`, async () => {
      const alice = await sock('alice');
      const bob = await sock('bob');
      // ONE ordered log of what reached Bob: the join ACK and every scene.activated, in
      // arrival order. The client's view is whatever arrived LAST.
      const log: string[] = [];
      bob.on('scene.activated', (e: unknown) => {
        log.push(`event:${SceneActivatedEvent.parse(e).snapshot.scene?.id ?? 'none'}`);
      });
      const g = pause('bob', when);
      const acked = new Promise<void>((res, rej) => {
        bob
          .timeout(5_000)
          .emit(
            'campaign.join',
            { protocolVersion: 1, campaignId: A() },
            (e: unknown, r: unknown) => {
              if (e) return rej(e as Error);
              const a = SnapshotAck.parse(r);
              log.push(a.ok ? `ack:${a.snapshot.scene?.id ?? 'none'}` : `ack:error`);
              res();
            },
          );
      });
      await g.reached;
      expect(await activate(alice, lair.id)).toMatchObject({ ok: true });
      await quiet(100); // fan-out has run while Bob is still syncing
      g.release();
      await acked;
      await quiet();
      expect(log[0]?.startsWith('ack:'), 'the snapshot ACK arrives first').toBe(true);
      expect(log.at(-1)?.endsWith(lair.id), 'final view is the new scene').toBe(true);
      expect(log).toEqual(
        when === 'before'
          ? [`ack:${lair.id}`] // read after the commit: already included, no duplicate
          : [`ack:${cave.id}`, `event:${lair.id}`], // read before: buffered change follows
      );
    });
  }
});

describe('eviction (T1.17 applies to rooms)', () => {
  it('a removed player is evicted, hears nothing more and cannot rejoin', async () => {
    const alice = await sock('alice');
    const bob = await sock('bob');
    await joined(bob);
    const got = recorder(bob);
    const notice = new Promise((r) => bob.once('campaign.access_changed', r));
    const del = await w.as(
      app,
      'alice',
      'DELETE',
      `/api/campaigns/${A()}/members/${w.people.bob.profileId}`,
    );
    expect(del.statusCode).toBe(204);
    expect(await notice).toEqual({ campaignId: A(), reason: 'membership_changed' });
    await activate(alice, lair.id);
    await quiet();
    expect(got).toEqual([]);
    expect(
      SnapshotAck.parse(
        await ask(bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: lair.id }),
      ),
    ).toMatchObject({ error: { code: 'NOT_SUBSCRIBED' } });
    expect(await join(bob)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('a co-DM losing scene.manage is evicted and rejoins with the member view', async () => {
    await w.grant('A', 'carmen', ['scene.manage']);
    const carmen = await sock('carmen');
    expect((await joined(carmen)).view).toBe('manager');
    const notice = new Promise((r) => carmen.once('campaign.access_changed', r));
    const ver = must(
      (
        await pool.query<{ v: string }>(
          `SELECT version::text AS v FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
          [A(), w.people.carmen.profileId],
        )
      ).rows[0],
    ).v;
    const r = await w.as(
      app,
      'alice',
      'PATCH',
      `/api/campaigns/${A()}/members/${w.people.carmen.profileId}`,
      {
        body: { permissions: { schemaVersion: 1, grants: { 'scene.manage': false } } },
        headers: { 'if-match': `"${ver}"` },
      },
    );
    expect(r.statusCode, r.body).toBe(200);
    await notice;
    const again = await joined(carmen);
    expect(again.view).toBe('member');
    canary.assertAbsent(again, 'co-DM after losing the grant');
  });
});

describe('generic per-viewer fan-out (T2.33)', () => {
  const relabel = (s2: Socket, tokenId: string, label: string) =>
    ask(s2, 'test.relabel', {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      payload: { tokenId, label },
    }).then((r) => GameAck.parse(r));
  type Got = { tokenId: string; label: string; visibility?: string };
  const events = (s2: Socket) => {
    const got: Got[] = [];
    s2.on('test.relabelled', (e: Got) => got.push(e));
    return got;
  };

  it('each viewer gets its own projection; hidden changes reach managers only', async () => {
    const npc = await token(cave, 'Innkeeper');
    const hidden = must(canary.all.find((c) => c.label === 'hidden cave token')).value;
    const alice = await sock('alice');
    const bob = await sock('bob');
    const drew = await sock('drew');
    for (const s2 of [alice, bob, drew]) await joined(s2);
    const got = { alice: events(alice), bob: events(bob), drew: events(drew) };

    const secretLabel = canary.text('renamed hidden token');
    const a1 = await relabel(alice, hidden, secretLabel);
    expect(a1).toMatchObject({ ok: true, resourceVersion: '1' });
    const a2 = await relabel(alice, npc, 'Barkeep');
    expect(a2.ok).toBe(true);
    await until(() => got.alice.length === 2 && got.bob.length === 1 && got.drew.length === 1);
    await quiet();
    expect(got.alice.map((e) => e.label)).toEqual([secretLabel, 'Barkeep']);
    expect(got.alice[0]?.visibility).toBe('dm');
    for (const who of ['bob', 'drew'] as const) {
      expect(got[who], who).toEqual([{ tokenId: npc, label: 'Barkeep' }]);
      canary.assertAbsent(got[who], `${who} events`);
    }
  });

  it('the sender gets its ACK before the event, and every socket sees commits in order', async () => {
    const npc = await token(cave, 'Innkeeper');
    const alice = await sock('alice');
    const bob = await sock('bob');
    await joined(alice);
    await joined(bob);
    const log: string[] = [];
    alice.on('test.relabelled', (e: Got) => log.push(`event:${e.label}`));
    const bobGot = events(bob);
    await new Promise<void>((res) => {
      alice.emit(
        'test.relabel',
        {
          protocolVersion: 1,
          commandId: randomUUID(),
          campaignId: A(),
          payload: { tokenId: npc, label: 'first' },
        },
        () => {
          log.push('ack');
          res();
        },
      );
    });
    await until(() => log.length === 2);
    expect(log).toEqual(['ack', 'event:first']);

    // A burst from two DM sockets: Bob receives the labels in commit order.
    const alice2 = await sock('alice');
    const acks = await Promise.all(
      Array.from({ length: 12 }, (_, i) => relabel(i % 2 ? alice : alice2, npc, `n${i}`)),
    );
    const byVersion = acks
      .map((a, i) => ({ v: a.ok ? Number(a.committedVersion) : -1, label: `n${i}` }))
      .sort((x, y) => x.v - y.v)
      .map((x) => x.label);
    await until(() => bobGot.length === 13);
    expect(bobGot.slice(1).map((e) => e.label)).toEqual(byVersion);
  });

  it('a duplicate retry is ACKed but not fanned out again', async () => {
    const npc = await token(cave, 'Innkeeper');
    const alice = await sock('alice');
    const bob = await sock('bob');
    await joined(bob);
    const got = events(bob);
    const payload = {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      payload: { tokenId: npc, label: 'x' },
    };
    const first = GameAck.parse(await ask(alice, 'test.relabel', payload));
    const second = GameAck.parse(await ask(alice, 'test.relabel', payload));
    expect(second).toEqual({ ...first, wasDuplicate: true });
    await until(() => got.length === 1);
    await quiet();
    expect(got).toHaveLength(1);
  });

  it('a commit made while a viewer re-syncs is projected against its NEW view', async () => {
    const npc = await token(cave, 'Innkeeper');
    const lairNpc = await token(lair, 'Lair guard');
    const alice = await sock('alice');
    await w.grant('A', 'carmen', ['scene.manage']);
    const carmen = await sock('carmen');
    await joined(carmen); // viewing the cave
    const got = events(carmen);
    // Carmen switches to the lair; her snapshot read is paused AFTER the DB read.
    const g = pause('carmen', 'after');
    const viewing = ask(carmen, 'scene.view', {
      protocolVersion: 1,
      campaignId: A(),
      sceneId: lair.id,
    });
    await g.reached;
    await relabel(alice, npc, 'cave change'); // for the OLD view: must not arrive
    await relabel(alice, lairNpc, 'lair change'); // for the NEW view: must arrive
    await quiet(100);
    g.release();
    expect(SnapshotAck.parse(await viewing).ok).toBe(true);
    await until(() => got.length >= 1);
    await quiet();
    expect(got.map((e) => e.label)).toEqual(['lair change']);
  });
});
