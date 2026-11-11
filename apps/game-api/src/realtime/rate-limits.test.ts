import { describe, expect, it } from 'vitest';
import { DEFAULT_LIVE_RATE_LIMITS, RateLimiter, RefusalLog } from './rate-limits.js';

describe('RateLimiter (T2.38)', () => {
  it('allows a burst, then refuses until tokens refill', () => {
    const l = new RateLimiter({ burst: 3, perSecond: 1 });
    expect([1, 2, 3, 4].map(() => l.take('k', 0))).toEqual([true, true, true, false]);
    expect(l.take('k', 999)).toBe(false);
    expect(l.take('k', 1_000)).toBe(true);
    expect(l.take('k', 1_000)).toBe(false);
  });

  it('a steady rate at the limit is never refused', () => {
    const l = new RateLimiter({ burst: 20, perSecond: 10 });
    for (let t = 0; t < 60_000; t += 100) expect(l.take('k', t)).toBe(true);
  });

  it('keys are independent', () => {
    const l = new RateLimiter({ burst: 1, perSecond: 1 });
    expect(l.take('a', 0)).toBe(true);
    expect(l.take('a', 0)).toBe(false);
    expect(l.take('b', 0)).toBe(true);
  });

  it('refill never exceeds the burst', () => {
    const l = new RateLimiter({ burst: 2, perSecond: 10 });
    l.take('k', 0);
    expect([1, 2, 3].map(() => l.take('k', 3_600_000))).toEqual([true, true, false]);
  });

  it('exhausted() reports without taking', () => {
    const l = new RateLimiter({ burst: 1, perSecond: 1 });
    expect(l.exhausted('k', 0)).toBe(false);
    l.take('k', 0);
    expect(l.exhausted('k', 0)).toBe(true);
    expect(l.exhausted('k', 1_000)).toBe(false);
  });

  it('memory stays bounded: full buckets are pruned, a full table refuses new keys', () => {
    const l = new RateLimiter({ burst: 1, perSecond: 1 }, 3);
    for (const k of ['a', 'b', 'c']) l.take(k, 0);
    expect(l.take('d', 0)).toBe(false); // nothing refilled yet: refuse, do not grow
    expect(l.size).toBe(3);
    expect(l.take('d', 2_000)).toBe(true); // the old ones refilled and were pruned
    expect(l.size).toBe(1);
  });

  it('defaults match REALTIME_PROTOCOL §11.2 (moves ~10/s, previews ≤ 15/s, bounded joins)', () => {
    const d = DEFAULT_LIVE_RATE_LIMITS;
    expect(d.move.perSecond).toBe(10);
    expect(d.preview.perSecond).toBeLessThanOrEqual(15);
    expect(d.join.perSecond).toBeLessThan(1);
    expect(d.command.perSecond).toBeGreaterThan(0); // DM commands are limited too
    expect(d.maxPendingPerSocket).toBeGreaterThan(0);
  });
});

describe('RefusalLog', () => {
  it('logs once per key per window', () => {
    const r = new RefusalLog(10_000);
    expect(r.shouldLog('k', 0)).toBe(true);
    expect(r.shouldLog('k', 9_999)).toBe(false);
    expect(r.shouldLog('j', 5_000)).toBe(true);
    expect(r.shouldLog('k', 10_000)).toBe(true);
  });
});
