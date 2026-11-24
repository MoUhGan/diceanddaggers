/** Characters belong to their player (owner request 2026-11-24): a campaign never takes one away. */
import { runMigrations } from '@vtt/db/migrate';
import { MyCharactersResponse } from '@vtt/shared';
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

/** Erin's character in Bob's campaign B, with a backpack item and some coins. */
async function erinsCharacter(): Promise<string> {
  const B = w.campaigns.B.id;
  const id = (
    await pool.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, level, hp_max, hp_current,
                           sheet_data, creation_status)
       VALUES ($1, $2, 'pc', 'Wren', 3, 24, 17, '{"build":{"classId":"rogue"}}', 'approved')
       RETURNING id`,
      [B, w.people.erin.profileId],
    )
  ).rows[0]?.id;
  if (!id) throw new Error('test character not made');
  await pool.query(
    `INSERT INTO actor_items (campaign_id, actor_id, name, kind, quantity) VALUES ($1, $2, 'Rope', 'gear', 1)`,
    [B, id],
  );
  await pool.query(`INSERT INTO actor_purses (actor_id, campaign_id, gp) VALUES ($1, $2, 12)`, [
    id,
    B,
  ]);
  return id;
}

const mine = async () =>
  MyCharactersResponse.parse((await w.as(app, 'erin', 'GET', '/api/me/characters')).json()).data;

describe('characters outlive their campaign', () => {
  it('deleting a campaign saves each player character to its owner; restoring takes the copy back', async () => {
    const original = await erinsCharacter();
    const B = w.campaigns.B.id;
    expect((await w.as(app, 'bob', 'DELETE', `/api/campaigns/${B}`)).statusCode).toBe(204);

    const kept = (await mine()).filter((c) => c.name === 'Wren');
    expect(kept).toHaveLength(1);
    expect(kept[0]?.campaign.isLibrary).toBe(true);
    expect(kept[0]?.level).toBe(3);
    expect(kept[0]?.status).toBe('ready');
    const copy = (
      await pool.query<{ hp_current: number; build: unknown; gp: string; items: string }>(
        `SELECT a.hp_current, a.sheet_data->'build' AS build, p.gp,
                (SELECT count(*) FROM actor_items i WHERE i.actor_id = a.id) AS items
           FROM actors a JOIN actor_purses p ON p.actor_id = a.id WHERE a.id = $1`,
        [kept[0]?.id],
      )
    ).rows[0];
    expect(copy).toMatchObject({ hp_current: 17, build: { classId: 'rogue' } });
    expect(Number(copy?.gp)).toBe(12);
    expect(Number(copy?.items)).toBe(1);

    // Restored: the campaign's own character is back, and the untouched copy goes away.
    expect((await w.as(app, 'bob', 'POST', `/api/campaigns/${B}/restore`)).statusCode).toBe(200);
    const back = (await mine()).filter((c) => c.name === 'Wren');
    expect(back.map((c) => c.id)).toEqual([original]);
  });

  it('leaving a campaign saves the player character too', async () => {
    await erinsCharacter();
    const B = w.campaigns.B.id;
    const leave = await w.as(
      app,
      'erin',
      'DELETE',
      `/api/campaigns/${B}/members/${w.people.erin.profileId}`,
    );
    expect(leave.statusCode).toBe(204);
    const kept = (await mine()).filter((c) => c.name === 'Wren');
    expect(kept).toHaveLength(1);
    expect(kept[0]?.campaign.isLibrary).toBe(true);
  });
});
