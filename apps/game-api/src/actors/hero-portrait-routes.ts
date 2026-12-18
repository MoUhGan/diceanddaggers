import { ERROR_CODES, HeroPortraitRequest } from '@vtt/shared';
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
import { paintScene } from '../scenes/scene-helper.js';
import { createDailyCap, type AiConfig } from '../story/story-ai.js';

/**
 * Paint my hero (owner request 2026-12-18):
 *
 *   POST …/actors/:actorId/portrait/paint   { description } → { imageBase64, mimeType }
 *
 * Only the character's owner, or the DM side (characters.manage_all), and only for a player
 * character; anyone else gets 404. Nothing is saved here: the player keeps a picture by
 * uploading it as the character's portrait through the normal checked, private upload.
 * Each painting costs money on the server's AI account, so there are daily caps per person
 * and per campaign.
 */
export const HERO_PAINT_PERSON_DAILY = 8;
export const HERO_PAINT_CAMPAIGN_DAILY = 30;

/** The fixed art direction around the player's description. */
export function heroPaintPrompt(description: string): string {
  return [
    'A painted fantasy role-playing game character portrait, head and shoulders to waist,',
    'the figure centred and facing the viewer, dramatic warm lighting, rich detailed',
    'painterly style, softly blurred atmospheric background.',
    `The character: ${description}`,
    'One character only. No text, no letters, no logos, no border or frame, no watermark.',
  ].join(' ');
}

export function registerHeroPortraitRoutes(
  app: FastifyInstance,
  db: Queryable,
  ai: (AiConfig & { imageModel?: string }) | null,
  painter: typeof paintScene = paintScene,
): void {
  const personCap = createDailyCap(HERO_PAINT_PERSON_DAILY);
  const campaignCap = createDailyCap(HERO_PAINT_CAMPAIGN_DAILY);

  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/portrait/paint',
    { config: { access: { campaign: 'campaign.read' } }, bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      const row = (
        await db.query<{ owner_profile_id: string | null; creation_status: string }>(
          `SELECT owner_profile_id, creation_status FROM actors
            WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
          [actorId, campaignId],
        )
      ).rows[0];
      if (!row) throw notFound();
      if (row.owner_profile_id !== a.profileId && !can(a, 'characters.manage_all')) {
        throw notFound();
      }
      if (a.status === 'archived') {
        throw new ApiError(409, 'INVALID_STATE', 'This campaign is archived.');
      }
      if (row.creation_status === 'retired' || row.creation_status === 'rejected') {
        throw new ApiError(409, 'INVALID_STATE', 'This character can no longer change.');
      }
      if (!ai) {
        throw new ApiError(503, 'AI_UNAVAILABLE', 'Hero painting is not set up on this server.');
      }
      const parsed = HeroPortraitRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Describe your hero in up to 1000 characters.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      if (!personCap.take(`${campaignId}:${a.profileId}`)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          `That is ${HERO_PAINT_PERSON_DAILY} paintings for you today. Try again tomorrow.`,
        );
      }
      if (!campaignCap.take(campaignId)) {
        throw new ApiError(
          429,
          ERROR_CODES.RATE_LIMITED,
          'Your party has used today’s paintings. Try again tomorrow.',
        );
      }
      const r = await painter(ai, heroPaintPrompt(parsed.data.description), fetch, {
        size: '1024x1024',
        quality: 'medium',
        format: 'jpeg',
      });
      if (r.kind === 'unavailable') throw new ApiError(503, 'AI_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'AI_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return {
        data: { imageBase64: r.pngBase64, mimeType: 'image/jpeg' as const },
        meta: { requestId: req.id },
      };
    },
  );
}
