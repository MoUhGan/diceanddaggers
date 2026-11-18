/** Counters and rests (owner request 2026-11-18): owner or DM only; long rest restores. */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterResponse, ResourceResponse } from '@vtt/shared';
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
const res = (who: IdentityName, id: string, body: unknown) =>
  w.as(app, who, 'POST', `/api/campaigns/${A()}/actors/${id}/resources`, { body });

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

describe('resources and rests', () => {
  it('owner tracks a counter; others cannot; a long rest restores', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Brakka', hpMax: 20, hpCurrent: 5, level: 3 },
      headers: { 'idempotency-key': randomUUID() },
    });
    const d = CharacterResponse.parse(made.json()).data;
    const id = d.view === 'full' ? d.sheet.id : '';
    const rage = { op: 'trackers', trackers: [{ name: 'Rage', max: 2, used: 0, reset: 'long' }] };
    expect((await res('carmen', id, rage)).statusCode).toBe(403);
    expect((await res('bob', id, rage)).statusCode).toBe(200);
    const used = ResourceResponse.parse(
      (await res('bob', id, { op: 'tracker', name: 'Rage', delta: 1 })).json(),
    ).data.sheet;
    expect(used.resources.trackers[0]?.used).toBe(1);
    const rested = ResourceResponse.parse((await res('bob', id, { op: 'longRest' })).json()).data
      .sheet;
    expect(rested.hpCurrent).toBe(20);
    expect(rested.resources.trackers[0]?.used).toBe(0);
  });
});
