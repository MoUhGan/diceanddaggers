/**
 * T1.20 — persistence across a REAL game-api process restart and across sign-out /
 * sign-in. The scenario runs over HTTP against `src/server.ts` in its own process; the
 * process is stopped, a new one is started, and every identity's view must be identical.
 * (PostgreSQL restart: `persistence-drill.ts`, run with an elevated service restart.)
 */
import { runMigrations } from '@vtt/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { playScenario, snapshot, type Call } from './scenario.js';
import { startServer, type ServerProcess } from './server-process.js';
import { createWorld, type World } from './world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let w: World;
let server: ServerProcess | null = null;

const httpCall =
  (base: () => string): Call =>
  async (who, method, url, opts = {}) => {
    const res = await fetch(`${base()}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${await w.people[who].token()}`,
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...opts.headers,
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    return { status: res.status, json: res.status === 204 ? null : await res.json() };
  };

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  w = await createWorld(pool, key);
}, 60_000);

afterAll(async () => {
  await server?.stop();
  await w?.cleanup();
  await pool.end();
});

describe('persistence (T1.20)', () => {
  it('everything survives a real API process restart, unchanged', async () => {
    server = await startServer(key);
    const call = httpCall(() => server?.url ?? '');
    const campaignId = await playScenario(w, call);
    const before = await snapshot(w, call, campaignId);

    // Sanity: the scenario really produced the state we think it did.
    expect(
      (before['bob.me'] as { body: { data: { displayName: string } } }).body.data.displayName,
    ).toBe('Bob the Bold');
    expect((before['drew.campaign'] as { status: number }).status).toBe(404); // removed
    expect(
      (before['erin.campaign'] as { body: { data: { myRole: string } } }).body.data.myRole,
    ).toBe('spectator');
    expect(
      (before['carmen.members'] as { body: { data: { admin: unknown }[] } }).body.data[0]?.admin,
    ).not.toBeNull();

    expect(await server.stop()).toBe(0); // clean shutdown
    server = await startServer(key); // a brand-new process
    const after = await snapshot(w, call, campaignId);
    expect(after).toEqual(before);
  }, 120_000);

  it('sign-out ends access; signing in again finds everything as it was', async () => {
    server ??= await startServer(key);
    const call = httpCall(() => server?.url ?? '');
    const list = await call('bob', 'GET', '/api/campaigns');
    const me = await call('bob', 'GET', '/api/me');
    await pool.query(`DELETE FROM session WHERE id = $1`, [w.people.bob.sessionId]); // sign-out
    expect((await call('bob', 'GET', '/api/campaigns')).status).toBe(401);
    await w.newSession('bob'); // sign in again
    const stripMeta = (r: { json: unknown }) => ({ ...(r.json as object), meta: null });
    expect(stripMeta(await call('bob', 'GET', '/api/campaigns'))).toEqual(stripMeta(list));
    expect(stripMeta(await call('bob', 'GET', '/api/me'))).toEqual(stripMeta(me));
  }, 60_000);
});
