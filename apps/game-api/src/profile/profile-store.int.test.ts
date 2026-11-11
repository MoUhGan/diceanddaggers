/**
 * T1.10 — `GET/PATCH /api/me` against real PostgreSQL (test database, synthetic rows),
 * through the real token verifier and session lookup.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { ErrorResponse, Me } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { createProfileStore } from './profile-store.js';

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;
const users = {
  alice: { id: `me-alice-${run}`, sid: `me-sa-${run}`, profile: '' },
  bob: { id: `me-bob-${run}`, sid: `me-sb-${run}`, profile: '' },
};

async function seed(u: { id: string; sid: string; profile: string }) {
  await pool.query(`INSERT INTO "user" (id, name, email) VALUES ($1, $1, $2)`, [
    u.id,
    `${u.id}@example.test`,
  ]);
  const r = await pool.query<{ id: string }>(
    `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $1) RETURNING id`,
    [u.id],
  );
  u.profile = r.rows[0]?.id ?? '';
  await pool.query(
    `INSERT INTO session (id, user_id, token, expires_at, updated_at)
     VALUES ($1, $2, $3, now() + interval '1 hour', now())`,
    [u.sid, u.id, `tok-${u.sid}`],
  );
}

const auth = async (u: { id: string; sid: string }) => ({
  authorization: `Bearer ${await signTestToken({ key, sub: u.id, sid: u.sid })}`,
});

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  await seed(users.alice);
  await seed(users.bob);
  app = await buildApp({
    env,
    logger: false,
    verifier: createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    profileStore: createProfileStore(pool),
  });
});

afterAll(async () => {
  await app?.close();
  const ids = [users.alice.id, users.bob.id];
  await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [ids]);
  await pool.end();
});

describe('/api/me on PostgreSQL (T1.10)', () => {
  it('GET returns the token holder’s profile and Better Auth email only', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: await auth(users.alice),
    });
    expect(res.statusCode).toBe(200);
    const me = Me.parse((res.json() as { data: unknown }).data);
    expect(me).toMatchObject({
      profileId: users.alice.profile,
      displayName: users.alice.id,
      email: `${users.alice.id}@example.test`,
      emailVerified: false,
    });
    expect(res.headers.etag).toMatch(/^"\d+"$/);
    // No session id, session token or auth-user id field in the response.
    for (const leak of [users.alice.sid, `tok-${users.alice.sid}`, '"authUserId"']) {
      expect(res.body).not.toContain(leak);
    }
  });

  it('PATCH changes only the caller’s row, persists, and bumps the ETag', async () => {
    const h = await auth(users.alice);
    const before = await app.inject({ method: 'GET', url: '/api/me', headers: h });
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        ...h,
        'content-type': 'application/json',
        'if-match': before.headers.etag as string,
      },
      payload: { displayName: '  Alice   the Brave ', preferences: { theme: 'dark' } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers.etag).not.toBe(before.headers.etag);

    const row = await pool.query<{ display_name: string; preferences: Record<string, unknown> }>(
      'SELECT display_name, preferences FROM profiles WHERE id = $1',
      [users.alice.profile],
    );
    expect(row.rows[0]).toEqual({
      display_name: 'Alice the Brave',
      preferences: { theme: 'dark', version: 1 },
    });
    const bob = await pool.query<{ display_name: string }>(
      'SELECT display_name FROM profiles WHERE id = $1',
      [users.bob.profile],
    );
    expect(bob.rows[0]?.display_name).toBe(users.bob.id);

    // The old ETag is now stale.
    const stale = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: {
        ...h,
        'content-type': 'application/json',
        'if-match': before.headers.etag as string,
      },
      payload: { displayName: 'Overwrite' },
    });
    expect(stale.statusCode).toBe(412);
    expect(ErrorResponse.parse(stale.json()).error.code).toBe('PRECONDITION_FAILED');
  });

  it('concurrent preference changes to different fields are all kept (atomic merge)', async () => {
    const h = { ...(await auth(users.bob)), 'content-type': 'application/json' };
    const changes = [
      { theme: 'light' },
      { reducedMotion: true },
      { diceAnimation: false },
      { mapQuality: 'high' },
      { distanceUnits: 'meters' },
    ];
    const results = await Promise.all(
      changes.map((preferences) =>
        app.inject({ method: 'PATCH', url: '/api/me', headers: h, payload: { preferences } }),
      ),
    );
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    const res = await app.inject({ method: 'GET', url: '/api/me', headers: await auth(users.bob) });
    expect(Me.parse((res.json() as { data: unknown }).data).preferences).toEqual({
      version: 1,
      theme: 'light',
      reducedMotion: true,
      diceAnimation: false,
      mapQuality: 'high',
      distanceUnits: 'meters',
    });
  });

  it('junk stored preferences are sanitized on read and repaired on the next write', async () => {
    await pool.query(`UPDATE profiles SET preferences = '["not", "an", "object"]' WHERE id = $1`, [
      users.bob.profile,
    ]);
    const h = await auth(users.bob);
    const got = await app.inject({ method: 'GET', url: '/api/me', headers: h });
    expect(got.statusCode).toBe(200);
    expect(Me.parse((got.json() as { data: unknown }).data).preferences.theme).toBe('system');

    await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { ...h, 'content-type': 'application/json' },
      payload: { preferences: { theme: 'dark' } },
    });
    const row = await pool.query<{ preferences: unknown }>(
      'SELECT preferences FROM profiles WHERE id = $1',
      [users.bob.profile],
    );
    expect(row.rows[0]?.preferences).toEqual({ theme: 'dark', version: 1 });
  });

  it('a signed-out session (deleted) can no longer read or write the profile', async () => {
    const h = await auth(users.alice);
    await pool.query('DELETE FROM session WHERE id = $1', [users.alice.sid]);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: h })).statusCode).toBe(401);
    const w = await app.inject({
      method: 'PATCH',
      url: '/api/me',
      headers: { ...h, 'content-type': 'application/json' },
      payload: { displayName: 'Ghost' },
    });
    expect(w.statusCode).toBe(401);
    const row = await pool.query<{ display_name: string }>(
      'SELECT display_name FROM profiles WHERE id = $1',
      [users.alice.profile],
    );
    expect(row.rows[0]?.display_name).toBe('Alice the Brave');
  });
});
