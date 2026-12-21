import {
  ERROR_CODES,
  NO_BATTLE_HELP,
  PAINTED_MAP,
  SceneHelperApply,
  SceneHelperRequest,
  ScenePaintRequest,
  StoryDoc,
  chapterPartyLevel,
  type SceneDraft,
  type SceneHelperMode,
} from '@vtt/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { TxPool } from '../actors/backpack-routes.js';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';
import { creaturesFor, stageCreatures } from '../story/build-scenes.js';
import { callModel, createDailyCap, type AiConfig } from '../story/story-ai.js';

/** Helper answers per campaign per day (small calls), and painted maps (each costs more). */
const HELPER_DAILY_LIMIT = 150;
const PAINT_DAILY_LIMIT = 40;

const NL = String.fromCharCode(10);

const HELPER_SYSTEM = [
  'You help a game master prepare and run one scene of their tabletop fantasy campaign. You write',
  'for the game master only; they decide what reaches the players.',
  'RULES:',
  '- Original content only: never use named settings, characters, places or monsters from',
  '  published games, books or films, and never name a game brand.',
  '- monsters: creatures from the free 5th-edition rules (SRD) written like "3 Goblins, 1 Ogre",',
  '  sized for the party level given. An invented creature may follow with a stand-in in brackets:',
  '  "2 Ash Hounds (as Hell Hound)". Leave it empty when no fight fits.',
  '- Plain text, no markdown. Keep the fields you are not asked for empty (ideas: an empty list).',
  '- Be brief: the game master reads this at the table, mid-game.',
  '- When the place already has planned encounters, write monsters only for NEW creatures.',
].join(NL);

const TASK: Record<SceneHelperMode, string> = {
  plan: 'Draft this scene in full: name (short), description (what is here, 2-4 sentences), readAloud (boxed text read to the players on arrival, 3-5 vivid sentences, second person), dmNotes (what is hidden, traps with how to spot and avoid them and their damage, treasure, how the scene can go), and monsters.',
  room: 'At the table, right now: describe the room or spot the players just entered. Put 2-4 vivid sentences to read aloud in readAloud, and one hidden detail or clue for the game master in dmNotes.',
  npc: 'At the table, right now: invent a quick non-player character who fits here. In dmNotes give: name, look (one line), voice or manner, what they want, what they know, and a secret.',
  fight:
    'At the table, right now: a quick fight that fits this spot and the party. Put the creatures in monsters, and in dmNotes how they fight, the terrain to use, and when they flee.',
  next: 'At the table, right now: the game master needs ideas for what happens next. Put exactly 3 ideas in ideas, each one or two short sentences, and different from each other: one moves the story on, one is a twist or complication, one is how someone or something reacts. Put 2-3 sentences in readAloud, second person, that carry the moment forward without deciding what the heroes do or revealing secrets.',
};

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'description', 'readAloud', 'dmNotes', 'monsters', 'ideas'],
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    readAloud: { type: 'string' },
    dmNotes: { type: 'string' },
    monsters: { type: 'string' },
    ideas: { type: 'array', items: { type: 'string' } },
  },
};

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

type Found = { story: StoryDoc; version: number; chapter: number; place: number } | null;

function locate(story: StoryDoc, sceneId: string, version: number): Found {
  for (const [ci, ch] of story.chapters.entries()) {
    for (const [li, l] of ch.locations.entries()) {
      if (l.sceneId === sceneId) return { story, version, chapter: ci, place: li };
    }
  }
  return null;
}

/** The story (if any) and the place in it linked to this scene. */
async function findPlace(c: Queryable, campaignId: string, sceneId: string, lock = false) {
  const row = (
    await c.query<{ story: unknown; version: string }>(
      `SELECT story, version::text FROM campaign_stories WHERE campaign_id = $1${lock ? ' FOR UPDATE' : ''}`,
      [campaignId],
    )
  ).rows[0];
  const parsed = row ? StoryDoc.safeParse(row.story) : null;
  if (!row || !parsed?.success) return { story: null, version: 0, found: null as Found };
  const story = parsed.data;
  const found = locate(story, sceneId, Number(row.version));
  return { story, version: Number(row.version), found };
}

export type HelperResult =
  | { kind: 'ok'; draft: SceneDraft }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

/** One helper answer. The context is the DM's own story text, nothing else. */
export async function sceneHelperTurn(
  cfg: AiConfig,
  mode: SceneHelperMode,
  ask: string,
  context: string,
  fetchImpl: typeof fetch = fetch,
): Promise<HelperResult> {
  const user = [
    `YOUR TASK: ${TASK[mode]}`,
    ask && `The game master adds: ${ask}`,
    'What we know about this scene and the campaign:',
    context,
  ]
    .filter(Boolean)
    .join(NL);
  const r = await callModel(cfg, HELPER_SYSTEM, user, 'scene_helper', SCHEMA, fetchImpl, 4000);
  if (r.kind !== 'ok') return r;
  const j = (r.json ?? {}) as Record<string, unknown>;
  const draft: SceneDraft = {
    name: clip(j.name, 120),
    description: clip(j.description, 4000),
    readAloud: clip(j.readAloud, 4000),
    dmNotes: clip(j.dmNotes, 4000),
    monsters: clip(j.monsters, 400),
    ideas: (Array.isArray(j.ideas) ? j.ideas : [])
      .map((x) => clip(x, 400))
      .filter(Boolean)
      .slice(0, 3),
  };
  if (!Object.values(draft).some((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v)))) {
    return { kind: 'failed', message: 'The helper came back empty. Try again.' };
  }
  return { kind: 'ok', draft };
}

/** A painted map shrunk to PAINTED_MAP (stretched to fill: the painter gives 3:2 already). */
export async function shrinkMap(pngBase64: string): Promise<string | null> {
  try {
    const out = await sharp(Buffer.from(pngBase64, 'base64'))
      .resize(PAINTED_MAP.widthPixels, PAINTED_MAP.heightPixels, { fit: 'fill' })
      .png({ compressionLevel: 9 })
      .toBuffer();
    return out.toString('base64');
  } catch {
    return null;
  }
}

export type PaintResult =
  | { kind: 'ok'; pngBase64: string }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

export type PaintOptions = {
  size?: '1536x1024' | '1024x1024' | '1024x1536';
  quality?: 'high' | 'medium' | 'low';
  /** PNG by default; JPEG keeps a portrait well under the 5 MB upload limit. */
  format?: 'png' | 'jpeg';
};

/**
 * A painted picture. By default a top-down battle map (1536 × 1024, the 3:2 shape of a
 * 30 × 20 square scene); hero portraits pass their own size and format.
 */
export async function paintScene(
  cfg: AiConfig & { imageModel?: string },
  prompt: string,
  fetchImpl: typeof fetch = fetch,
  opts: PaintOptions = {},
): Promise<PaintResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const res = await fetchImpl('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: cfg.imageModel ?? 'gpt-image-2',
        prompt,
        size: opts.size ?? '1536x1024',
        quality: opts.quality ?? 'high',
        ...(opts.format && opts.format !== 'png' ? { output_format: opts.format } : {}),
        n: 1,
      }),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        kind: 'unavailable',
        message: 'The AI key cannot paint pictures. Check the server settings.',
      };
    }
    if (res.status === 429) {
      return {
        kind: 'failed',
        message: 'The AI service is busy or out of credit. Try again later.',
      };
    }
    if (res.status === 400) {
      return { kind: 'failed', message: 'The painter declined that description. Try other words.' };
    }
    if (!res.ok) return { kind: 'failed', message: 'The AI service had a problem. Try again.' };
    const body = (await res.json()) as { data?: { b64_json?: string }[] };
    const png = body.data?.[0]?.b64_json;
    return png
      ? { kind: 'ok', pngBase64: png }
      : { kind: 'failed', message: 'No picture came back. Try again.' };
  } catch {
    return { kind: 'failed', message: 'Could not reach the AI service. Try again.' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The scene helper's routes (owner request 2026-11-24), DM only (scenes + story):
 *   POST …/scenes/:sceneId/helper        an AI draft (never saved by itself)
 *   POST …/scenes/:sceneId/helper/apply  save accepted parts to the scene's story place and
 *                                        stage its monsters as hidden tokens
 *   POST …/scenes/:sceneId/paint         an AI-painted map picture for the DM to upload
 */
export function registerSceneHelperRoutes(
  app: FastifyInstance,
  db: TxPool,
  ai: (AiConfig & { imageModel?: string }) | null,
  helper: typeof sceneHelperTurn = sceneHelperTurn,
  painter: typeof paintScene = paintScene,
): void {
  const cap = createDailyCap(HELPER_DAILY_LIMIT);
  const paintCap = createDailyCap(PAINT_DAILY_LIMIT);

  /** The scene, checked to belong to this campaign, for a DM allowed to manage scenes. */
  const sceneFor = async (req: FastifyRequest, c: Queryable, write: boolean) => {
    const campaignId = uuidParam(req, 'campaignId');
    const sceneId = uuidParam(req, 'sceneId');
    const a = await loadCampaignAccess(c, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    if (!can(a, 'scenes.manage') || !can(a, write ? 'story.write' : 'story.read')) {
      throw forbidden('Only the DM can use the scene helper.');
    }
    if (write && a.status === 'archived') {
      throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign before changing scenes.');
    }
    const s = (
      await c.query<{ name: string; width_px: number; height_px: number; grid_cell_px: string }>(
        `SELECT name, width_px, height_px, grid_cell_px::text FROM scenes
          WHERE id = $1 AND campaign_id = $2`,
        [sceneId, campaignId],
      )
    ).rows[0];
    if (!s) throw notFound();
    return { campaignId, sceneId, scene: s };
  };

  const needAi = () => {
    if (!ai)
      throw new ApiError(503, 'AI_UNAVAILABLE', 'The AI helper is not set up on this server.');
    return ai;
  };

  const contextFor = async (campaignId: string, sceneId: string, sceneName: string) => {
    const { story, found } = await findPlace(db, campaignId, sceneId);
    const lines = [`Scene: ${sceneName}`];
    if (story) {
      const ch = found ? story.chapters[found.chapter] : story.chapters[0];
      const level = chapterPartyLevel(story, ch?.id);
      lines.push(
        `Campaign: ${story.title}. ${story.theme} ${story.tone ? `Tone: ${story.tone}.` : ''}`,
        `Party level: about ${level}.`,
      );
      if (ch) lines.push(`Chapter: ${ch.title}. ${ch.summary}`.slice(0, 1500));
      const l = found ? ch?.locations[found.place] : undefined;
      if (l) {
        lines.push(
          `This place: ${l.name}. ${l.description}`.slice(0, 2000),
          l.dmNotes && `Existing DM notes: ${l.dmNotes}`.slice(0, 1500),
          l.encounters.length
            ? `Planned encounters: ${l.encounters.map((e) => e.monsters).join('; ')}`
            : '',
        );
      }
    } else {
      lines.push('Party level: unknown (assume 3).');
    }
    return lines.filter(Boolean).join(NL);
  };

  app.post(
    '/api/campaigns/:campaignId/scenes/:sceneId/helper',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const { campaignId, sceneId, scene } = await sceneFor(req, db, false);
      const cfg = needAi();
      const parsed = SceneHelperRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'That request is not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      if (!cap.take(campaignId)) {
        throw new ApiError(429, ERROR_CODES.RATE_LIMITED, 'The helper needs a rest. Try tomorrow.');
      }
      const context = await contextFor(campaignId, sceneId, scene.name);
      const r = await helper(cfg, parsed.data.mode, parsed.data.ask, context);
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: { mode: parsed.data.mode, draft: r.draft }, meta: { requestId: req.id } };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/scenes/:sceneId/helper/apply',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const parsed = SceneHelperApply.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'That is not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const body = parsed.data;
      const c = await db.connect();
      try {
        await c.query('BEGIN');
        const { campaignId, sceneId, scene } = await sceneFor(req, c, true);
        const profileId = requirePrincipal(req.principal).profileId;
        const { story, version, found } = await findPlace(c, campaignId, sceneId, true);
        if (!story) {
          throw new ApiError(409, 'INVALID_STATE', 'Save a story first: the notes are kept there.');
        }
        // The scene's place in the story, or a new one in the current chapter.
        let chapterIndex = found?.chapter ?? -1;
        if (chapterIndex < 0) {
          chapterIndex = Math.max(
            0,
            story.chapters.findIndex((ch) => ch.id === story.currentChapterId),
          );
        }
        const chapter = story.chapters[chapterIndex];
        if (!chapter) throw new ApiError(409, 'INVALID_STATE', 'The story has no chapters.');
        let place = found ? chapter.locations[found.place] : undefined;
        if (!place) {
          if (chapter.locations.length >= 20) {
            throw new ApiError(409, 'INVALID_STATE', 'This chapter is full of places already.');
          }
          place = {
            id: randomUUID().slice(0, 8),
            name: (body.name || scene.name).slice(0, 120),
            description: '',
            readAloud: '',
            dmNotes: '',
            encounters: [],
            sceneId,
          };
          chapter.locations.push(place);
        }
        if (body.name) place.name = body.name.slice(0, 120);
        if (body.description) place.description = body.description;
        if (body.readAloud) place.readAloud = body.readAloud;
        if (body.notes) {
          place.dmNotes = [place.dmNotes, body.notes]
            .filter(Boolean)
            .join(NL + NL)
            .slice(0, 4000);
        }
        let staged = 0;
        const monsters = body.monsters?.trim();
        // The same creatures the place already plans are not staged twice.
        const norm = (t: string) =>
          t
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        const planned = place.encounters.some((e) => norm(e.monsters) === norm(monsters ?? ''));
        if (monsters && !planned) {
          if (place.encounters.length < 12) {
            place.encounters.push({
              id: randomUUID().slice(0, 8),
              name: 'From the scene helper',
              monsters,
              difficulty: '',
              notes: '',
              loot: [],
              help: NO_BATTLE_HELP,
            });
          }
          const layer = (
            await c.query<{ id: string }>(
              `SELECT id FROM scene_layers WHERE scene_id = $1 AND layer_key = 'tokens'`,
              [sceneId],
            )
          ).rows[0];
          if (layer) {
            const cell = Number(scene.grid_cell_px) || 50;
            staged = await stageCreatures(
              c,
              campaignId,
              sceneId,
              layer.id,
              creaturesFor(monsters, chapterPartyLevel(story, chapter.id)),
              Math.floor(scene.width_px / cell),
              Math.floor(scene.height_px / cell),
            );
          }
        }
        const saved = StoryDoc.parse(story);
        const v = (
          await c.query<{ version: string }>(
            `UPDATE campaign_stories
                SET story = $2, version = version + 1, updated_by_profile_id = $3, updated_at = now()
              WHERE campaign_id = $1 AND version = $4 RETURNING version::text`,
            [campaignId, JSON.stringify(saved), profileId, version],
          )
        ).rows[0];
        if (!v)
          throw new ApiError(412, ERROR_CODES.PRECONDITION_FAILED, 'The story changed. Try again.');
        await c.query('COMMIT');
        reply.header('cache-control', 'private, no-store');
        return {
          data: { monsters: staged, version: Number(v.version) },
          meta: { requestId: req.id },
        };
      } catch (err) {
        await c.query('ROLLBACK');
        throw err;
      } finally {
        c.release();
      }
    },
  );

  app.post(
    '/api/campaigns/:campaignId/scenes/:sceneId/paint',
    { config: { access: { campaign: 'campaign.read' } }, bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const { campaignId, sceneId, scene } = await sceneFor(req, db, true);
      const cfg = needAi();
      const parsed = ScenePaintRequest.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'That description is not valid.');
      }
      if (!paintCap.take(campaignId)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          `That is ${PAINT_DAILY_LIMIT} painted maps today. Try again tomorrow.`,
        );
      }
      const { found } = await findPlace(db, campaignId, sceneId);
      const place = found?.story.chapters[found.chapter]?.locations[found.place];
      const subject = [parsed.data.ask, place ? `${place.name}. ${place.description}` : scene.name]
        .filter(Boolean)
        .join('. ')
        .slice(0, 900);
      const prompt = [
        'A top-down tabletop battle map seen from directly above, for a fantasy role-playing game.',
        `The place: ${subject}`,
        'Simple and clean: flat painted colours, bold clear shapes, little fine detail or texture,',
        'easy-to-read floor areas where figures can stand. No grid lines, no text,',
        'no labels, no people or creatures, no border or frame. Fills the whole picture.',
      ].join(' ');
      // Plainer and smaller (owner request 2026-12-19): low quality, then shrunk to PAINTED_MAP.
      const r = await painter(cfg, prompt, fetch, { quality: 'low' });
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      const small = await shrinkMap(r.pngBase64);
      if (!small)
        throw new ApiError(502, 'AI_FAILED', 'The painted map could not be read. Try again.');
      reply.header('cache-control', 'private, no-store');
      return { data: { pngBase64: small }, meta: { requestId: req.id } };
    },
  );
}
