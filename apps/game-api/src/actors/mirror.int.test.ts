/**
 * The Magic Mirror (owner request 2026-12-16), with a FAKE turn and speaker — tests never call
 * an AI or ElevenLabs: only the character's owner and the DM side may use it, other players
 * and outsiders get 404, and a clear 503 when it is not set up.
 */
import { runMigrations } from '@vtt/db/migrate';
import { MIRROR_OPENING, MirrorTurnResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import type { mirrorTurn } from './magic-mirror.js';

const base = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let bare: FastifyInstance;
let w: World;
let asked = 0;

const fake: typeof mirrorTurn = async () => {
  asked += 1;
  return {
    kind: 'ok',
    turn: { say: 'How do you face trouble?', choices: [], done: false, hero: null },
  };
};
const lines = [
  { who: 'mirror', text: MIRROR_OPENING },
  { who: 'player', text: 'Wren' },
];

beforeAll(async () => {
  await runMigrations({ databaseUrl: base.databaseUrl });
  pool = createDbPool(base.databaseUrl);
  app = await buildFullApp(
    { ...base, ai: { apiKey: 'test', model: 'fake' }, mirrorVoice: null },
    pool,
    key,
    { mirrorTurn: fake },
  );
  bare = await buildFullApp({ ...base, ai: null, mirrorVoice: null }, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await bare?.close();
  await pool.end();
});

describe('the Magic Mirror', () => {
  it("answers the character's owner and the DM; others get 404; 503 when not set up", async () => {
    const actorId = (
      await pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status)
         VALUES ($1, $2, 'pc', 'Wren', 'draft') RETURNING id`,
        [w.campaigns.A.id, w.people.bob.profileId],
      )
    ).rows[0]?.id;
    const ask = (who: IdentityName, body: unknown = { lines }, on = app, path = '') =>
      w.as(on, who, 'POST', `/api/campaigns/${w.campaigns.A.id}/actors/${actorId}/mirror${path}`, {
        body,
      });

    for (const who of ['carmen', 'drew', 'erin'] as const) {
      expect((await ask(who)).statusCode, who).toBe(404);
    }
    expect(asked).toBe(0);

    const mine = await ask('bob');
    expect(mine.statusCode).toBe(200);
    expect(MirrorTurnResponse.parse(mine.json()).data.say).toContain('?');
    expect((await ask('alice')).statusCode).toBe(200);
    expect(asked).toBe(2);

    expect((await ask('bob', { lines: [] })).statusCode).toBe(422);
    expect((await ask('bob', { lines, extra: 1 })).statusCode).toBe(422);
    expect((await ask('bob', { lines }, bare)).statusCode).toBe(503);
    // No Mirror voice set up: a clear 503, not an error page.
    expect((await ask('bob', { text: 'Hello' }, app, '/voice')).statusCode).toBe(503);
  });
});
