import { describe, expect, it } from 'vitest';
import { flushPendingSaves, registerPendingSave } from './pending-saves';

describe('pending saves (T2.06)', () => {
  it('waits for every registered flusher; unregistered ones are skipped', async () => {
    const done: string[] = [];
    const a = registerPendingSave(async () => {
      await new Promise((r) => setTimeout(r, 20));
      done.push('a');
    });
    const b = registerPendingSave(async () => {
      done.push('b');
    });
    b();
    await flushPendingSaves();
    expect(done).toEqual(['a']);
    a();
  });

  it('a failing flusher does not block the others', async () => {
    const done: string[] = [];
    const a = registerPendingSave(() => Promise.reject(new Error('offline')));
    const b = registerPendingSave(async () => {
      done.push('b');
    });
    await flushPendingSaves();
    expect(done).toEqual(['b']);
    a();
    b();
  });

  it('never waits longer than the limit', async () => {
    const stop = registerPendingSave(() => new Promise<void>(() => undefined));
    const t = Date.now();
    await flushPendingSaves(50);
    expect(Date.now() - t).toBeLessThan(1_000);
    stop();
  });
});
