/**
 * T0.27 — the backend reads and writes a (synthetic, non-production) record in the local
 * test database through the shared Drizzle schema. Uses only vtt_test.
 */
import { randomUUID } from 'node:crypto';
import { createDb, type Db } from '@vtt/db';
import { runMigrations } from '@vtt/db/migrate';
import { profiles, rulesets, user } from '@vtt/db/schema';
import { eq } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from './database.js';

const env = loadEnv(process.env);
let pool: pg.Pool;
let db: Db;

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl }); // idempotent; no-op when current
  pool = createDbPool(env.databaseUrl);
  db = createDb(pool);
});
afterAll(async () => {
  await pool.end();
});

describe('backend database access (T0.27)', () => {
  it('writes and reads back an account + profile in one transaction', async () => {
    const authId = `test_${randomUUID()}`;
    try {
      await db.transaction(async (tx) => {
        await tx.insert(user).values({
          id: authId,
          name: 'Synthetic Player',
          email: `${authId}@example.test`,
          emailVerified: false,
        });
        await tx.insert(profiles).values({ authUserId: authId, displayName: 'Synthetic Player' });
      });

      const rows = await db
        .select({
          displayName: profiles.displayName,
          email: user.email,
          prefs: profiles.preferences,
        })
        .from(profiles)
        .innerJoin(user, eq(user.id, profiles.authUserId))
        .where(eq(profiles.authUserId, authId));
      expect(rows).toEqual([
        { displayName: 'Synthetic Player', email: `${authId}@example.test`, prefs: {} },
      ]);
    } finally {
      await db.delete(profiles).where(eq(profiles.authUserId, authId));
      await db.delete(user).where(eq(user.id, authId));
    }
  });

  it('rolls back the whole transaction when one write fails', async () => {
    const authId = `test_${randomUUID()}`;
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(user).values({ id: authId, name: 'X', email: `${authId}@example.test` });
        await tx.insert(profiles).values({ authUserId: authId, displayName: '' }); // CHECK fails
      }),
    ).rejects.toThrow();
    expect(await db.select().from(user).where(eq(user.id, authId))).toEqual([]);
  });

  it('sees the seeded edition-neutral ruleset', async () => {
    const r = await db
      .select({ version: rulesets.version, edition: rulesets.editionTag })
      .from(rulesets)
      .where(eq(rulesets.slug, 'manual-core'));
    expect(r).toEqual([{ version: '1', edition: 'none' }]);
  });
});
