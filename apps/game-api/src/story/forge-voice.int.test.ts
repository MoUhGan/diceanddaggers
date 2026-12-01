/**
 * The Keeper's voice (owner request 2026-12-01), with a FAKE speaker — tests never call
 * ElevenLabs: DM only, the line is spoken with per-character timings, and a clear 503 when no
 * voice is set up.
 */
import { runMigrations } from '@vtt/db/migrate';
import { ForgeVoiceResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import type { speakKeeper } from './forge-voice.js';

const base = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let mute: FastifyInstance;
let w: World;
const spoken: string[] = [];

const fake: typeof speakKeeper = async (_cfg, text) => {
  spoken.push(text);
  return {
    kind: 'ok',
    voice: { audio: 'AAAA', starts: [...text].map((_, i) => i * 0.05), duration: 1 },
  };
};
const speak = (who: IdentityName, body: unknown, on = app) =>
  w.as(on, who, 'POST', `/api/campaigns/${w.campaigns.A.id}/story/forge/voice`, { body });

beforeAll(async () => {
  await runMigrations({ databaseUrl: base.databaseUrl });
  pool = createDbPool(base.databaseUrl);
  app = await buildFullApp(
    { ...base, voice: { apiKey: 'test', voiceId: 'fake', model: 'fake' } },
    pool,
    key,
    { forgeSpeaker: fake },
  );
  mute = await buildFullApp({ ...base, voice: null }, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await mute?.close();
  await pool.end();
});

describe("the Keeper's voice", () => {
  it('speaks for the DM only, with timings; 503 when no voice is set up', async () => {
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      expect((await speak(who, { text: 'Hello' })).statusCode, who).toBe(403);
    }
    expect((await speak('erin', { text: 'Hello' })).statusCode).toBe(404);
    expect(spoken).toEqual([]);

    const r = await speak('alice', { text: 'Ah, Traveler.' });
    expect(r.statusCode).toBe(200);
    const v = ForgeVoiceResponse.parse(r.json()).data;
    expect(v.starts).toHaveLength('Ah, Traveler.'.length);
    expect(spoken).toEqual(['Ah, Traveler.']);

    expect((await speak('alice', { text: '' })).statusCode).toBe(422);
    expect((await speak('alice', { text: 'Hello', extra: 1 })).statusCode).toBe(422);
    expect((await speak('alice', { text: 'Hello' }, mute)).statusCode).toBe(503);
  });
});
