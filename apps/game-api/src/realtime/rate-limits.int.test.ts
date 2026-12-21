/**
 * T2.38 — live-command rate limits over real Socket.IO + PostgreSQL (REALTIME_PROTOCOL.md
 * §11.2). Tight limits stand in for the real ones; the bucket arithmetic is unit-tested
 * (rate-limits.test.ts).
 */
import { randomUUID } from 'node:crypto';
import { GameAck, PRESENCE_EVENTS, PresenceWatchAck, SnapshotAck } from '@vtt/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  inbox,
  join,
  liveClients,
  must,
  quiet,
  startLiveHarness,
  until,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createWorld, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
let cave = '';
let bobsToken = '';

const count = async (sql: string, args: unknown[]) =>
  Number(must((await h.pool.query<{ n: string }>(sql, args)).rows[0]).n);
const moves = () =>
  count(
    `SELECT count(*)::text AS n FROM game_events WHERE campaign_id = $1 AND event_type = 'token.moved'`,
    [A()],
  );

const envelope = (
  type: string,
  payload: unknown,
  expectedVersion?: string,
  commandId = randomUUID(),
) => ({
  type,
  body: {
    protocolVersion: 1,
    commandId,
    campaignId: A(),
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    payload,
  },
});
const send = async (s: Socket, e: { type: string; body: unknown }) =>
  GameAck.parse(await ask(s, e.type, e.body));
/** token.move needs the token's current version; refused moves do not change it. */
const moveTo = (x: number, version: number) =>
  envelope('token.move', { tokenId: bobsToken, position: { x, y: 3.5 } }, String(version));

/** Send moves back to back (each with the token's version at that moment). */
async function burst(sockets: Socket[], xs: number[], from = 0) {
  let v = from;
  const sent = [];
  const acks = [];
  for (const [n, x] of xs.entries()) {
    const e = moveTo(x, v);
    const a = await send(must(sockets[n % sockets.length]), e);
    sent.push(e);
    acks.push(a);
    if (a.ok) v += 1;
  }
  return { sent, acks, version: v };
}

async function setupScene(world: World, harness: LiveHarness) {
  const r = await world.as(harness.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 800, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  cave = (r.json() as { data: { id: string } }).data.id;
  const pc = must(
    (
      await harness.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Sir Clumsy', 'draft') RETURNING id`,
        [A(), world.people.bob.profileId],
      )
    ).rows[0],
  ).id;
  bobsToken = must(
    (
      await harness.pool.query<{ id: string }>(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
         SELECT $1, $2, id, $3, 'Sir Clumsy', 1.5, 3.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
        [A(), cave, pc],
      )
    ).rows[0],
  ).id;
  await harness.pool.query(
    `UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`,
    [A(), cave],
  );
}

describe('live rate limits (T2.38)', () => {
  beforeAll(async () => {
    h = await startLiveHarness({
      rateLimits: {
        move: { burst: 3, perSecond: 2 },
        command: { burst: 3, perSecond: 0.001 },
        preview: { burst: 3, perSecond: 0.001 },
        join: { burst: 4, perSecond: 0.001 },
        maxPendingPerSocket: 4,
      },
    });
    clients = liveClients(h, () => w);
  });
  beforeEach(async () => {
    if (w) await w.cleanup();
    w = await createWorld(h.pool, h.key, { requireCharacters: false }); // live rooms, not the PC gate
    await setupScene(w, h);
  });
  afterEach(() => clients.closeAll());
  afterAll(async () => {
    if (w) await w.cleanup();
    await h?.close();
  });

  it('a burst of moves past the limit is refused as RATE_LIMITED, retryable, and nothing extra is committed', async () => {
    const bob = await clients.connect('bob');
    await join(bob, A());
    const { sent, acks } = await burst([bob], [2.5, 3.5, 4.5, 5.5, 6.5]);
    expect(acks.filter((a) => a.ok)).toHaveLength(3);
    const refused = acks.filter((a) => !a.ok);
    expect(refused).toHaveLength(2);
    for (const a of refused) {
      expect(a).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED', retryable: true } });
    }
    expect(await moves()).toBe(3);
    // A refused command was never committed: the SAME commandId later applies, once.
    const i = acks.findIndex((a) => !a.ok);
    await quiet(600); // one token back at 2/s
    expect(await send(bob, must(sent[i]))).toMatchObject({ ok: true, wasDuplicate: false });
    await quiet(600); // a retry also takes a token
    expect(await send(bob, must(sent[i]))).toMatchObject({ ok: true, wasDuplicate: true });
    expect(await moves()).toBe(4);
  });

  it('the limit is per person across tabs, and other people are unaffected', async () => {
    const tab1 = await clients.connect('bob');
    const tab2 = await clients.connect('bob');
    const alice = await clients.connect('alice');
    for (const s of [tab1, tab2, alice]) await join(s, A());
    const { acks, version } = await burst([tab1, tab2], [2.5, 3.5, 4.5, 5.5]);
    expect(acks.map((a) => a.ok)).toEqual([true, true, true, false]);
    // Alice (the DM) has her own allowance.
    expect(await send(alice, moveTo(7.5, version))).toMatchObject({ ok: true });
  });

  it('moving between campaign pages (presence) does not use up the joins for the table', async () => {
    const bob = await clients.connect('bob');
    const acks = [];
    for (let n = 0; n < 5; n++) {
      acks.push(
        PresenceWatchAck.parse(
          await ask(bob, PRESENCE_EVENTS.watch, { protocolVersion: 1, campaignId: A() }),
        ),
      );
    }
    expect(acks.map((a) => a.ok)).toEqual([true, true, true, true, false]); // has its own limit
    expect(await join(bob, A())).toMatchObject({ ok: true });
  });

  it('DM commands are limited too (not unlimited by default)', async () => {
    const alice = await clients.connect('alice');
    await join(alice, A());
    const create = (n: number) =>
      envelope('token.create', {
        sceneId: cave,
        label: `Goblin ${n}`,
        position: { x: 1.5, y: 1.5 },
      });
    const acks = [];
    for (let n = 0; n < 4; n++) acks.push(await send(alice, create(n)));
    expect(acks.map((a) => a.ok)).toEqual([true, true, true, false]);
    expect(acks[3]).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(
      await count(
        `SELECT count(*)::text AS n FROM tokens WHERE campaign_id = $1 AND label LIKE 'Goblin %'`,
        [A()],
      ),
    ).toBe(3);
  });

  it('joins and scene views share a bounded allowance per person', async () => {
    const bob = await clients.connect('bob');
    const answers: unknown[] = [];
    for (let n = 0; n < 5; n++) {
      answers.push(
        SnapshotAck.parse(await ask(bob, 'campaign.join', { protocolVersion: 1, campaignId: A() })),
      );
    }
    expect(answers.slice(0, 4).every((a) => (a as { ok: boolean }).ok)).toBe(true);
    expect(answers[4]).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    const view = SnapshotAck.parse(
      await ask(bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: cave }),
    );
    expect(view).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
  });

  it('a socket cannot queue unbounded requests: beyond the cap they are answered RATE_LIMITED at once', async () => {
    const bob = await clients.connect('bob');
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        ask(bob, 'campaign.leave', { protocolVersion: 1, campaignId: A() }),
      ),
    );
    const limited = answers.filter(
      (a) => (a as { error?: { code: string } }).error?.code === 'RATE_LIMITED',
    );
    expect(limited.length).toBeGreaterThan(0);
    expect(answers.length - limited.length).toBeLessThanOrEqual(20);
    expect(answers.filter((a) => (a as { ok: boolean }).ok).length).toBeGreaterThanOrEqual(4);
    // The socket still works afterwards.
    expect(await ask(bob, 'campaign.leave', { protocolVersion: 1, campaignId: A() })).toEqual({
      ok: true,
    });
  });

  it('drag previews are limited per person across tabs (extras dropped); the end-of-drag always arrives', async () => {
    const alice = await clients.connect('alice');
    await join(alice, A());
    const got = inbox(alice);
    const tab1 = await clients.connect('bob');
    const tab2 = await clients.connect('bob');
    for (const s of [tab1, tab2]) await join(s, A());
    const preview = (s: Socket, position: { x: number; y: number } | null) =>
      s.emit('token.dragPreview', {
        protocolVersion: 1,
        campaignId: A(),
        tokenId: bobsToken,
        position,
      });
    for (let n = 0; n < 4; n++) {
      preview(tab1, { x: 2 + n, y: 3.5 });
      preview(tab2, { x: 2 + n, y: 4.5 });
      await quiet(80); // past the per-socket interval, so only the per-person limit applies
    }
    preview(tab1, null);
    await until(() => got.some((m) => (m.data as { position: unknown }).position === null));
    await quiet(100);
    const positions = got.filter((m) => m.name === 'token.dragPreviewed');
    expect(
      positions.filter((m) => (m.data as { position: unknown }).position !== null),
    ).toHaveLength(3);
  });
});

describe('failed socket logins are limited per address (T2.38)', () => {
  let hh: LiveHarness;
  let ww: World;
  beforeAll(async () => {
    hh = await startLiveHarness({ rateLimits: { authFailure: { burst: 3, perSecond: 0.001 } } });
    ww = await createWorld(hh.pool, hh.key);
  });
  afterAll(async () => {
    await ww?.cleanup();
    await hh?.close();
  });

  const tryConnect = (token: string) =>
    new Promise<string>((resolve) => {
      const s = connect(hh.url, {
        transports: ['websocket'],
        extraHeaders: { origin: hh.env.webOrigin },
        reconnection: false,
        auth: { token },
      });
      s.once('connect', () => {
        s.disconnect();
        resolve('connected');
      });
      s.once('connect_error', (e) => {
        s.disconnect();
        resolve(e.message);
      });
    });

  it('after repeated bad tokens, even a valid login from that address is refused, generically', async () => {
    expect(await tryConnect(await ww.people.bob.token())).toBe('connected');
    for (let n = 0; n < 3; n++) expect(await tryConnect('not-a-token')).toBe('UNAUTHENTICATED');
    expect(await tryConnect(await ww.people.bob.token())).toBe('UNAUTHENTICATED');
  });
});
