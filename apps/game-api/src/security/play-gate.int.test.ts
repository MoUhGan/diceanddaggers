/**
 * T2.14 — the HTTP play gate against real PostgreSQL. Game content (snapshot, scenes as
 * players see them, asset lists and image links) needs an eligible character for PLAYERS;
 * the DM, co-DMs and spectators pass in their own role; getting ready (lobby, characters,
 * editor, members, campaign) is never gated. Every request re-checks — a status change or a
 * revoked waiver takes effect at once.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { newTestKey } from './test-tokens.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;
const pid = (who: IdentityName) => w.people[who].profileId;
let scene = '';

const get = (who: IdentityName, path: string) =>
  w.as(app, who, 'GET', `/api/campaigns/${A()}${path}`);
const GATED = () => [
  '/snapshot',
  '/scenes',
  `/scenes/${scene}`,
  '/assets',
  `/assets/${randomUUID()}/access`,
];
const OPEN = ['', '/members', '/character-readiness', '/actors?kind=pc'];

async function gated(who: IdentityName): Promise<number[]> {
  return Promise.all(GATED().map(async (p) => (await get(who, p)).statusCode));
}
const setCharacters = (settings: Record<string, boolean>) =>
  pool.query(
    `UPDATE campaigns SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{characters}',
       COALESCE(settings->'characters', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
    [A(), JSON.stringify(settings)],
  );
async function bobPlays(status: string): Promise<string> {
  const id =
    (
      await pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Wren', $3) RETURNING id`,
        [A(), pid('bob'), status],
      )
    ).rows[0]?.id ?? '';
  await pool.query(
    `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
    [A(), pid('bob'), id],
  );
  return id;
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key); // the gate ON, as in a real campaign
  const r = await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  scene = (r.json() as { data: { id: string } }).data.id;
  await pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    scene,
  ]);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('HTTP play gate (T2.14)', () => {
  it('a player without an eligible character gets 403 CHARACTER_REQUIRED on game content, everything else stays open', async () => {
    for (const p of GATED()) {
      const r = await get('bob', p);
      expect(r.statusCode, p).toBe(403);
      expect((r.json() as { error: { code: string } }).error.code, p).toBe('CHARACTER_REQUIRED');
    }
    for (const p of OPEN) expect((await get('bob', p)).statusCode, p).toBe(200);
    // Getting ready is never gated: creating a character works.
    const created = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'New' },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(created.statusCode).toBe(201);
  });

  it('the DM, a co-DM and a spectator need no character', async () => {
    for (const who of ['alice', 'carmen', 'drew'] as const) {
      expect((await get(who, '/snapshot')).statusCode, who).toBe(200);
      expect((await get(who, '/scenes')).statusCode, who).toBe(200);
    }
  });

  it('every request re-checks: ready → in; back to draft → out; approval turned on → out until approved', async () => {
    const wren = await bobPlays('ready');
    expect(await gated('bob')).toEqual([200, 200, 200, 200, 404]); // unknown asset id is 404 once in
    await pool.query(`UPDATE actors SET creation_status = 'draft' WHERE id = $1`, [wren]);
    expect((await get('bob', '/snapshot')).statusCode).toBe(403);
    await pool.query(`UPDATE actors SET creation_status = 'ready' WHERE id = $1`, [wren]);
    await setCharacters({ approvalRequired: true });
    expect((await get('bob', '/snapshot')).statusCode).toBe(403);
    await pool.query(`UPDATE actors SET creation_status = 'approved' WHERE id = $1`, [wren]);
    expect((await get('bob', '/snapshot')).statusCode).toBe(200);
  });

  it('a DM waiver lets an unfinished character in; revoking it shuts the door at once', async () => {
    await bobPlays('draft');
    const waiver =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO character_waivers (campaign_id, profile_id, reason, issued_by_profile_id, expires_at)
           VALUES ($1, $2, 'first session', $3, now() + interval '1 day') RETURNING id`,
          [A(), pid('bob'), pid('alice')],
        )
      ).rows[0]?.id ?? '';
    expect((await get('bob', '/snapshot')).statusCode).toBe(200);
    await pool.query(
      `UPDATE character_waivers SET revoked_at = now(), revoked_by_profile_id = $2 WHERE id = $1`,
      [waiver, pid('alice')],
    );
    expect((await get('bob', '/snapshot')).statusCode).toBe(403);
  });

  it('characters not required → players play; outsiders still get 404, never a hint', async () => {
    await setCharacters({ requiredBeforePlay: false });
    expect((await get('bob', '/snapshot')).statusCode).toBe(200);
    for (const p of GATED()) expect((await get('erin', p)).statusCode, p).toBe(404);
  });
});
