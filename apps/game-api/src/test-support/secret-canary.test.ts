import { describe, expect, it } from 'vitest';
import { createCanaries } from './secret-canary.js';

/** T2.31 — the canary helper must itself catch leaks wherever they hide. */
describe('secret canaries (T2.31)', () => {
  it('finds markers in nested values, keys, arrays, strings, errors; case-insensitively', () => {
    const c = createCanaries();
    const secret = c.text('note');
    const id = c.id('row', 'a1b2c3d4-0000-4000-8000-000000000000');
    expect(c.found({ a: [{ b: `xx${secret}yy` }] })).toEqual(['note']);
    expect(c.found({ [secret]: 1 })).toEqual(['note']);
    expect(c.found(secret.toLowerCase())).toEqual(['note']);
    expect(c.found(new Error(`boom ${id.toUpperCase()}`))).toEqual(['row']);
    expect(c.found(Buffer.from(`${secret}`))).toEqual(['note']);
    expect(c.found({ big: 10n, m: new Map([[id, 1]]) })).toEqual(['row']);
    expect(c.found({ safe: 'nothing here' })).toEqual([]);
  });

  it('assertAbsent names the leak; assertPresent refuses a vacuous check', () => {
    const c = createCanaries();
    const s = c.text('hidden token');
    expect(() => c.assertAbsent({ s }, 'player view')).toThrow(/player view: hidden token/);
    expect(() => c.assertAbsent({ ok: 1 }, 'player view')).not.toThrow();
    expect(() => c.assertPresent({ ok: 1 }, 'dm view')).toThrow(/missing canaries/);
    expect(() => c.assertPresent({ s }, 'dm view')).not.toThrow();
    expect(() => createCanaries().assertPresent({}, 'x')).toThrow(/no canaries/);
    expect(() => c.id('short', 'abc')).toThrow();
  });

  it('markers are unique per helper and per call', () => {
    const a = createCanaries();
    const b = createCanaries();
    const x = a.text('x');
    expect(a.text('y')).not.toBe(x);
    expect(b.text('x')).not.toBe(x);
  });
});
