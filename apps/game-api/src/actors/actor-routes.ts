import { ActorSummary, type ActorListResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { uuidParam } from '../http/params.js';
import type { Queryable } from '../security/campaign-access.js';

/**
 * `GET /api/campaigns/:campaignId/actors` — T2.34. Who a token can be assigned to:
 * the campaign's non-retired actors with their owner's display name. Scene managers only
 * (enforced by the shared policy layer before this runs). Same-campaign rows only.
 */
export function registerActorRoutes(app: FastifyInstance, db: Queryable): void {
  app.get(
    '/api/campaigns/:campaignId/actors',
    { config: { access: { campaign: 'scenes.manage' } } },
    async (req, reply): Promise<ActorListResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await db.query<{
        id: string;
        name: string;
        kind: ActorSummary['kind'];
        owner_profile_id: string | null;
        owner_display_name: string | null;
      }>(
        `SELECT a.id, a.name, a.kind, a.owner_profile_id, p.display_name AS owner_display_name
           FROM actors a LEFT JOIN profiles p ON p.id = a.owner_profile_id
          WHERE a.campaign_id = $1 AND a.creation_status IS DISTINCT FROM 'retired'
          ORDER BY a.kind, lower(a.name), a.id
          LIMIT 500`,
        [campaignId],
      );
      reply.header('cache-control', 'private, no-store');
      return {
        data: r.rows.map((a) =>
          ActorSummary.parse({
            id: a.id,
            name: a.name,
            kind: a.kind,
            ownerProfileId: a.owner_profile_id,
            ownerDisplayName: a.owner_display_name,
          }),
        ),
        meta: { requestId: req.id },
      };
    },
  );
}
