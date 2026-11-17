import type { FastifyInstance } from 'fastify';
import type { RollListResponse } from '@vtt/shared';
import { uuidParam } from '../http/params.js';
import {
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { listRolls } from './roll-commands.js';

/**
 * `GET /api/campaigns/:campaignId/rolls` — MVP-1. The last 50 rolls the caller may read
 * (same rule as live fan-out), newest first, so the roll log survives reloads and restarts.
 * Behind the play gate like the snapshot.
 */
export function registerRollRoutes(app: FastifyInstance, db: Queryable): void {
  app.get(
    '/api/campaigns/:campaignId/rolls',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply): Promise<RollListResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const access = await loadCampaignAccess(
        db,
        campaignId,
        requirePrincipal(req.principal).profileId,
      );
      if (!access) throw notFound();
      reply.header('cache-control', 'private, no-store');
      return { data: await listRolls(db, campaignId, access), meta: { requestId: req.id } };
    },
  );
}
