/** Magic item wishes (owner request 2026-11-22): owner + DM only; the DM marks them. */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CampaignWishesResponse, CharacterResponse, WishListResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import type { generateStoryDraft, StoryWish } from '../story/story-ai.js';
import { StoryDoc } from '@vtt/shared';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;
const url = (id: string) => `/api/campaigns/${A()}/actors/${id}/wishes`;
const list = (r: { json(): unknown }) => WishListResponse.parse(r.json()).data.wishes;
/** What the fake AI was given. */
let sentWishes: StoryWish[] | null = null;
const fakeAi: typeof generateStoryDraft = async (_cfg, req, newId, _fetch, wishes = []) => {
  sentWishes = wishes;
  return {
    kind: 'ok',
    story: StoryDoc.parse({ title: req.theme, chapters: [{ id: newId(), title: 'One' }] }),
  };
};

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp({ ...env, ai: { apiKey: 'test', model: 'fake' } }, pool, key, {
    storyGenerator: fakeAi,
  });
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

describe('magic item wishes', () => {
  it('owner sets up to three; others cannot see them; the DM marks them; the AI gets them on request', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Brakka', classLabel: 'Rogue', hpMax: 10, hpCurrent: 10, level: 1 },
      headers: { 'idempotency-key': randomUUID() },
    });
    const d = CharacterResponse.parse(made.json()).data;
    const id = d.view === 'full' ? d.sheet.id : '';
    const put = (who: IdentityName, wishes: unknown) =>
      w.as(app, who, 'PUT', url(id), { body: { wishes } });

    // SRD item: the server writes its real name whatever the client sent.
    const first = list(
      await put('bob', [
        { srdItemId: 'cloak-of-elvenkind', wish: 'whatever', reason: 'to sneak past guards' },
        { wish: 'My grandmother’s lost compass', reason: 'it points to home' },
      ]),
    );
    expect(first.map((x) => [x.wish, x.status])).toEqual([
      ['Cloak of Elvenkind', 'new'],
      ['My grandmother’s lost compass', 'new'],
    ]);
    expect((await put('bob', [{ srdItemId: 'not-a-real-item', wish: 'x' }])).statusCode).toBe(422);
    expect(
      (
        await put(
          'bob',
          [1, 2, 3, 4].map((n) => ({ wish: `w${n}` })),
        )
      ).statusCode,
    ).toBe(422);

    // Nobody else sees them (another player, a spectator, a co-DM without character rights,
    // an outsider): the same 404.
    for (const who of ['drew', 'carmen', 'erin'] as const) {
      expect((await w.as(app, who, 'GET', url(id))).statusCode, who).toBe(404);
    }
    expect((await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/wishes`)).statusCode).toBe(403);

    // The DM marks one; the player cannot.
    const cloak = first[0]?.id ?? '';
    const compass = first[1]?.id ?? '';
    const mark = (who: IdentityName, wishId: string, status: string) =>
      w.as(app, who, 'POST', `/api/campaigns/${A()}/wishes/${wishId}/status`, {
        body: { status },
      });
    expect((await mark('bob', cloak, 'planned')).statusCode).toBe(403);
    expect((await mark('alice', cloak, 'planned')).statusCode).toBe(200);
    expect((await mark('alice', compass, 'declined')).statusCode).toBe(200);
    expect((await mark('alice', randomUUID(), 'planned')).statusCode).toBe(404);

    // Keeping a wish keeps the DM's mark; changing it starts over.
    const kept = list(
      await put('bob', [
        { id: cloak, srdItemId: 'cloak-of-elvenkind', wish: 'Cloak of Elvenkind', reason: 'sneak' },
        { id: compass, wish: 'A compass that finds my sister', reason: '' },
      ]),
    );
    expect(kept.map((x) => x.status)).toEqual(['planned', 'new']);

    // The DM sees everyone's wishes, with the character and player.
    const all = CampaignWishesResponse.parse(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/wishes`)).json(),
    ).data.characters;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: 'Brakka', classLabel: 'Rogue' });

    // The AI story builder: no wishes unless the DM asks; then class + wish + reason only.
    const gen = (body: unknown) =>
      w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/story/generate`, { body });
    expect((await gen({ theme: 'Heist' })).statusCode).toBe(200);
    expect(sentWishes).toEqual([]);
    await mark('alice', compass, 'declined');
    expect((await gen({ theme: 'Heist', useWishes: true })).statusCode).toBe(200);
    expect(sentWishes).toEqual([
      { classLabel: 'Rogue', wishes: [{ wish: 'Cloak of Elvenkind', reason: 'sneak' }] },
    ]);
    expect(JSON.stringify(sentWishes)).not.toContain('Brakka');
  });
});
