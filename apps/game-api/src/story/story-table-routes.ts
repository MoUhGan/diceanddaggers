import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ERROR_CODES,
  SendStoryCardRequest,
  StoryCardsSeenRequest,
  StoryDoc,
  StoryProgressRequest,
  StoryTransitionRequest,
  type StoryResponse,
} from '@vtt/shared';
import type { z } from 'zod';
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
import { createDailyCap, type AiConfig } from './story-ai.js';
import { writeTransition } from './story-transition.js';

/** AI transitions per campaign per day (small calls). */
const TRANSITION_DAILY_LIMIT = 60;
/** Cards older than this no longer pop up (a player back next week does not get last week's). */
const CARD_MAX_AGE_HOURS = 24;

/**
 * The story at the table (owner request 2026-12-02): moving on after a fight.
 *
 *   POST …/story/progress       tick a scene or encounter of a chapter done (DM side)
 *   POST …/story/cards          send a chapter title or narration to every screen (DM side)
 *   GET  …/story/cards          the viewer's cards not yet closed (any member)
 *   POST …/story/cards/seen     close them (only the viewer's own)
 *   POST …/story/transition     AI draft of a few bridging sentences (DM side; never sent)
 *
 * Players only ever get what the DM typed or reviewed and pressed Send on; the story itself
 * stays DM-only.
 */
export function registerStoryTableRoutes(
  app: FastifyInstance,
  db: Queryable,
  ai: AiConfig | null = null,
  transition: typeof writeTransition = writeTransition,
): void {
  const cap = createDailyCap(TRANSITION_DAILY_LIMIT);
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };
  const parse = <S extends z.ZodType>(schema: S, body: unknown, what: string): z.infer<S> => {
    const r = schema.safeParse(body);
    if (!r.success) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        what,
        {},
        validationDetails(r.error.issues),
      );
    }
    return r.data;
  };

  app.post(
    '/api/campaigns/:campaignId/story/progress',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<StoryResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can tick off story beats.');
      const body = parse(StoryProgressRequest, req.body, 'That is not a story beat.');
      // Change only this tick, on whatever version is there now (retry if it moves under us).
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = (
          await db.query<{ story: unknown; version: string }>(
            'SELECT story, version::text FROM campaign_stories WHERE campaign_id = $1',
            [campaignId],
          )
        ).rows[0];
        const doc = row ? StoryDoc.safeParse(row.story) : null;
        if (!row || !doc?.success) {
          throw new ApiError(409, 'INVALID_STATE', 'Save a story first.');
        }
        const ch = doc.data.chapters.find((c) => c.id === body.chapterId);
        const beats = new Set([
          ...(ch?.scenes ?? []).map((s) => s.id),
          ...(ch?.locations ?? []).flatMap((l) => l.encounters.map((e) => e.id)),
        ]);
        if (!ch || !beats.has(body.beatId)) {
          throw new ApiError(404, 'NOT_FOUND', 'That beat is not in this chapter.');
        }
        const done = new Set(ch.done.filter((id) => beats.has(id)));
        if (body.done) done.add(body.beatId);
        else done.delete(body.beatId);
        ch.done = [...done];
        const saved = await db.query<{ version: string }>(
          `UPDATE campaign_stories
              SET story = $2, version = version + 1, updated_by_profile_id = $3, updated_at = now()
            WHERE campaign_id = $1 AND version = $4 RETURNING version::text`,
          [campaignId, JSON.stringify(doc.data), a.profileId, row.version],
        );
        const v = saved.rows[0];
        if (v) {
          reply.header('cache-control', 'private, no-store');
          return {
            data: { story: doc.data, version: Number(v.version) },
            meta: { requestId: req.id },
          };
        }
      }
      throw new ApiError(
        409,
        ERROR_CODES.PRECONDITION_FAILED,
        'The story is being changed. Try again.',
      );
    },
  );

  app.post(
    '/api/campaigns/:campaignId/story/cards',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can send story cards.');
      if (a.status === 'archived') {
        throw new ApiError(409, 'INVALID_STATE', 'Unarchive the campaign first.');
      }
      const body = parse(SendStoryCardRequest, req.body, 'Write something to send.');
      const r = await db.query<{ id: string; created_at: Date }>(
        `INSERT INTO story_cards (campaign_id, kind, title, text, created_by_profile_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
        [campaignId, body.kind, body.title, body.text, a.profileId],
      );
      const row = r.rows[0];
      if (!row) throw new Error('story card insert returned nothing');
      // The sender has seen it already.
      await db.query(
        'INSERT INTO story_card_seen (card_id, profile_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [row.id, a.profileId],
      );
      reply.code(201);
      return {
        data: { id: row.id, ...body, at: row.created_at.toISOString() },
        meta: { requestId: req.id },
      };
    },
  );

  app.get(
    '/api/campaigns/:campaignId/story/cards',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      const rows = await db.query<{
        id: string;
        kind: 'chapter' | 'narration';
        title: string;
        text: string;
        created_at: Date;
      }>(
        `SELECT c.id, c.kind, c.title, c.text, c.created_at
           FROM story_cards c
          WHERE c.campaign_id = $1
            AND c.created_at > now() - make_interval(hours => $3)
            AND NOT EXISTS (SELECT 1 FROM story_card_seen s
                             WHERE s.card_id = c.id AND s.profile_id = $2)
          ORDER BY c.created_at DESC, c.id DESC LIMIT 5`,
        [campaignId, a.profileId, CARD_MAX_AGE_HOURS],
      );
      reply.header('cache-control', 'private, no-store');
      return {
        data: rows.rows.reverse().map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          text: r.text,
          at: r.created_at.toISOString(),
        })),
        meta: { requestId: req.id },
      };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/story/cards/seen',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      const body = parse(StoryCardsSeenRequest, req.body, 'That is not a list of cards.');
      // Only cards of this campaign; anyone else's ids change nothing.
      await db.query(
        `INSERT INTO story_card_seen (card_id, profile_id)
         SELECT id, $2 FROM story_cards WHERE campaign_id = $1 AND id = ANY($3::uuid[])
         ON CONFLICT DO NOTHING`,
        [campaignId, a.profileId, body.ids],
      );
      reply.code(204);
      return reply.send();
    },
  );

  app.post(
    '/api/campaigns/:campaignId/story/transition',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await accessOf(req, campaignId);
      if (!can(a, 'story.write')) throw forbidden('Only the DM can write the story.');
      if (!ai) {
        throw new ApiError(503, 'AI_UNAVAILABLE', 'The AI helper is not set up on this server.');
      }
      const body = parse(StoryTransitionRequest, req.body, 'Say where the story goes next.');
      if (!cap.take(campaignId)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          'This campaign has used today’s AI transitions. Try again tomorrow.',
        );
      }
      const r = await transition(ai, body);
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: { text: r.text }, meta: { requestId: req.id } };
    },
  );
}
