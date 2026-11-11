import { beforeEach, describe, expect, it } from 'vitest';
import { PresenceTracker, type PresenceChange, type PresenceTiming } from './presence.js';

const T: PresenceTiming = {
  awayAfterMs: 45_000,
  graceMs: 10_000,
  lastSeenEveryMs: 60_000,
  sweepEveryMs: 5_000,
};
const C = 'campaign-1';

let changes: [string, string, PresenceChange][];
let touches: string[];
let p: PresenceTracker;

beforeEach(() => {
  changes = [];
  touches = [];
  p = new PresenceTracker(T, {
    changed: (c, who, s) => changes.push([c, who, s]),
    touch: (_c, who) => touches.push(who),
  });
});

describe('PresenceTracker (T2.37)', () => {
  it('joining makes a person online once and touches last_seen_at', () => {
    p.connect(C, 'bob', 's1', 0);
    expect(changes).toEqual([[C, 'bob', 'online']]);
    expect(touches).toEqual(['bob']);
    expect(p.list(C)).toEqual([{ profileId: 'bob', status: 'online' }]);
  });

  it('two tabs are one person; the second tab announces nothing', () => {
    p.connect(C, 'bob', 's1', 0);
    p.connect(C, 'bob', 's2', 1_000);
    expect(changes).toHaveLength(1);
    expect(p.list(C)).toHaveLength(1);
  });

  it('no heartbeat for 45 s → away; a heartbeat → online again', () => {
    p.connect(C, 'bob', 's1', 0);
    p.tick(44_999);
    expect(p.list(C)[0]?.status).toBe('online');
    p.tick(45_000);
    expect(p.list(C)[0]?.status).toBe('away');
    expect(p.beat(C, 's1', 50_000)).toBe(true);
    expect(changes.map((c) => c[2])).toEqual(['online', 'away', 'online']);
  });

  it('heartbeats every 15 s keep a person online', () => {
    p.connect(C, 'bob', 's1', 0);
    for (let t = 15_000; t <= 300_000; t += 15_000) {
      p.beat(C, 's1', t);
      p.tick(t + 5_000);
    }
    expect(changes).toEqual([[C, 'bob', 'online']]);
  });

  it('any one active tab keeps the person online (hidden tab stops beating)', () => {
    p.connect(C, 'bob', 'hidden', 0);
    p.connect(C, 'bob', 'visible', 0);
    for (let t = 15_000; t <= 120_000; t += 15_000) p.beat(C, 'visible', t);
    p.tick(120_000);
    expect(p.list(C)[0]?.status).toBe('online');
  });

  it('closing one of two tabs keeps the person present', () => {
    p.connect(C, 'bob', 's1', 0);
    p.connect(C, 'bob', 's2', 0);
    p.disconnect('s1', 1_000);
    p.tick(60_000_000);
    expect(p.list(C)).toHaveLength(1);
    expect(changes.map((c) => c[2])).toEqual(['online', 'away']);
  });

  it('closing the last tab → offline only after the grace period', () => {
    p.connect(C, 'bob', 's1', 0);
    p.disconnect('s1', 1_000);
    p.tick(10_999);
    expect(p.list(C)).toHaveLength(1);
    p.tick(11_000);
    expect(p.list(C)).toEqual([]);
    expect(changes.at(-1)).toEqual([C, 'bob', 'offline']);
    expect(touches).toEqual(['bob', 'bob']);
  });

  it('reconnecting within the grace period: no offline/online flicker', () => {
    p.connect(C, 'bob', 's1', 0);
    p.disconnect('s1', 1_000);
    p.connect(C, 'bob', 's2', 5_000);
    p.tick(100_000);
    expect(changes.map((c) => c[2])).toEqual(['online', 'away']);
  });

  it('leaving the room while connected (eviction) → offline at once', () => {
    p.connect(C, 'bob', 's1', 0);
    p.leave('s1', 1_000);
    expect(p.list(C)).toEqual([]);
    expect(changes.at(-1)).toEqual([C, 'bob', 'offline']);
  });

  it('a heartbeat for another campaign, or from an untracked socket, is ignored', () => {
    p.connect(C, 'bob', 's1', 0);
    expect(p.beat('campaign-2', 's1', 1_000)).toBe(false);
    expect(p.beat(C, 'nobody', 1_000)).toBe(false);
    expect(p.list('campaign-2')).toEqual([]);
  });

  it('a socket that joins another campaign leaves the first one', () => {
    p.connect(C, 'bob', 's1', 0);
    p.connect('campaign-2', 'bob', 's1', 1_000);
    expect(p.list(C)).toEqual([]);
    expect(p.list('campaign-2')).toHaveLength(1);
  });

  it('last_seen_at is touched at most once a minute while online', () => {
    p.connect(C, 'bob', 's1', 0);
    for (let t = 15_000; t <= 180_000; t += 15_000) p.beat(C, 's1', t);
    expect(touches).toEqual(['bob', 'bob', 'bob', 'bob']); // 0, 60 s, 120 s, 180 s
  });

  it('campaigns are separate', () => {
    p.connect(C, 'bob', 's1', 0);
    p.connect('campaign-2', 'erin', 's2', 0);
    expect(p.list(C).map((x) => x.profileId)).toEqual(['bob']);
    expect(p.list('campaign-2').map((x) => x.profileId)).toEqual(['erin']);
  });
});
