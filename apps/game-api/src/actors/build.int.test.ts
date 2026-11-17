/**
 * Character builder route (SRD 5.2.1, level 1) against real PostgreSQL: the server derives
 * every number itself, refuses illegal choices without writing, and only the owner/DM apply.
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
import { createWorld, type World } from '../test-support/world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;

const BUILD = {
  ruleset: 'srd-5.2.1',
  classId: 'fighter',
  classSkills: ['perception', 'acrobatics'],
  classEquipment: 'A',
  fightingStyle: 'defense',
  backgroundId: 'soldier',
  abilityBonus: { mode: 'two-one', plus2: 'str', plus1: 'con' },
  backgroundEquipment: 'A',
  speciesId: 'human',
  size: 'medium',
  speciesSkill: 'survival',
  speciesFeat: 'alert',
  abilityMethod: 'standard',
  baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  languages: ['Dwarvish', 'Orc'],
};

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

describe('character builder route', () => {
  it('applies a legal build with server-derived numbers; refuses illegal or foreign builds', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Brakka' },
      headers: { 'idempotency-key': randomUUID() },
    });
    const id = (made.json() as { data: { sheet: { id: string } } }).data.sheet.id;
    const apply = (who: 'bob' | 'drew' | 'alice', build: unknown, v: number) =>
      w.as(app, who, 'POST', `/api/campaigns/${A()}/actors/${id}/build`, {
        body: { build },
        headers: { 'if-match': `"${v}"` },
      });

    // Illegal: a skill the background already gives; and a client-claimed number is no field.
    const bad = await apply('bob', { ...BUILD, classSkills: ['athletics', 'perception'] }, 0);
    expect(bad.statusCode).toBe(422);
    expect(JSON.stringify(bad.json())).toContain('classSkills');
    expect((await apply('bob', { ...BUILD, hpMax: 99 }, 0)).statusCode).toBe(422);
    expect((await apply('drew', BUILD, 0)).statusCode).toBe(403);

    const ok = await apply('bob', BUILD, 0);
    expect(ok.statusCode).toBe(200);
    const sheet = CharacterResponse.parse(ok.json()).data;
    if (sheet.view !== 'full') throw new Error('expected full');
    expect(sheet.sheet).toMatchObject({
      level: 1,
      classLabel: 'Fighter',
      speciesLabel: 'Human',
      backgroundLabel: 'Soldier',
      abilityScores: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 },
      hpMax: 12,
      hpCurrent: 12,
      armorClass: 17,
      speed: { walk: 30 },
      size: 'medium',
      version: 1,
      build: { classId: 'fighter', speciesFeat: 'alert' },
    });
    // A stale version is refused; the completed sheet can be submitted as ready.
    expect((await apply('bob', BUILD, 0)).statusCode).toBe(412);
    const sub = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${id}/submit`, {
      headers: { 'if-match': '"1"' },
    });
    expect(sub.statusCode).toBe(200);

    // A spellcaster's picks (incl. Magic Initiate) pass the strict schema and are kept.
    const wiz = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Quill' },
      headers: { 'idempotency-key': randomUUID() },
    });
    const wid = (wiz.json() as { data: { sheet: { id: string } } }).data.sheet.id;
    const wizard = {
      ...BUILD,
      classId: 'wizard',
      classSkills: ['investigation', 'medicine'],
      fightingStyle: undefined,
      backgroundId: 'sage',
      abilityBonus: { mode: 'two-one', plus2: 'int', plus1: 'con' },
      baseScores: { str: 8, dex: 12, con: 13, int: 15, wis: 14, cha: 10 },
      speciesFeat: 'alert',
      cantrips: ['fire-bolt', 'light', 'mage-hand'],
      spellbook: ['magic-missile', 'shield', 'sleep', 'detect-magic', 'feather-fall', 'mage-armor'],
      spells: ['magic-missile', 'shield', 'sleep', 'mage-armor'],
      magicInitiate: {
        list: 'wizard',
        cantrips: ['ray-of-frost', 'prestidigitation'],
        spell: 'thunderwave',
        ability: 'int',
      },
    };
    const saved = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${wid}/build`, {
      body: { build: wizard },
      headers: { 'if-match': '"0"' },
    });
    expect(saved.statusCode).toBe(200);
    const ws = CharacterResponse.parse(saved.json()).data;
    expect(ws.view === 'full' && ws.sheet.build?.spells).toEqual(wizard.spells);
    // Missing spells are refused for a caster.
    const nospells = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${wid}/build`, {
      body: { build: { ...wizard, spells: [] } },
      headers: { 'if-match': '"1"' },
    });
    expect(nospells.statusCode).toBe(422);
  });
});
