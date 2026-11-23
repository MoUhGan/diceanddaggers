/** Character library (owner request 2026-11-23): make a character before joining any table. */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  CampaignDetail,
  CampaignListResponse,
  CharacterResponse,
  MyCharactersResponse,
  MyLibraryResponse,
} from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type World } from '../test-support/world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;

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

describe('character library', () => {
  it('one private library per player; hidden from campaign lists; its characters say so', async () => {
    const lib = async () =>
      MyLibraryResponse.parse((await w.as(app, 'erin', 'POST', '/api/me/library')).json()).data
        .campaignId;
    const id = await lib();
    expect(await lib()).toBe(id);

    // A character made there goes into the builder like any other.
    const made = await w.as(app, 'erin', 'POST', `/api/campaigns/${id}/actors`, {
      body: { name: 'Pip' },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(made.statusCode).toBe(201);
    expect(CharacterResponse.parse(made.json()).data.view).toBe('full');

    const mine = MyCharactersResponse.parse(
      (await w.as(app, 'erin', 'GET', '/api/me/characters')).json(),
    ).data;
    expect(mine.find((c) => c.name === 'Pip')?.campaign.isLibrary).toBe(true);

    // Not listed as a campaign; its own page knows it is a library.
    const list = CampaignListResponse.parse(
      (await w.as(app, 'erin', 'GET', '/api/campaigns')).json(),
    ).data;
    expect(list.some((c) => c.id === id)).toBe(false);
    const detail = CampaignDetail.parse(
      (await w.as(app, 'erin', 'GET', `/api/campaigns/${id}`)).json().data,
    );
    expect(detail.isLibrary).toBe(true);

    // Nobody else can open it.
    expect((await w.as(app, 'bob', 'GET', `/api/campaigns/${id}`)).statusCode).toBe(404);
  });
});
