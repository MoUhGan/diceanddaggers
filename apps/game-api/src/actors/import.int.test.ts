/**
 * Bringing an existing character into another campaign (owner request 2026-11-18): only
 * my own characters; the copy is a fresh draft; the original is untouched.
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

const sheet = (r: { json(): unknown }) => {
  const d = CharacterResponse.parse(r.json()).data;
  if (d.view !== 'full') throw new Error('expected full');
  return d.sheet;
};
const make = async (who: IdentityName, campaign: 'A' | 'B', name: string) =>
  sheet(
    await w.as(app, who, 'POST', `/api/campaigns/${w.campaigns[campaign].id}/actors`, {
      body: { name, classLabel: 'Ranger', level: 4 },
      headers: { 'idempotency-key': randomUUID() },
    }),
  );
const bring = (who: IdentityName, into: 'A' | 'B', sourceActorId: string) =>
  w.as(app, who, 'POST', `/api/campaigns/${w.campaigns[into].id}/actors/import`, {
    body: { sourceActorId },
  });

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

describe('bring an existing character', () => {
  it('copies my own character into another campaign as a fresh draft', async () => {
    const original = await make('bob', 'B', 'Wren');
    const r = await bring('bob', 'A', original.id);
    expect(r.statusCode, r.body).toBe(201);
    const copy = sheet(r);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({
      name: 'Wren',
      classLabel: 'Ranger',
      level: 4,
      status: 'draft',
      isSelected: false,
      campaignId: w.campaigns.A.id,
    });
    // The original is untouched and still in its campaign.
    const again = sheet(
      await w.as(app, 'bob', 'GET', `/api/campaigns/${w.campaigns.B.id}/actors/${original.id}`),
    );
    expect(again.version).toBe(original.version);
    // Not someone else's character; not into a campaign I'm not in; not as a spectator.
    const alices = await make('alice', 'B', 'Not Bob');
    expect((await bring('bob', 'A', alices.id)).statusCode).toBe(404);
    expect((await bring('erin', 'A', original.id)).statusCode).toBe(404);
    // A spectator can't add characters at all (checked before the source).
    expect((await bring('drew', 'A', original.id)).statusCode).toBe(403);
    // Same campaign: refused (it is already here).
    expect((await bring('bob', 'B', original.id)).statusCode).toBe(404);
  });
});
