/** `GET /api/me/characters`: only MY characters, across my campaigns. */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { MyCharactersResponse } from '@vtt/shared';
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

const make = (who: IdentityName, name: string) =>
  w.as(app, who, 'POST', `/api/campaigns/${w.campaigns.A.id}/actors`, {
    body: { name },
    headers: { 'idempotency-key': randomUUID() },
  });
const mine = async (who: IdentityName) =>
  MyCharactersResponse.parse((await w.as(app, who, 'GET', '/api/me/characters')).json()).data;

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

describe('my characters', () => {
  it('lists only my own characters with their campaign', async () => {
    await make('bob', 'Bob One');
    await make('carmen', 'Carmen One');
    const bob = await mine('bob');
    expect(bob.map((c) => c.name)).toEqual(['Bob One']);
    expect(bob[0]?.campaign).toMatchObject({ id: w.campaigns.A.id, myRole: 'player' });
    expect((await mine('carmen')).map((c) => c.name)).toEqual(['Carmen One']);
    expect(await mine('erin')).toEqual([]);
    // The DM does not see players' characters here (it is "my" characters).
    expect((await mine('alice')).map((c) => c.name)).not.toContain('Bob One');
  });
});
