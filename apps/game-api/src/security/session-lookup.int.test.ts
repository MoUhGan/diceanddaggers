/**
 * T1.08 — game-access tokens are only honoured while the Better Auth session behind them
 * is active (real PostgreSQL, test database, synthetic rows).
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../http/api-error.js';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createGameAccessVerifier } from './game-access.js';
import { createSessionLookup } from './session-lookup.js';
import { gameAccessConfig, newTestKey, signTestToken } from './test-tokens.js';

const env = loadEnv(process.env);
let pool: pg.Pool;
const run = randomUUID().slice(0, 8);
const ids = {
  alice: `sl-alice-${run}`,
  bob: `sl-bob-${run}`,
  noProfile: `sl-np-${run}`,
};
let aliceProfile = '';

async function addUser(id: string, withProfile: boolean): Promise<string> {
  await pool.query(`INSERT INTO "user" (id, name, email) VALUES ($1, $1, $2)`, [
    id,
    `${id}@example.test`,
  ]);
  if (!withProfile) return '';
  const r = await pool.query<{ id: string }>(
    `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $1) RETURNING id`,
    [id],
  );
  return r.rows[0]?.id ?? '';
}

async function addSession(id: string, userId: string, expires: string): Promise<void> {
  await pool.query(
    `INSERT INTO session (id, user_id, token, expires_at, updated_at)
     VALUES ($1, $2, $3, now() + $4::interval, now())`,
    [id, userId, `tok-${id}`, expires],
  );
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  aliceProfile = await addUser(ids.alice, true);
  await addUser(ids.bob, true);
  await addUser(ids.noProfile, false);
  await addSession(`s-active-${run}`, ids.alice, '1 day');
  await addSession(`s-expired-${run}`, ids.alice, '-1 minute');
  await addSession(`s-bob-${run}`, ids.bob, '1 day');
  await addSession(`s-np-${run}`, ids.noProfile, '1 day');
});

afterAll(async () => {
  for (const id of Object.values(ids)) {
    await pool.query(`DELETE FROM profiles WHERE auth_user_id = $1`, [id]);
    await pool.query(`DELETE FROM "user" WHERE id = $1`, [id]); // cascades sessions
  }
  await pool.end();
});

describe('database session lookup (T1.08)', () => {
  it('resolves an active session of the same user to their profile', async () => {
    const lookup = createSessionLookup(pool);
    expect(await lookup(`s-active-${run}`, ids.alice)).toEqual({ profileId: aliceProfile });
  });

  it('refuses expired sessions, other users’ sessions and users without a profile', async () => {
    const lookup = createSessionLookup(pool);
    expect(await lookup(`s-expired-${run}`, ids.alice)).toBeNull();
    expect(await lookup(`s-bob-${run}`, ids.alice)).toBeNull(); // sid belongs to Bob
    expect(await lookup(`s-np-${run}`, ids.noProfile)).toBeNull();
    expect(await lookup('no-such-session', ids.alice)).toBeNull();
  });

  it('a still-valid token stops working the moment its session is deleted (logout)', async () => {
    const key = newTestKey();
    const verifier = createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool));
    const sid = `s-logout-${run}`;
    await addSession(sid, ids.alice, '1 day');
    const token = await signTestToken({ key, sub: ids.alice, sid });

    const before = await verifier.verifyToken(token);
    expect(before.profileId).toBe(aliceProfile);

    await pool.query(`DELETE FROM session WHERE id = $1`, [sid]);
    await expect(verifier.verifyToken(token)).rejects.toBeInstanceOf(ApiError);
  });
});
