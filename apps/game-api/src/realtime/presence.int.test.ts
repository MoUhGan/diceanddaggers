/**
 * T2.37 — presence over real Socket.IO + PostgreSQL (REALTIME_PROTOCOL.md §10.4).
 * Short timings stand in for the real ~45 s away / ~10 s grace; the tracker's own timing
 * rules are unit-tested with a fake clock (live/presence.test.ts).
 */
import {
  MemberListResponse,
  PresenceStateEvent,
  PresenceUpdatedEvent,
  PresenceWatchAck,
} from '@vtt/shared';
import type { Socket } from 'socket.io-client';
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
  type Inbox,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

const AWAY_MS = 1_200;
const GRACE_MS = 300;

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
const B = () => w.campaigns.B.id;
const pid = (who: IdentityName) => w.people[who].profileId;

/** `presence.updated` events in an inbox, as [profileId, status]. */
const updates = (box: Inbox, campaignId: string) =>
  box
    .filter((m) => m.name === 'presence.updated')
    .map((m) => PresenceUpdatedEvent.parse(m.data))
    .filter((e) => e.campaignId === campaignId)
    .map((e) => [e.profileId, e.status] as const);
const about = (box: Inbox, who: IdentityName) =>
  box
    .filter((m) => m.name.startsWith('presence.'))
    .some((m) => JSON.stringify(m.data).includes(pid(who)));

async function joined(who: IdentityName, campaignId: string): Promise<[Socket, Inbox]> {
  const s = await clients.connect(who);
  const box = inbox(s, { presence: true });
  await join(s, campaignId);
  return [s, box];
}

const beat = (s: Socket, campaignId: string) =>
  s.emit('presence.heartbeat', { protocolVersion: 1, campaignId });

const lastSeen = async (who: IdentityName, campaignId: string) =>
  must(
    (
      await h.pool.query<{ t: Date | null; version: string }>(
        `SELECT last_seen_at AS t, version::text FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
        [campaignId, pid(who)],
      )
    ).rows[0],
  );

beforeAll(async () => {
  h = await startLiveHarness({
    presence: {
      awayAfterMs: AWAY_MS,
      graceMs: GRACE_MS,
      sweepEveryMs: 25,
      lastSeenEveryMs: 60_000,
    },
  });
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false }); // live rooms, not the PC gate
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('presence (T2.37)', () => {
  it('a joiner gets the full list; others hear "online"; last_seen_at is set without a version bump', async () => {
    const before = await lastSeen('bob', A());
    const [, alice] = await joined('alice', A());
    const [, bob] = await joined('bob', A());
    await until(() => updates(alice, A()).length > 1);
    expect(updates(alice, A())).toEqual([
      [pid('alice'), 'online'],
      [pid('bob'), 'online'],
    ]);
    const state = PresenceStateEvent.parse(must(bob.find((m) => m.name === 'presence.state')).data);
    expect(state.members.map((m) => m.profileId).sort()).toEqual([pid('alice'), pid('bob')].sort());
    expect(state.members.every((m) => m.status === 'online')).toBe(true);
    let row = await lastSeen('bob', A());
    for (let i = 0; i < 50 && row.t === null; i++) {
      await quiet(20);
      row = await lastSeen('bob', A());
    }
    expect(before.t).toBeNull();
    expect(row.t).not.toBeNull();
    expect(row.version).toBe(before.version);
  });

  it('two tabs are one person: one "online"; closing one tab changes nothing; the last → offline after grace', async () => {
    const [, alice] = await joined('alice', A());
    const [tab1] = await joined('bob', A());
    const [tab2] = await joined('bob', A());
    await quiet(100);
    expect(updates(alice, A()).filter(([p]) => p === pid('bob'))).toEqual([[pid('bob'), 'online']]);
    tab1.disconnect();
    await quiet(GRACE_MS + 150);
    expect(updates(alice, A()).filter(([p]) => p === pid('bob'))).toHaveLength(1);
    const closedAt = Date.now();
    tab2.disconnect();
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('bob') && s === 'offline'));
    expect(Date.now() - closedAt).toBeGreaterThanOrEqual(GRACE_MS - 50);
  });

  it('a quick reconnect within the grace period shows no offline', async () => {
    const [, alice] = await joined('alice', A());
    const [tab] = await joined('bob', A());
    tab.disconnect();
    await quiet(GRACE_MS / 3);
    await joined('bob', A());
    await quiet(GRACE_MS + 150);
    expect(updates(alice, A()).filter(([p]) => p === pid('bob'))).toEqual([[pid('bob'), 'online']]);
  });

  it('no heartbeat → away; a heartbeat → online again', async () => {
    const [aliceSock, alice] = await joined('alice', A());
    const [bobSock] = await joined('bob', A());
    const keepAlice = setInterval(() => beat(aliceSock, A()), AWAY_MS / 4);
    try {
      await until(() => updates(alice, A()).some(([p, s]) => p === pid('bob') && s === 'away'));
      beat(bobSock, A());
      await until(() => updates(alice, A()).filter(([p]) => p === pid('bob')).length === 3);
      expect(updates(alice, A()).filter(([p]) => p === pid('bob'))).toEqual([
        [pid('bob'), 'online'],
        [pid('bob'), 'away'],
        [pid('bob'), 'online'],
      ]);
      expect(updates(alice, A()).filter(([p]) => p === pid('alice'))).toEqual([
        [pid('alice'), 'online'],
      ]);
    } finally {
      clearInterval(keepAlice);
    }
  });

  it('campaigns are isolated: presence in B never reaches a member only of A', async () => {
    const [, carmen] = await joined('carmen', A()); // co-DM of A, not in B
    await joined('erin', B());
    await joined('bob', B()); // bob is in both; here he joins B only
    await quiet(200);
    expect(about(carmen, 'erin')).toBe(false);
    expect(about(carmen, 'bob')).toBe(false);
  });

  it('a non-member cannot appear or listen: join refused, heartbeats ignored, nothing received', async () => {
    const [, alice] = await joined('alice', A());
    const erin = await clients.connect('erin');
    const erinBox = inbox(erin, { presence: true });
    await expect(join(erin, A())).rejects.toThrow();
    beat(erin, A());
    await joined('bob', A()); // a change erin must not hear about
    await quiet(200);
    expect(about(alice, 'erin')).toBe(false);
    expect(erinBox.some((m) => m.name.startsWith('presence.'))).toBe(false);
  });

  it('a heartbeat naming another campaign does not count', async () => {
    const [, alice] = await joined('alice', A());
    const [bobSock] = await joined('bob', B());
    const t = setInterval(() => beat(bobSock, A()), AWAY_MS / 4);
    try {
      await quiet(AWAY_MS + 150);
      expect(about(alice, 'bob')).toBe(false);
    } finally {
      clearInterval(t);
    }
  });

  it('a removed member goes offline at once (no grace) and hears nothing more', async () => {
    const [, alice] = await joined('alice', A());
    const [, bob] = await joined('bob', A());
    await until(() => updates(alice, A()).some(([p]) => p === pid('bob')));
    const at = Date.now();
    const r = await w.as(h.app, 'alice', 'DELETE', `/api/campaigns/${A()}/members/${pid('bob')}`);
    expect(r.statusCode).toBe(204);
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('bob') && s === 'offline'));
    expect(Date.now() - at).toBeLessThan(GRACE_MS);
    const heard = bob.length;
    await joined('carmen', A());
    await quiet(150);
    expect(bob.slice(heard).some((m) => m.name.startsWith('presence.'))).toBe(false);
  });
});

/** Watch presence the way every campaign page does (owner request 2026-12-18). */
const watch = async (s: Socket, campaignId: string) =>
  PresenceWatchAck.parse(await ask(s, 'presence.watch', { protocolVersion: 1, campaignId }));

async function watching(who: IdentityName, campaignId: string): Promise<[Socket, Inbox]> {
  const s = await clients.connect(who);
  const all = inbox(s, { presence: true });
  const r = await watch(s, campaignId);
  if (!r.ok) throw new Error('watch failed');
  return [s, all];
}

describe('presence watch on every campaign page (owner request 2026-12-18)', () => {
  it('any member is online while watching and hears changes, with no game state at all', async () => {
    const [, alice] = await joined('alice', A());
    const drew = await clients.connect('drew'); // a spectator: no table needed
    const drewGame = inbox(drew);
    const drewAll = inbox(drew, { presence: true });
    const r = await watch(drew, A());
    expect(r.ok && r.members.map((m) => m.profileId)).toContain(pid('drew'));
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('drew') && s === 'online'));
    await joined('bob', A());
    await until(() => updates(drewAll, A()).some(([p, s]) => p === pid('bob') && s === 'online'));
    await quiet(100);
    // Only presence: no snapshot, token, chat or other game events.
    expect(drewGame.filter((m) => m.name !== 'connect')).toEqual([]);
  });

  it('needs no ready character: a player the table turns away still shows online', async () => {
    await w.cleanup();
    w = await createWorld(h.pool, h.key); // players need a ready character to play
    const [, alice] = await joined('alice', A());
    const bob = await clients.connect('bob');
    await expect(join(bob, A())).rejects.toThrow();
    expect((await watch(bob, A())).ok).toBe(true);
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('bob') && s === 'online'));
  });

  it('a non-member is refused, never appears and hears nothing', async () => {
    const [, alice] = await joined('alice', A());
    const erin = await clients.connect('erin');
    const erinBox = inbox(erin, { presence: true });
    const r = await watch(erin, A());
    expect(r).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    beat(erin, A());
    await joined('bob', A());
    await quiet(200);
    expect(about(alice, 'erin')).toBe(false);
    expect(erinBox.some((m) => m.name.startsWith('presence.'))).toBe(false);
  });

  it('watching B says nothing about A, and switching campaigns leaves the first', async () => {
    const [, carmen] = await joined('carmen', A()); // in A only
    const [bobSock] = await watching('bob', A());
    await until(() => updates(carmen, A()).some(([p, s]) => p === pid('bob') && s === 'online'));
    expect((await watch(bobSock, B())).ok).toBe(true);
    await until(() => updates(carmen, A()).some(([p, s]) => p === pid('bob') && s === 'offline'));
    const [, erinBox] = await watching('erin', B());
    await quiet(150);
    expect(about(carmen, 'erin')).toBe(false);
    expect(updates(erinBox, A())).toEqual([]);
  });

  it('unwatching goes offline at once; a removed member goes offline at once and hears no more', async () => {
    const [, alice] = await joined('alice', A());
    const [drew] = await watching('drew', A());
    await until(() => updates(alice, A()).some(([p]) => p === pid('drew')));
    expect(await ask(drew, 'presence.unwatch', { protocolVersion: 1, campaignId: A() })).toEqual({
      ok: true,
    });
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('drew') && s === 'offline'));

    const [, bob] = await watching('bob', A());
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('bob') && s === 'online'));
    const at = Date.now();
    const r = await w.as(h.app, 'alice', 'DELETE', `/api/campaigns/${A()}/members/${pid('bob')}`);
    expect(r.statusCode).toBe(204);
    await until(() => updates(alice, A()).some(([p, s]) => p === pid('bob') && s === 'offline'));
    expect(Date.now() - at).toBeLessThan(GRACE_MS);
    await until(() => bob.some((m) => m.name === 'campaign.access_changed'));
    const heard = bob.length;
    await joined('carmen', A());
    await quiet(150);
    expect(bob.slice(heard).some((m) => m.name.startsWith('presence.'))).toBe(false);
  });

  it('heartbeats keep a watcher online, and the member list shows when they were last seen', async () => {
    const [, alice] = await joined('alice', A());
    const [drewSock] = await watching('drew', A());
    const keep = setInterval(() => beat(drewSock, A()), AWAY_MS / 4);
    try {
      await quiet(AWAY_MS + 200);
      expect(updates(alice, A()).filter(([p]) => p === pid('drew'))).toEqual([
        [pid('drew'), 'online'],
      ]);
    } finally {
      clearInterval(keep);
    }
    let seen: string | null = null;
    for (let i = 0; i < 50 && !seen; i++) {
      const res = await w.as(h.app, 'bob', 'GET', `/api/campaigns/${A()}/members`);
      seen =
        MemberListResponse.parse(res.json()).data.find((m) => m.profileId === pid('drew'))
          ?.lastSeenAt ?? null;
      if (!seen) await quiet(20);
    }
    expect(seen).not.toBeNull();
  });
});
