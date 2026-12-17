import { ERROR_CODES, ForgeVoiceRequest, MirrorTurnRequest } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import {
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';
import { speakKeeper, type VoiceConfig } from '../story/forge-voice.js';
import { createDailyCap, type AiConfig } from '../story/story-ai.js';
import { mirrorTurn } from './magic-mirror.js';

/**
 * The Magic Mirror (owner request 2026-12-16), an optional character-builder guide:
 *
 *   POST …/actors/:actorId/mirror        { lines } → { say, choices, done, hero }
 *   POST …/actors/:actorId/mirror/voice  { text }  → { audio, starts, duration }
 *
 * Only the character's owner, or the DM side (characters.manage_all), and only for a player
 * character; anyone else gets 404. Nothing is saved: the player keeps the suggestion through
 * the normal character update and builder. The voice uses its own ElevenLabs voice id.
 */
const MIRROR_DAILY_LIMIT = 150; // turns per campaign per day (about seven per hero)
const VOICE_DAILY_LIMIT = 150;

export function registerMirrorRoutes(
  app: FastifyInstance,
  db: Queryable,
  ai: AiConfig | null,
  voice: VoiceConfig | null,
  turn: typeof mirrorTurn = mirrorTurn,
  speak: typeof speakKeeper = speakKeeper,
): void {
  const turnCap = createDailyCap(MIRROR_DAILY_LIMIT);
  const voiceCap = createDailyCap(VOICE_DAILY_LIMIT);
  const base = '/api/campaigns/:campaignId/actors/:actorId/mirror';

  async function guard(campaignId: string, actorId: string, profileId: string) {
    const a = await loadCampaignAccess(db, campaignId, profileId);
    if (!a) throw notFound();
    const row = (
      await db.query<{ owner_profile_id: string | null }>(
        `SELECT owner_profile_id FROM actors WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
        [actorId, campaignId],
      )
    ).rows[0];
    if (!row) throw notFound();
    if (row.owner_profile_id !== a.profileId && !can(a, 'characters.manage_all')) throw notFound();
  }

  app.post(base, { config: { access: { campaign: 'campaign.read' } } }, async (req, reply) => {
    const campaignId = uuidParam(req, 'campaignId');
    const actorId = uuidParam(req, 'actorId');
    await guard(campaignId, actorId, requirePrincipal(req.principal).profileId);
    if (!ai) throw new ApiError(503, 'AI_UNAVAILABLE', 'The Magic Mirror is not set up here.');
    const parsed = MirrorTurnRequest.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'The conversation is not valid.',
        {},
        validationDetails(parsed.error.issues),
      );
    }
    if (!turnCap.take(campaignId)) {
      throw new ApiError(429, ERROR_CODES.RATE_LIMITED, 'The Mirror is tired. Try again tomorrow.');
    }
    const r = await turn(ai, parsed.data.lines);
    if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
    if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
    reply.header('cache-control', 'private, no-store');
    return { data: r.turn, meta: { requestId: req.id } };
  });

  app.post(
    `${base}/voice`,
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      await guard(campaignId, actorId, requirePrincipal(req.principal).profileId);
      if (!voice) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'The Mirror has no voice set up.');
      const parsed = ForgeVoiceRequest.safeParse(req.body);
      if (!parsed.success)
        throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Nothing to say.');
      if (!voiceCap.take(campaignId)) {
        throw new ApiError(429, ERROR_CODES.RATE_LIMITED, 'The Mirror is hoarse for today.');
      }
      const r = await speak(voice, parsed.data.text);
      if (r.kind === 'unavailable') throw new ApiError(503, 'VOICE_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'VOICE_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: r.voice, meta: { requestId: req.id } };
    },
  );
}
