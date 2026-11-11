import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearPendingInvite,
  readPendingInvite,
  savePendingInvite,
  takeCodeFromFragment,
} from './pending-invite';

const CODE = 'A'.repeat(43);

/** Minimal in-memory localStorage for the node test environment. */
beforeEach(() => {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    get length() {
      return store.size;
    },
  } as Storage;
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'localStorage');
});

describe('pending invitation (T1.15)', () => {
  it('keeps a valid code for one hour, then forgets it', () => {
    expect(savePendingInvite(CODE, 0)).toBe(true);
    expect(readPendingInvite(59 * 60_000)).toBe(CODE);
    expect(readPendingInvite(61 * 60_000)).toBeNull();
    expect(localStorage.getItem('vtt.pendingInvite')).toBeNull(); // expired entry removed
  });

  it('refuses malformed codes and tampered storage', () => {
    expect(savePendingInvite('not a code')).toBe(false);
    localStorage.setItem(
      'vtt.pendingInvite',
      JSON.stringify({ code: '<script>', savedAt: Date.now() }),
    );
    expect(readPendingInvite()).toBeNull();
    localStorage.setItem('vtt.pendingInvite', '{broken');
    expect(readPendingInvite()).toBeNull();
  });

  it('clear removes it', () => {
    savePendingInvite(CODE);
    clearPendingInvite();
    expect(readPendingInvite()).toBeNull();
  });

  it('takes the code from the fragment and strips it from the address bar', () => {
    let replaced = '';
    const loc = { hash: `#${CODE}`, pathname: '/join', search: '' } as Location;
    const hist = {
      state: null,
      replaceState: (_s: unknown, _t: string, url: string) => void (replaced = url),
    } as History;
    expect(takeCodeFromFragment(loc, hist)).toBe(CODE);
    expect(replaced).toBe('/join');
    expect(takeCodeFromFragment({ ...loc, hash: '#junk' } as Location, hist)).toBeNull();
    expect(takeCodeFromFragment({ ...loc, hash: '' } as Location, hist)).toBeNull();
  });
});
