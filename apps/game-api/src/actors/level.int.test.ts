/**
 * Milestone leveling against real PostgreSQL: the DM grants a level, the owner takes it one
 * level at a time with server-decided HP, and nobody else can.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterResponse, GrantMilestoneResponse } from '@vtt/shared';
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

const milestone = (who: IdentityName, level: number) =>
  w.as(app, who, 'POST', `/api/campaigns/${A()}/milestone`, { body: { level } });
const levelUp = (who: IdentityName, id: string, version: number, body: unknown) =>
  w.as(app, who, 'POST', `/api/campaigns/${A()}/actors/${id}/level-up`, {
    body,
    headers: { 'if-match': `"${version}"` },
  });
const sheetOf = (r: { json(): unknown }) => {
  const d = CharacterResponse.parse(r.json()).data;
  if (d.view !== 'full') throw new Error('expected full');
  return d.sheet;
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

describe('milestone leveling', () => {
  it('DM grants; the owner levels up one level at a time; HP is server-decided', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Brakka' },
      headers: { 'idempotency-key': randomUUID() },
    });
    const id = sheetOf(made).id;
    const built = sheetOf(
      await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${id}/build`, {
        body: { build: BUILD },
        headers: { 'if-match': '"0"' },
      }),
    );
    expect(built).toMatchObject({ level: 1, hpMax: 12, levelUpTo: null });

    // No level granted yet.
    expect((await levelUp('bob', id, built.version, { hp: 'average' })).statusCode).toBe(409);
    // Only the DM grants.
    for (const who of ['bob', 'carmen', 'drew'] as const) {
      expect((await milestone(who, 3)).statusCode, who).toBe(403);
    }
    const g = await milestone('alice', 3);
    expect(g.statusCode).toBe(200);
    expect(GrantMilestoneResponse.parse(g.json()).data).toEqual({
      level: 3,
      characters: ['Brakka'],
    });

    const fresh = sheetOf(await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/actors/${id}`));
    expect(fresh.levelUpTo).toBe(3);
    // Others cannot take the level; a stale version is refused.
    expect((await levelUp('erin', id, fresh.version, { hp: 'average' })).statusCode).toBe(404);
    expect((await levelUp('bob', id, fresh.version - 1, { hp: 'average' })).statusCode).toBe(412);

    // Fighter d10: average 6 + Con +2 = 8.
    const l2 = sheetOf(await levelUp('bob', id, fresh.version, { hp: 'average' }));
    expect(l2).toMatchObject({ level: 2, hpMax: 20, hpCurrent: 20, levelUpTo: 3 });
    // A roll: 1d10 + 2 → 3..12, decided by the server.
    // Level 3: the wizard requires a subclass.
    expect((await levelUp('bob', id, l2.version, { hp: 'roll' })).statusCode).toBe(422);
    const l3 = sheetOf(
      await levelUp('bob', id, l2.version, { hp: 'roll', choices: { subclass: 'champion' } }),
    );
    expect(l3.levels.at(-1)?.subclass).toBe('champion');
    expect(l3.level).toBe(3);
    expect(l3.hpMax - l2.hpMax).toBeGreaterThanOrEqual(3);
    expect(l3.hpMax - l2.hpMax).toBeLessThanOrEqual(12);
    expect(l3.levelUpTo).toBeNull();
    // Reached the granted level: no more.
    expect((await levelUp('bob', id, l3.version, { hp: 'average' })).statusCode).toBe(409);
    const history = (
      await pool.query<{ levels: unknown[] }>(
        `SELECT sheet_data->'levels' AS levels FROM actors WHERE id = $1`,
        [id],
      )
    ).rows[0]?.levels;
    expect(history).toHaveLength(2);
    // The level 1 builder is locked once levelled.
    const rebuild = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${id}/build`, {
      body: { build: BUILD },
      headers: { 'if-match': `"${l3.version}"` },
    });
    expect(rebuild.statusCode).toBe(409);
  });
});
