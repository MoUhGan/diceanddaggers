import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ERROR_CODES,
  ExpandChapterRequest,
  ForgeTurnRequest,
  SaveStoryRequest,
  StoryDoc,
  withStoryIds,
  type StoryResponse,
} from '@vtt/shared';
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
import { campaignWishes } from '../actors/wish-routes.js';
import {
  GenerateStoryRequest,
  createDailyCap,
  expandChapterDraft,
  generateStoryDraft,
  type AiConfig,
} from './story-ai.js';
import { forgeTurn } from './story-forge.js';

/** AI drafts per campaign per day (cost control). */
const AI_DAILY_LIMIT = 20;
/** Keeper of Tales turns per campaign per day (small calls; ~8 per conversation). */
const FORGE_DAILY_LIMIT = 200;

/**
 * The DM's campaign story (owner request 2026-11-17).
 *
 *   GET …/story  → { story | null, version }   — owner, or co-DM with dm_notes.read
 *   PUT …/story  → save the whole document     — owner, or co-DM with dm_notes.write
 *                  If-Match: the version loaded ("0" when there is no story yet).
 *
 * Players and spectators get 403 (they are members, so the campaign itself is not secret);
 * outsiders get 404. The story is never part of snapshots or live events.
 */

const shortId = () => randomUUID().slice(0, 8);

function ifMatch(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  const m = typeof h === 'string' ? /^"(\d{1,15})"$/.exec(h.trim()) : null;
  return m ? Number(m[1]) : null;
}

export function registerStoryRoutes(
  app: FastifyInstance,
  db: Queryable,
  ai: AiConfig | null = null,
  generate: typeof generateStoryDraft = generateStoryDraft,
  expand: typeof expandChapterDraft = expandChapterDraft,
  forge: typeof forgeTurn = forgeTurn,
): void {
  const cap = createDailyCap(AI_DAILY_LIMIT);
  const forgeCap = createDailyCap(FORGE_DAILY_LIMIT);
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };

  app.get(
    '/api/campaigns/:campaignId/story',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<StoryResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.read')) throw forbidden('Only the DM can see the campaign story.');
      const r = await db.query<{ story: unknown; version: string }>(
        `SELECT story, version::text FROM campaign_stories WHERE campaign_id = $1`,
        [campaignId],
      );
      const row = r.rows[0];
      const parsed = row ? StoryDoc.safeParse(row.story) : null;
      reply.header('cache-control', 'private, no-store');
      return {
        data: {
          story: parsed?.success ? parsed.data : null,
          version: row ? Number(row.version) : 0,
        },
        meta: { requestId: req.id },
      };
    },
  );

  app.put(
    '/api/campaigns/:campaignId/story',
    { config: { access: { campaign: 'campaign.read' } }, bodyLimit: 1024 * 1024 },
    async (req, reply): Promise<StoryResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can change the campaign story.');
      if (a.status === 'archived') {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'Unarchive the campaign before changing its story.',
        );
      }
      const expected = ifMatch(req);
      if (expected === null) {
        throw new ApiError(
          428,
          'PRECONDITION_REQUIRED',
          'Send If-Match with the version you are editing.',
        );
      }
      const parsed = SaveStoryRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'The story is not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const story = withStoryIds(parsed.data.story, shortId);
      const profileId = requirePrincipal(req.principal).profileId;
      // Create (expected 0) or update exactly the version the DM loaded.
      const r =
        expected === 0
          ? await db.query<{ version: string }>(
              `INSERT INTO campaign_stories (campaign_id, story, version, updated_by_profile_id)
               VALUES ($1, $2, 1, $3)
               ON CONFLICT (campaign_id) DO NOTHING RETURNING version::text`,
              [campaignId, JSON.stringify(story), profileId],
            )
          : await db.query<{ version: string }>(
              `UPDATE campaign_stories
                  SET story = $2, version = version + 1, updated_by_profile_id = $3, updated_at = now()
                WHERE campaign_id = $1 AND version = $4 RETURNING version::text`,
              [campaignId, JSON.stringify(story), profileId, expected],
            );
      const saved = r.rows[0];
      if (!saved) {
        throw new ApiError(
          412,
          ERROR_CODES.PRECONDITION_FAILED,
          'The story changed elsewhere. Reload it and try again.',
        );
      }
      reply.header('cache-control', 'private, no-store');
      return { data: { story, version: Number(saved.version) }, meta: { requestId: req.id } };
    },
  );

  // AI first draft (never saved here: the DM reviews it and saves with PUT).
  app.post(
    '/api/campaigns/:campaignId/story/generate',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can write the campaign story.');
      if (!ai) {
        throw new ApiError(503, 'AI_UNAVAILABLE', 'The AI helper is not set up on this server.');
      }
      const parsed = GenerateStoryRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      if (!cap.take(campaignId)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          'This campaign has used today’s AI drafts. Try again tomorrow.',
        );
      }
      // The players' wishes, only when the DM asked (declined ones are left out).
      const wishes = parsed.data.useWishes
        ? (await campaignWishes(db, campaignId))
            .map((c) => ({
              classLabel: c.classLabel,
              wishes: c.wishes
                .filter((w) => w.status !== 'declined')
                .map((w) => ({ wish: w.wish, reason: w.reason })),
            }))
            .filter((c) => c.wishes.length > 0)
        : [];
      const r = await generate(ai, parsed.data, shortId, fetch, wishes);
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: { draft: r.story }, meta: { requestId: req.id } };
    },
  );

  // The Story Forge: the Keeper of Tales' next line in the DM's conversation (never saved).
  app.post(
    '/api/campaigns/:campaignId/story/forge',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can write the campaign story.');
      if (!ai) {
        throw new ApiError(503, 'AI_UNAVAILABLE', 'The AI helper is not set up on this server.');
      }
      const parsed = ForgeTurnRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'The conversation is not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      if (!forgeCap.take(campaignId)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          'The Keeper has spoken enough for today. Try again tomorrow.',
        );
      }
      const r = await forge(ai, parsed.data);
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: r.turn, meta: { requestId: req.id } };
    },
  );

  // AI: a detailed version of one SAVED chapter (a draft; the DM decides to use it).
  app.post(
    '/api/campaigns/:campaignId/story/expand',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can write the campaign story.');
      if (!ai) {
        throw new ApiError(503, 'AI_UNAVAILABLE', 'The AI helper is not set up on this server.');
      }
      const parsed = ExpandChapterRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const row = (
        await db.query<{ story: unknown }>(
          'SELECT story FROM campaign_stories WHERE campaign_id = $1',
          [campaignId],
        )
      ).rows[0];
      const story = row ? StoryDoc.safeParse(row.story) : null;
      if (!story?.success || !story.data.chapters.some((c) => c.id === parsed.data.chapterId)) {
        throw new ApiError(409, 'INVALID_STATE', 'Save the story first, then expand the chapter.');
      }
      if (!cap.take(campaignId)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          'This campaign has used today’s AI drafts. Try again tomorrow.',
        );
      }
      const r = await expand(ai, story.data, parsed.data.chapterId, parsed.data.ideas, shortId);
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: { chapter: r.chapter }, meta: { requestId: req.id } };
    },
  );
}
