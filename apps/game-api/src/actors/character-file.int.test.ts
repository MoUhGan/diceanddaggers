/** Characters as files (owner request 2026-11-24): export mine, import into my library. */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterFile, CharacterResponse, MyCharactersResponse } from '@vtt/shared';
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

describe('character files', () => {
  it('only the owner or the DM exports; an import is a checked draft in my library', async () => {
    const A = w.campaigns.A.id;
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A}/actors`, {
      body: { name: 'Wren', hpMax: 12, abilityScores: { str: 14 } },
      headers: { 'idempotency-key': randomUUID() },
    });
    const d = CharacterResponse.parse(made.json()).data;
    const id = d.view === 'full' ? d.sheet.id : '';
    const url = `/api/campaigns/${A}/actors/${id}/export`;

    // Another player cannot; the owner and the DM can.
    expect((await w.as(app, 'carmen', 'GET', url)).statusCode).toBe(404);
    expect((await w.as(app, 'alice', 'GET', url)).statusCode).toBe(200);
    const res = await w.as(app, 'bob', 'GET', url);
    const file = CharacterFile.parse(res.json().data);
    expect(file.character.fields).toMatchObject({ name: 'Wren', hpMax: 12 });

    // Erin imports it: a draft in Erin's own library.
    const imp = await w.as(app, 'erin', 'POST', '/api/me/library/import', { body: file });
    expect(imp.statusCode).toBe(201);
    const got = CharacterResponse.parse(imp.json()).data;
    expect(got.view === 'full' && got.sheet).toMatchObject({ name: 'Wren', status: 'draft' });
    const mine = MyCharactersResponse.parse(
      (await w.as(app, 'erin', 'GET', '/api/me/characters')).json(),
    ).data;
    expect(mine.find((c) => c.name === 'Wren')?.campaign.isLibrary).toBe(true);

    // Not a character file, or a builder character edited by hand: refused.
    const bad = await w.as(app, 'erin', 'POST', '/api/me/library/import', {
      body: { hello: 'world' },
    });
    expect(bad.statusCode).toBe(422);
    const cheat = structuredClone(file);
    cheat.character.build = {
      ruleset: 'srd-5.2.1',
      classId: 'fighter',
      abilityMethod: 'standard',
      baseScores: { str: 20, dex: 20, con: 20, int: 20, wis: 20, cha: 20 },
    } as never;
    const refused = await w.as(app, 'erin', 'POST', '/api/me/library/import', { body: cheat });
    expect([400, 422]).toContain(refused.statusCode);
  });
});
