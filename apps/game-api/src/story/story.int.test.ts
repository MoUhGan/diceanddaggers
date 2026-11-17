/**
 * Campaign story (DM-only) against real PostgreSQL: save/load with versions, ids filled in,
 * the downloadable template uploads as-is, and nobody but the DM side can read it.
 */
import { runMigrations } from '@vtt/db/migrate';
import { STORY_TEMPLATE, StoryResponse, parseStoryFile } from '@vtt/shared';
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

const get = (who: IdentityName) => w.as(app, who, 'GET', `/api/campaigns/${A()}/story`);
const put = async (who: IdentityName, story: unknown, version: number | null) =>
  app.inject({
    method: 'PUT',
    url: `/api/campaigns/${A()}/story`,
    headers: {
      authorization: `Bearer ${await w.people[who].token()}`,
      'content-type': 'application/json',
      ...(version === null ? {} : { 'if-match': `"${version}"` }),
    },
    payload: JSON.stringify({ story }),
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

describe('campaign story', () => {
  it('the DM saves and loads it; versions guard edits; only the DM side can read it', async () => {
    // Nothing yet.
    expect(StoryResponse.parse((await get('alice')).json()).data).toEqual({
      story: null,
      version: 0,
    });

    // The downloadable template uploads as it is (instructions ignored, ids filled in).
    const file = parseStoryFile(JSON.stringify(STORY_TEMPLATE));
    if (!file.ok) throw new Error(file.message);
    expect((await put('alice', file.story, null)).statusCode).toBe(428);
    const saved = await put('alice', file.story, 0);
    expect(saved.statusCode).toBe(200);
    const s1 = StoryResponse.parse(saved.json()).data;
    expect(s1.version).toBe(1);
    expect(s1.story?.title).toBe('The Brass Tide');
    const ch = s1.story?.chapters[0];
    expect(ch?.id).toMatch(/^[0-9a-f]{8}$/);
    expect(ch?.locations[0]?.encounters[0]?.id).toBeTruthy();
    expect(s1.story?.currentChapterId).toBe(ch?.id);

    // Edit on the right version; a second edit on the old version is refused.
    const edited = { ...s1.story, tone: 'Grim and stormy' };
    expect((await put('alice', edited, 1)).statusCode).toBe(200);
    expect((await put('alice', { ...s1.story, tone: 'Lost edit' }, 1)).statusCode).toBe(412);
    expect((await put('alice', file.story, 0)).statusCode).toBe(412); // already exists
    expect(StoryResponse.parse((await get('alice')).json()).data).toMatchObject({
      version: 2,
      story: { tone: 'Grim and stormy' },
    });

    // Invalid stories are refused with details.
    expect((await put('alice', { title: '', chapters: [] }, 2)).statusCode).toBe(422);

    // Players, spectators and plain co-DMs cannot read or write; outsiders see nothing.
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      expect((await get(who)).statusCode, who).toBe(403);
      expect((await put(who, edited, 2)).statusCode, who).toBe(403);
    }
    expect((await get('erin')).statusCode).toBe(404);
    // A co-DM with the DM-notes grants may.
    await w.grant('A', 'carmen', ['dm_notes.read', 'dm_notes.write']);
    expect((await get('carmen')).statusCode).toBe(200);
    expect((await put('carmen', edited, 2)).statusCode).toBe(200);

    // Never part of anything a player receives.
    const snap = await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/snapshot`);
    expect(JSON.stringify(snap.json())).not.toContain('Brass Tide');
  });
});
