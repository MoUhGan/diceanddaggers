/**
 * Campaign homebrew against real PostgreSQL: the DM writes it, members read it, players
 * build with it, and content in use cannot be removed.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterResponse, HomebrewResponse } from '@vtt/shared';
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
const A = () => w.campaigns.A.id;

const GUNSLINGER = {
  name: 'Gunslinger',
  primary: 'dex',
  hitDie: 10,
  saves: ['dex', 'cha'],
  skillCount: 2,
  skills: ['acrobatics', 'perception', 'intimidation', 'sleight-of-hand'],
  armor: { light: true, medium: false, heavy: false, shield: false },
  weapons: 'Simple weapons, firearms',
  tools: '',
  features: [{ name: 'Quick Draw', summary: 'Draw a firearm as part of rolling Initiative.' }],
  spellcasting: null,
  levelFeatures: [
    { level: 2, name: 'Trick Shot', text: 'Once per turn, add 1d6 to a ranged hit.' },
  ],
  subclasses: [{ name: 'Deadeye', summary: 'Precision shooter.', features: [] }],
  startingItems: ['Leather Armor', 'Dagger'],
  startingGold: 50,
};
const SPECIES = {
  name: 'Tidefolk',
  size: 'medium',
  speed: 30,
  darkvision: 60,
  traits: [{ name: 'Amphibious', summary: 'Breathe air and water.' }],
  skillChoice: [],
  hpPerLevel: 0,
};
const put = (who: 'alice' | 'bob', version: number, homebrew: unknown) =>
  w.as(app, who, 'PUT', `/api/campaigns/${A()}/homebrew`, {
    body: { homebrew },
    headers: { 'if-match': `"${version}"` },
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

describe('campaign homebrew', () => {
  it('DM writes, members read, players build with it, in-use content stays', async () => {
    expect((await put('bob', 0, { classes: [GUNSLINGER], species: [] })).statusCode).toBe(403);
    expect((await w.as(app, 'erin', 'GET', `/api/campaigns/${A()}/homebrew`)).statusCode).toBe(404);
    const saved = await put('alice', 0, { classes: [GUNSLINGER], species: [SPECIES] });
    expect(saved.statusCode).toBe(200);
    const doc = HomebrewResponse.parse(saved.json()).data;
    const classId = doc.homebrew.classes[0]?.id ?? '';
    const speciesId = doc.homebrew.species[0]?.id ?? '';
    expect(classId).toMatch(/^hb-/);

    const seen = await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/homebrew`);
    expect(HomebrewResponse.parse(seen.json()).data.homebrew.classes[0]?.name).toBe('Gunslinger');

    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Quickdraw' },
      headers: { 'idempotency-key': randomUUID() },
    });
    const id = (CharacterResponse.parse(made.json()).data as { sheet: { id: string } }).sheet.id;
    const built = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${id}/build`, {
      body: {
        build: {
          ruleset: 'srd-5.2.1',
          classId,
          classSkills: ['acrobatics', 'perception'],
          classEquipment: 'B',
          backgroundId: 'criminal',
          abilityBonus: { mode: 'two-one', plus2: 'dex', plus1: 'con' },
          backgroundEquipment: 'A',
          speciesId,
          abilityMethod: 'standard',
          baseScores: { str: 8, dex: 15, con: 14, int: 10, wis: 13, cha: 12 },
          languages: ['Elvish', 'Gnomish'],
        },
      },
      headers: { 'if-match': '"0"' },
    });
    expect(built.statusCode, built.body).toBe(200);
    const sheet = CharacterResponse.parse(built.json()).data;
    expect(sheet.view === 'full' && sheet.sheet.hpMax).toBe(10 + 2);

    // Removing the class Quickdraw uses is refused.
    expect(
      (await put('alice', doc.version, { classes: [], species: doc.homebrew.species })).statusCode,
    ).toBe(409);
    // Keeping it (by id) is fine.
    expect((await put('alice', doc.version, doc.homebrew)).statusCode).toBe(200);
  });
});
