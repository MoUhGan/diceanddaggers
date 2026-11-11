import { describe, expect, it } from 'vitest';
import { AttemptLimiter } from './attempt-limiter.js';

describe('AttemptLimiter (T1.15)', () => {
  it('allows max attempts per window, then refuses with a sensible Retry-After', () => {
    let now = 1_000_000;
    const l = new AttemptLimiter(3, 60_000, () => now);
    expect([l.hit('a'), l.hit('a'), l.hit('a')].every((r) => r.ok)).toBe(true);
    const blocked = l.hit('a');
    expect(blocked).toEqual({ ok: false, retryAfterSeconds: 60 });
    expect(l.hit('b').ok).toBe(true); // keys are independent
    now += 30_000;
    expect(l.hit('a')).toEqual({ ok: false, retryAfterSeconds: 30 });
    now += 30_001; // the first attempts have left the window
    expect(l.hit('a').ok).toBe(true);
  });

  it('refused attempts do not extend the lockout', () => {
    let now = 0;
    const l = new AttemptLimiter(1, 10_000, () => now);
    l.hit('k');
    for (let i = 0; i < 50; i++) l.hit('k');
    now = 10_001;
    expect(l.hit('k').ok).toBe(true);
  });
});
