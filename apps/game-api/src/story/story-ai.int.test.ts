/**
 * AI story drafts (with a FAKE model — tests never call OpenAI): DM-only, returns a draft
 * without saving it, per-campaign daily cap, and a clear answer when AI is not set up.
 */
import { runMigrations } from '@vtt/db/migrate';
import { NO_SCENE_HELP, StoryDoc, StoryResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import type { expandChapterDraft, generateStoryDraft } from './story-ai.js';

const base = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let noAi: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;
const seen: string[] = [];

const fake: typeof generateStoryDraft = async (_cfg, req, newId) => {
  seen.push(req.theme);
  const story = StoryDoc.parse({
    title: `A ${req.theme} tale`,
    theme: req.theme,
    tone: req.tone,
    chapters: [{ id: newId(), title: 'Chapter 1' }],
  });
  return { kind: 'ok', story };
};
const expanded: string[] = [];
const fakeExpand: typeof expandChapterDraft = async (_cfg, story, chapterId) => {
  expanded.push(chapterId);
  const c = story.chapters.find((x) => x.id === chapterId);
  if (!c) return { kind: 'failed', message: 'no' };
  return {
    kind: 'ok',
    chapter: {
      ...c,
      scenes: [
        {
          id: 's1',
          title: 'Scene 1',
          place: '',
          kind: '',
          description: 'More detail',
          help: NO_SCENE_HELP,
        },
      ],
    },
  };
};
const generate = (who: IdentityName, body: unknown, on = app) =>
  w.as(on, who, 'POST', `/api/campaigns/${A()}/story/generate`, { body });

beforeAll(async () => {
  await runMigrations({ databaseUrl: base.databaseUrl });
  pool = createDbPool(base.databaseUrl);
  app = await buildFullApp({ ...base, ai: { apiKey: 'test', model: 'fake' } }, pool, key, {
    storyGenerator: fake,
    storyExpander: fakeExpand,
  });
  noAi = await buildFullApp({ ...base, ai: null }, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await noAi?.close();
  await pool.end();
});

describe('AI story drafts', () => {
  it('DM gets a draft (not saved); others refused; daily cap; not-set-up message', async () => {
    const body = { theme: 'Steampunk pirates', tone: 'Swashbuckling', chapters: 3 };
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      expect((await generate(who, body)).statusCode, who).toBe(403);
    }
    expect((await generate('erin', body)).statusCode).toBe(404);
    expect(seen).toEqual([]); // nobody but the DM ever reaches the model

    const r = await generate('alice', body);
    expect(r.statusCode).toBe(200);
    const draft = StoryDoc.parse((r.json() as { data: { draft: unknown } }).data.draft);
    expect(draft).toMatchObject({ title: 'A Steampunk pirates tale', tone: 'Swashbuckling' });
    // A draft is never saved by itself.
    const saved = StoryResponse.parse(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/story`)).json(),
    ).data;
    expect(saved).toEqual({ story: null, version: 0 });

    expect((await generate('alice', { theme: 'x', chapters: 99 })).statusCode).toBe(422);
    // 20 per campaign per day (one used above).
    for (let i = 0; i < 19; i++) expect((await generate('alice', body)).statusCode).toBe(200);
    expect((await generate('alice', body)).statusCode).toBe(429);

    expect((await generate('alice', body, noAi)).statusCode).toBe(503);
  });

  it('expand: DM-only, needs a saved story, returns a detailed draft of that chapter', async () => {
    const expandOf = (who: IdentityName, chapterId: string) =>
      w.as(app, who, 'POST', `/api/campaigns/${A()}/story/expand`, { body: { chapterId } });
    expect((await expandOf('alice', 'nope')).statusCode).toBe(409); // nothing saved yet

    const story = StoryDoc.parse({ title: 'Saved', chapters: [{ id: 'c1', title: 'One' }] });
    const put = await app.inject({
      method: 'PUT',
      url: `/api/campaigns/${A()}/story`,
      headers: {
        authorization: `Bearer ${await w.people.alice.token()}`,
        'content-type': 'application/json',
        'if-match': '"0"',
      },
      payload: JSON.stringify({ story }),
    });
    expect(put.statusCode).toBe(200);
    expect((await expandOf('bob', 'c1')).statusCode).toBe(403);
    const r = await expandOf('alice', 'c1');
    expect(r.statusCode).toBe(200);
    expect(
      (r.json() as { data: { chapter: { id: string; scenes: unknown[] } } }).data.chapter,
    ).toMatchObject({
      id: 'c1',
      scenes: [{ title: 'Scene 1' }],
    });
    expect(expanded).toEqual(['c1']);
  });
});
