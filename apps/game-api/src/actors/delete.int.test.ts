/**
 * Deleting a character (owner request 2026-11-18): the owner or the DM, never another
 * player or an outsider; If-Match guarded; the player's chosen character is cleared.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;

const make = async (who: IdentityName, name: string) => {
  const r = await w.as(app, who, 'POST', `/api/campaigns/${A()}/actors`, {
    body: { name },
    headers: { 'idempotency-key': randomUUID() },
  });
  const d = CharacterResponse.parse(r.json()).data;
  if (d.view !== 'full') throw new Error('expected full');
  return d.sheet;
};
const del = (who: IdentityName, id: string, version: number) =>
  w.as(app, who, 'DELETE', `/api/campaigns/${A()}/actors/${id}`, {
    headers: { 'if-match': `"${version}"` },
  });
const exists = async (id: string) =>
  (await pool.query('SELECT 1 FROM actors WHERE id = $1', [id])).rowCount === 1;

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('deleting characters', () => {
  it('owner or DM only; If-Match; clears the chosen character', async () => {
    const mine = await make('bob', 'Doomed Draft');
    // Another player, a spectator and an outsider cannot.
    expect((await del('carmen', mine.id, mine.version)).statusCode).toBe(403);
    expect((await del('drew', mine.id, mine.version)).statusCode).toBe(403);
    expect((await del('erin', mine.id, mine.version)).statusCode).toBe(404);
    // Without / with a stale version.
    expect(
      (await w.as(app, 'bob', 'DELETE', `/api/campaigns/${A()}/actors/${mine.id}`)).statusCode,
    ).toBe(428);
    expect((await del('bob', mine.id, mine.version + 1)).statusCode).toBe(412);
    // Chosen to play, then deleted by its owner: the choice is cleared.
    await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${mine.id}/select`);
    expect((await del('bob', mine.id, mine.version)).statusCode).toBe(204);
    expect(await exists(mine.id)).toBe(false);
    const sel = await pool.query<{ s: string | null }>(
      `SELECT m.selected_actor_id AS s FROM campaign_members m JOIN profiles p ON p.id = m.profile_id
        WHERE m.campaign_id = $1 AND m.profile_id = $2`,
      [A(), w.people.bob.profileId],
    );
    expect(sel.rows[0]?.s).toBeNull();
    // The DM can delete a player's character.
    const other = await make('bob', 'Second');
    expect((await del('alice', other.id, other.version)).statusCode).toBe(204);
    expect(await exists(other.id)).toBe(false);
    expect((await del('alice', other.id, other.version)).statusCode).toBe(404);
  });
});
