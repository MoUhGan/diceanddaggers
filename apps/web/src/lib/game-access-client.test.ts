import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GameAccessClient,
  GameAccessUnavailableError,
  NotSignedInError,
  REFRESH_BEFORE_EXPIRY_MS,
} from './game-access-client';

/** A controllable world: fake clock, timers and /api/game-access responses. */
function harness(responses: (() => Response)[]) {
  let now = 1_000_000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const calls: { url: string; init?: RequestInit }[] = [];
  const queue = [...responses];
  const client = new GameAccessClient({
    now: () => now,
    setTimeout: (fn, ms) => {
      const t = { at: now + ms, fn, id: nextId++ };
      timers.push(t);
      return t.id;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    fetch: async (url, init) => {
      calls.push({ url: String(url), ...(init ? { init } : {}) });
      const next = queue.shift();
      if (!next) throw new Error('unexpected fetch');
      return next();
    },
  });
  return {
    client,
    calls,
    timers,
    advance: async (ms: number) => {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= now) {
          timers.splice(timers.indexOf(t), 1);
          t.fn();
        }
      }
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const tokenRes =
  (token: string, ttl = 300) =>
  () =>
    new Response(
      JSON.stringify({ data: { accessToken: token, tokenType: 'Bearer', expiresInSeconds: ttl } }),
      {
        status: 200,
      },
    );
const status =
  (code: number, body: unknown = {}) =>
  () =>
    new Response(JSON.stringify(body), { status: code });

describe('GameAccessClient (T1.09)', () => {
  it('fetches once, caches in memory, and shares one request between concurrent callers', async () => {
    const h = harness([tokenRes('t1')]);
    const [a, b, c] = await Promise.all([
      h.client.getToken(),
      h.client.getToken(),
      h.client.getToken(),
    ]);
    expect([a, b, c]).toEqual(['t1', 't1', 't1']);
    expect(await h.client.getToken()).toBe('t1');
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.url).toBe('/api/game-access');
    expect(h.calls[0]?.init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
    });
  });

  it('refreshes automatically 60 s before expiry and notifies listeners', async () => {
    const h = harness([tokenRes('t1'), tokenRes('t2')]);
    const seen: string[] = [];
    h.client.onToken((t) => seen.push(t));
    await h.client.getToken();
    await h.advance(300_000 - REFRESH_BEFORE_EXPIRY_MS - 1);
    expect(h.calls).toHaveLength(1); // not yet
    await h.advance(1);
    expect(h.calls).toHaveLength(2);
    expect(seen).toEqual(['t1', 't2']);
    expect(await h.client.getToken()).toBe('t2');
  });

  it('never hands out a token with less than a minute left', async () => {
    const h = harness([tokenRes('short', 30), tokenRes('fresh')]);
    expect(await h.client.getToken()).toBe('short');
    expect(await h.client.getToken()).toBe('fresh');
  });

  it('reports signed-out (401) and server problems distinctly, keeping nothing', async () => {
    const h = harness([status(401), status(503)]);
    await expect(h.client.getToken()).rejects.toBeInstanceOf(NotSignedInError);
    await expect(h.client.getToken()).rejects.toBeInstanceOf(GameAccessUnavailableError);
  });

  it('clear() at sign-out drops the token, cancels the timer and ignores an in-flight result', async () => {
    const h = harness([tokenRes('t1'), tokenRes('late'), tokenRes('t3')]);
    await h.client.getToken();
    expect(h.timers).toHaveLength(1);
    const inflight = h.client.refresh();
    h.client.clear();
    expect(h.timers).toHaveLength(0);
    await expect(inflight).rejects.toBeInstanceOf(NotSignedInError);
    expect(await h.client.getToken()).toBe('t3'); // a new sign-in fetches a new token
  });

  it('apiFetch sends the bearer token, refreshes once on TOKEN_EXPIRED, and only for GET', async () => {
    const h = harness([
      tokenRes('t1'),
      status(401, { error: { code: 'TOKEN_EXPIRED' } }),
      tokenRes('t2'),
      () => new Response('{"ok":true}', { status: 200 }),
    ]);
    const res = await h.client.apiFetch('http://127.0.0.1:4000/api/me');
    expect(res.status).toBe(200);
    const auths = h.calls
      .filter((c) => c.url.includes('/api/me'))
      .map((c) => (c.init?.headers as Record<string, string>).authorization);
    expect(auths).toEqual(['Bearer t1', 'Bearer t2']);
    expect(h.calls.find((c) => c.url.includes('/api/me'))?.init?.credentials).toBe('omit');

    const p = harness([tokenRes('t1'), status(401, { error: { code: 'TOKEN_EXPIRED' } })]);
    const post = await p.client.apiFetch('http://127.0.0.1:4000/api/x', { method: 'POST' });
    expect(post.status).toBe(401); // not retried: POST is not safe to repeat blindly
  });

  it('never touches browser storage or puts the token in a URL (source check)', () => {
    for (const file of ['game-access-client.ts', 'game-socket.ts']) {
      // Code only: the doc comments deliberately name what must never be used.
      const src = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(src, file).not.toMatch(/localStorage|sessionStorage|document\.cookie|indexedDB/);
      expect(src, file).not.toMatch(/[?&]token=/);
    }
  });
});
