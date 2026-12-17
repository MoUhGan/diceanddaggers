/**
 * The story at the table (owner request 2026-12-02): ticking beats, story cards on every
 * screen, and the AI transition draft. Real PostgreSQL.
 */
import { runMigrations } from '@vtt/db/migrate';
import { StoryCardsResponse, StoryResponse } from '@vtt/shared';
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
const base = () => `/api/campaigns/${A()}/story`;

const story = {
  title: 'The Drowned Bell',
  chapters: [
    {
      id: 'ch1',
      title: 'The Flooded Road',
      scenes: [
        { id: 's1', title: 'Ambush at the ford' },
        { id: 's2', title: 'The ferryman' },
      ],
      locations: [
        {
          id: 'l1',
          name: 'The ford',
          encounters: [{ id: 'e1', name: 'Bandits', monsters: '3 Bandit' }],
        },
      ],
    },
    { id: 'ch2', title: 'The Sunken Chapel' },
  ],
};

async function saveStory() {
  const r = await app.inject({
    method: 'PUT',
    url: base(),
    headers: {
      authorization: `Bearer ${await w.people.alice.token()}`,
      'content-type': 'application/json',
      'if-match': '"0"',
    },
    payload: JSON.stringify({ story }),
  });
  expect(r.statusCode).toBe(200);
}
const tick = (who: IdentityName, body: unknown) =>
  w.as(app, who, 'POST', `${base()}/progress`, { body });
const cards = async (who: IdentityName) => {
  const r = await w.as(app, who, 'GET', `${base()}/cards`);
  expect(r.statusCode).toBe(200);
  return StoryCardsResponse.parse(r.json()).data;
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

describe('story at the table', () => {
  it('the DM ticks beats done; only beats of that chapter; nobody else can', async () => {
    await saveStory();
    const done = async (body: unknown) => {
      const r = await tick('alice', body);
      expect(r.statusCode).toBe(200);
      const s = StoryResponse.parse(r.json()).data.story;
      return s?.chapters.find((c) => c.id === 'ch1')?.done;
    };
    expect(await done({ chapterId: 'ch1', beatId: 's1', done: true })).toEqual(['s1']);
    expect(await done({ chapterId: 'ch1', beatId: 'e1', done: true })).toEqual(['s1', 'e1']);
    expect(await done({ chapterId: 'ch1', beatId: 's1', done: false })).toEqual(['e1']);
    // A beat of another chapter, or made up: not found.
    expect((await tick('alice', { chapterId: 'ch2', beatId: 's2', done: true })).statusCode).toBe(
      404,
    );
    // Players, spectators and a co-DM without story rights: refused; outsiders: not found.
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      expect((await tick(who, { chapterId: 'ch1', beatId: 's2', done: true })).statusCode).toBe(
        403,
      );
    }
    expect((await tick('erin', { chapterId: 'ch1', beatId: 's2', done: true })).statusCode).toBe(
      404,
    );
    // A tick does not clash with the Story page: the version just moves on.
    const r = await w.as(app, 'alice', 'GET', base());
    expect(StoryResponse.parse(r.json()).data.version).toBe(4);
  });

  it('a story card shows once on every other screen at the table', async () => {
    const send = (who: IdentityName, body: unknown) =>
      w.as(app, who, 'POST', `${base()}/cards`, { body });
    expect((await send('bob', { kind: 'narration', text: 'I am the DM now' })).statusCode).toBe(
      403,
    );
    expect((await send('alice', { kind: 'narration' })).statusCode).toBe(422);
    expect(
      (
        await send('alice', {
          kind: 'chapter',
          title: 'Chapter 2 · The Sunken Chapel',
          text: 'Bells ring under the water.',
        })
      ).statusCode,
    ).toBe(201);
    await send('alice', { kind: 'narration', text: 'The mist parts.' });

    // The sender does not get their own; the player and the spectator get both, in order.
    expect(await cards('alice')).toEqual([]);
    const mine = await cards('bob');
    expect(mine.map((c) => [c.kind, c.title, c.text])).toEqual([
      ['chapter', 'Chapter 2 · The Sunken Chapel', 'Bells ring under the water.'],
      ['narration', '', 'The mist parts.'],
    ]);
    expect(await cards('drew')).toHaveLength(2);
    // An outsider: not found, and cannot close them.
    expect((await w.as(app, 'erin', 'GET', `${base()}/cards`)).statusCode).toBe(404);

    // Closing one is only for that viewer.
    const seen = (who: IdentityName, ids: string[]) =>
      w.as(app, who, 'POST', `${base()}/cards/seen`, { body: { ids } });
    expect((await seen('bob', [mine[0]?.id ?? ''])).statusCode).toBe(204);
    expect((await cards('bob')).map((c) => c.text)).toEqual(['The mist parts.']);
    expect(await cards('drew')).toHaveLength(2);
    // A card id from this campaign sent to campaign B's route changes nothing there.
    const elsewhere = await w.as(
      app,
      'erin',
      'POST',
      `/api/campaigns/${w.campaigns.B.id}/story/cards/seen`,
      {
        body: { ids: [mine[1]?.id ?? ''] },
      },
    );
    expect(elsewhere.statusCode).toBe(204);
    expect(await cards('bob')).toHaveLength(1);
  });

  it('the AI transition needs the AI and the DM side', async () => {
    const r = await w.as(app, 'alice', 'POST', `${base()}/transition`, {
      body: { next: 'The ferryman waits.' },
    });
    // The test server has no AI key: a clear "not set up" answer.
    expect(r.statusCode).toBe(503);
    const p = await w.as(app, 'bob', 'POST', `${base()}/transition`, {
      body: { next: 'The ferryman waits.' },
    });
    expect(p.statusCode).toBe(403);
  });
});
