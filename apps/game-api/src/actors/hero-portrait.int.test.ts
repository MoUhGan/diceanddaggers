/**
 * Paint my hero (owner request 2026-12-18), with a FAKE painter — tests never call an AI:
 * only the character's owner and the DM side may paint, other players, the co-DM without
 * manage-all, spectators and outsiders get 404, a clear 503 when it is not set up, a daily cap
 * per person, and nothing is saved by painting.
 */
import { runMigrations } from '@vtt/db/migrate';
import { HeroPortraitReply } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import type { paintScene, PaintOptions } from '../scenes/scene-helper.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { HERO_PAINT_PERSON_DAILY } from './hero-portrait-routes.js';

const base = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let bare: FastifyInstance;
let w: World;
const asked: { prompt: string; opts: PaintOptions | undefined }[] = [];

const fake: typeof paintScene = async (_cfg, prompt, _fetch, opts) => {
  asked.push({ prompt, opts });
  return { kind: 'ok', pngBase64: 'AAAA' };
};

beforeAll(async () => {
  await runMigrations({ databaseUrl: base.databaseUrl });
  pool = createDbPool(base.databaseUrl);
  // Each app has its own daily caps, so this suite's cap test starts from zero.
  app = await buildFullApp({ ...base, ai: { apiKey: 'test', model: 'fake' } }, pool, key, {
    heroPainter: fake,
  });
  bare = await buildFullApp({ ...base, ai: null }, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
  asked.length = 0;
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await bare?.close();
  await pool.end();
});

const newHero = async (status = 'draft') =>
  (
    await pool.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status)
       VALUES ($1, $2, 'pc', 'Wren', $3) RETURNING id`,
      [w.campaigns.A.id, w.people.bob.profileId, status],
    )
  ).rows[0]?.id;

describe('Paint my hero', () => {
  it('paints for the owner and the DM only, saves nothing, and caps each person per day', async () => {
    const actorId = await newHero();
    const paint = (who: IdentityName, body: unknown = { description: 'A Human Barbarian.' }) =>
      w.as(
        app,
        who,
        'POST',
        `/api/campaigns/${w.campaigns.A.id}/actors/${actorId}/portrait/paint`,
        {
          body,
        },
      );

    for (const who of ['carmen', 'drew', 'erin'] as const) {
      expect((await paint(who)).statusCode, who).toBe(404);
    }
    expect(asked).toHaveLength(0);

    const mine = await paint('bob');
    expect(mine.statusCode).toBe(200);
    expect(mine.headers['cache-control']).toContain('no-store');
    expect(HeroPortraitReply.parse(mine.json()).data).toEqual({
      imageBase64: 'AAAA',
      mimeType: 'image/jpeg',
    });
    // The player's words go inside the fixed art direction; a square JPEG portrait.
    expect(asked[0]?.prompt).toContain('The character: A Human Barbarian.');
    expect(asked[0]?.prompt).toContain('No text');
    expect(asked[0]?.opts).toMatchObject({ size: '1024x1024', format: 'jpeg' });
    expect((await paint('alice')).statusCode).toBe(200);

    // Painting saves nothing: the portrait stays empty until the player uploads one.
    const row = await pool.query<{ portrait_asset_id: string | null }>(
      `SELECT portrait_asset_id FROM actors WHERE id = $1`,
      [actorId],
    );
    expect(row.rows[0]?.portrait_asset_id).toBeNull();

    expect((await paint('bob', { description: '' })).statusCode).toBe(422);
    expect((await paint('bob', { description: 'x'.repeat(1001) })).statusCode).toBe(422);
    expect((await paint('bob', { description: 'ok', extra: 1 })).statusCode).toBe(422);

    // Bob has used 1 of his paintings; the cap stops him, not the DM.
    for (let i = 1; i < HERO_PAINT_PERSON_DAILY; i++) {
      expect((await paint('bob')).statusCode).toBe(200);
    }
    expect((await paint('bob')).statusCode).toBe(429);
    expect((await paint('alice')).statusCode).toBe(200);
  });

  it('refuses a retired character, and says clearly when painting is not set up', async () => {
    const retired = await newHero('retired');
    const live = await newHero();
    const at = (id: string | undefined, on = app) =>
      w.as(on, 'bob', 'POST', `/api/campaigns/${w.campaigns.A.id}/actors/${id}/portrait/paint`, {
        body: { description: 'A Human Barbarian.' },
      });
    expect((await at(retired)).statusCode).toBe(409);
    expect((await at(live, bare)).statusCode).toBe(503);
    // Another campaign's character, even one's own campaign id: 404.
    expect(
      (
        await w.as(
          app,
          'bob',
          'POST',
          `/api/campaigns/${w.campaigns.B.id}/actors/${live}/portrait/paint`,
          { body: { description: 'A Human Barbarian.' } },
        )
      ).statusCode,
    ).toBe(404);
    expect(asked).toHaveLength(0);
  });
});
