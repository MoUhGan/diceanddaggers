/** Scenes from the story (owner request 2026-11-24): one map per place, monsters staged hidden. */
import { runMigrations } from '@vtt/db/migrate';
import { BuildScenesResponse, PAINTED_MAP, SceneHelperReply, StoryResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import sharp from 'sharp';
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
const asked: string[] = [];
const A = () => w.campaigns.A.id;

const story = {
  title: 'The Drowned Bell',
  chapters: [
    {
      title: 'Down to the crypt',
      locations: [
        {
          name: 'Flooded crypt',
          readAloud: 'Black water laps at the steps.',
          encounters: [{ name: 'Ambush', monsters: '3 Goblins, 1 Ogre' }],
        },
        { name: 'Quiet chapel' },
      ],
    },
  ],
};
const build = (who: IdentityName) =>
  w.as(app, who, 'POST', `/api/campaigns/${A()}/story/build-scenes`);

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp({ ...env, ai: { apiKey: 'test', model: 'fake' } }, pool, key, {
    sceneHelper: async (_cfg, mode, ask, context) => {
      asked.push(context);
      return {
        kind: 'ok',
        draft: {
          name: mode === 'plan' ? 'Bell tower' : '',
          description: '',
          readAloud: mode === 'plan' ? `Wind howls. ${ask}` : '',
          dmNotes: 'A loose stair.',
          monsters: '2 Wolves',
          ideas: mode === 'next' ? ['The bell rings.', 'The stair gives way.', 'A rat flees.'] : [],
        },
      };
    },
    // A real 1536 × 1024 picture, as the painter sends; the route shrinks it.
    scenePainter: async () => ({
      kind: 'ok',
      pngBase64: (
        await sharp({
          create: { width: 1536, height: 1024, channels: 3, background: '#556b2f' },
        })
          .png()
          .toBuffer()
      ).toString('base64'),
    }),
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

describe('build scenes from the story', () => {
  it('one scene per place, hidden monsters, linked; safe to repeat; DM only', async () => {
    expect((await build('alice')).statusCode).toBe(409); // no story yet
    const saved = await app.inject({
      method: 'PUT',
      url: `/api/campaigns/${A()}/story`,
      headers: {
        authorization: `Bearer ${await w.people.alice.token()}`,
        'content-type': 'application/json',
        'if-match': '"0"',
      },
      payload: JSON.stringify({ story }),
    });
    expect(saved.statusCode).toBe(200);

    expect((await build('bob')).statusCode).toBe(403);
    const r = await build('alice');
    expect(r.statusCode).toBe(200);
    expect(BuildScenesResponse.parse(r.json()).data).toMatchObject({
      created: 2,
      kept: 0,
      monsters: 4,
      version: 2,
    });
    expect(BuildScenesResponse.parse(r.json()).data.unpainted).toHaveLength(2);

    const s = StoryResponse.parse(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/story`)).json(),
    ).data.story;
    const [crypt, chapel] = s?.chapters[0]?.locations ?? [];
    expect(crypt?.sceneId).toBeTruthy();
    expect(chapel?.sceneId).toBeTruthy();
    const tokens = await pool.query<{ label: string; visibility: string; width_cells: string }>(
      `SELECT label, visibility, width_cells FROM tokens WHERE scene_id = $1 ORDER BY label`,
      [crypt?.sceneId],
    );
    expect(tokens.rows.map((t) => t.label)).toEqual([
      'Goblin Warrior',
      'Goblin Warrior',
      'Goblin Warrior',
      'Ogre',
    ]);
    expect(tokens.rows.every((t) => t.visibility === 'dm')).toBe(true);
    expect(Number(tokens.rows[3]?.width_cells)).toBe(2); // the Ogre is Large

    // Again: nothing new.
    expect(BuildScenesResponse.parse((await build('alice')).json()).data).toMatchObject({
      created: 0,
      kept: 2,
    });
    // Still no pictures, so both are offered for painting again.
    expect(BuildScenesResponse.parse((await build('alice')).json()).data.unpainted).toHaveLength(2);
  });

  it('the scene helper drafts from the story, and accepted parts land in the story and on the map', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: `/api/campaigns/${A()}/story`,
      headers: {
        authorization: `Bearer ${await w.people.alice.token()}`,
        'content-type': 'application/json',
        'if-match': '"0"',
      },
      payload: JSON.stringify({ story }),
    });
    expect(saved.statusCode).toBe(200);
    await build('alice');
    const s = StoryResponse.parse(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/story`)).json(),
    ).data.story;
    const sceneId = s?.chapters[0]?.locations[1]?.sceneId ?? '';
    const url = `/api/campaigns/${A()}/scenes/${sceneId}`;

    expect(
      (await w.as(app, 'bob', 'POST', `${url}/helper`, { body: { mode: 'plan' } })).statusCode,
    ).toBe(403);
    const r = await w.as(app, 'alice', 'POST', `${url}/helper`, {
      body: { mode: 'plan', ask: 'Bats.' },
    });
    expect(r.statusCode).toBe(200);
    expect(SceneHelperReply.parse(r.json()).data.draft.readAloud).toBe('Wind howls. Bats.');
    expect(asked.at(-1)).toContain('Quiet chapel'); // the scene's place in the story

    const applied = await w.as(app, 'alice', 'POST', `${url}/helper/apply`, {
      body: { readAloud: 'Wind howls.', notes: 'A loose stair.', monsters: '2 Wolves' },
    });
    expect(applied.statusCode).toBe(200);
    expect(applied.json().data.monsters).toBe(2);
    const after = StoryResponse.parse(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/story`)).json(),
    ).data.story?.chapters[0]?.locations[1];
    expect(after).toMatchObject({ readAloud: 'Wind howls.', dmNotes: 'A loose stair.' });
    expect(after?.encounters.at(-1)?.monsters).toBe('2 Wolves');

    // Ask the Keeper's "What next?" (owner request 2026-12-18): ideas for the DM, DM only.
    expect(
      (await w.as(app, 'bob', 'POST', `${url}/helper`, { body: { mode: 'next' } })).statusCode,
    ).toBe(403);
    const next = await w.as(app, 'alice', 'POST', `${url}/helper`, {
      body: { mode: 'next', ask: 'They spared the bandit.' },
    });
    expect(next.statusCode).toBe(200);
    expect(SceneHelperReply.parse(next.json()).data).toMatchObject({
      mode: 'next',
      draft: { ideas: ['The bell rings.', 'The stair gives way.', 'A rat flees.'] },
    });
    expect(asked.at(-1)).toContain('Quiet chapel');
    // Asking saves nothing: the story version is the same as after the apply above.
    const v = async () =>
      StoryResponse.parse((await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/story`)).json())
        .data.version;
    expect(await v()).toBe(applied.json().data.version);

    // Painting returns a picture for the DM; players cannot ask.
    expect((await w.as(app, 'bob', 'POST', `${url}/paint`, { body: {} })).statusCode).toBe(403);
    const p = await w.as(app, 'alice', 'POST', `${url}/paint`, { body: {} });
    expect(p.statusCode).toBe(200);
    // Smaller maps (owner request 2026-12-19): shrunk to PAINTED_MAP.
    const meta = await sharp(Buffer.from(p.json().data.pngBase64, 'base64')).metadata();
    expect([meta.width, meta.height]).toEqual([PAINTED_MAP.widthPixels, PAINTED_MAP.heightPixels]);
  });
});
