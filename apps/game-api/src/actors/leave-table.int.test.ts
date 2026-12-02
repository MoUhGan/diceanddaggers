/**
 * Leaving the table (owner request 2026-12-02): a player puts their own character aside, the DM
 * may send a player's character away, another player or an outsider may not. The character
 * stays; only the member's choice is cleared.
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
const leave = (who: IdentityName, target: IdentityName) =>
  w.as(app, who, 'POST', `/api/campaigns/${A()}/members/${w.people[target].profileId}/leave-table`);
const chosen = async (who: IdentityName) =>
  (
    await pool.query<{ s: string | null }>(
      `SELECT selected_actor_id AS s FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), w.people[who].profileId],
    )
  ).rows[0]?.s ?? null;
const pick = (who: IdentityName, id: string) =>
  w.as(app, who, 'POST', `/api/campaigns/${A()}/actors/${id}/select`);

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

describe('leaving the table', () => {
  it('self or DM only; clears the choice and keeps the character', async () => {
    const hero = await make('bob', 'Wanderer');
    expect((await pick('bob', hero.id)).statusCode).toBe(200);
    expect(await chosen('bob')).toBe(hero.id);

    // Another player, a spectator and an outsider cannot send Bob's character away.
    expect((await leave('carmen', 'bob')).statusCode).toBe(403);
    expect((await leave('drew', 'bob')).statusCode).toBe(403);
    expect((await leave('erin', 'bob')).statusCode).toBe(404);
    expect(await chosen('bob')).toBe(hero.id);

    // Bob leaves himself: the choice is cleared, the character remains.
    const r = await leave('bob', 'bob');
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toEqual({ left: true });
    expect(await chosen('bob')).toBeNull();
    expect((await pool.query('SELECT 1 FROM actors WHERE id = $1', [hero.id])).rowCount).toBe(1);
    // Again: nothing to leave, still fine.
    expect((await leave('bob', 'bob')).json().data).toEqual({ left: false });

    // He picks it again; the DM sends it away.
    expect((await pick('bob', hero.id)).statusCode).toBe(200);
    expect((await leave('alice', 'bob')).statusCode).toBe(200);
    expect(await chosen('bob')).toBeNull();
  });
});
