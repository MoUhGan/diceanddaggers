/** T2.34 — `GET /api/campaigns/:id/actors` (token assignment picker) against real PostgreSQL. */
import { runMigrations } from '@vtt/db/migrate';
import { ActorListResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createCanaries } from '../test-support/secret-canary.js';
import { createWorld, type World } from '../test-support/world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;

const actor = (campaignId: string, name: string, owner: string | null, extra = '') =>
  pool.query(
    `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status, sheet_data, hp_current, hp_max)
     VALUES ($1, $2, $3, $4, $5, $6, 17, 42)`,
    [
      campaignId,
      owner,
      owner ? 'pc' : 'npc',
      name,
      owner ? (extra === 'retired' ? 'retired' : 'draft') : null,
      JSON.stringify({ secretNotes: extra }),
    ],
  );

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

describe('actor picker (T2.34)', () => {
  it('managers get id/name/kind/owner only — no sheet, HP or notes; other campaigns never appear', async () => {
    const canary = createCanaries();
    const A = w.campaigns.A.id;
    await actor(A, 'Sir Clumsy', w.people.bob.profileId, canary.text('sheet secret'));
    await actor(A, 'Innkeeper', null);
    await actor(A, 'Old Bob', w.people.bob.profileId, 'retired');
    await actor(w.campaigns.B.id, canary.text('campaign B actor'), w.people.erin.profileId);
    const r = await w.as(app, 'alice', 'GET', `/api/campaigns/${A}/actors`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    const list = ActorListResponse.parse(r.json()).data;
    expect(list.map((a) => [a.name, a.kind, a.ownerDisplayName])).toEqual([
      ['Innkeeper', 'npc', null],
      ['Sir Clumsy', 'pc', 'Bob'],
    ]);
    canary.assertAbsent(r.body, 'actor list');
    for (const a of (r.json() as { data: object[] }).data) {
      expect(Object.keys(a).sort()).toEqual([
        'id',
        'kind',
        'name',
        'ownerDisplayName',
        'ownerProfileId',
      ]);
    }
    expect(r.body).not.toMatch(/hp_|hpCurrent|sheet/i);
  });

  it('players, spectators and plain co-DMs get 403; non-members 404; a granted co-DM 200', async () => {
    const A = w.campaigns.A.id;
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      expect((await w.as(app, who, 'GET', `/api/campaigns/${A}/actors`)).statusCode, who).toBe(403);
    }
    expect((await w.as(app, 'erin', 'GET', `/api/campaigns/${A}/actors`)).statusCode).toBe(404);
    await w.grant('A', 'carmen', ['scene.manage']);
    expect((await w.as(app, 'carmen', 'GET', `/api/campaigns/${A}/actors`)).statusCode).toBe(200);
  });
});
