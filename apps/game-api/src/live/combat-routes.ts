import type { FastifyInstance } from 'fastify';
import type { CombatResponse } from '@vtt/shared';
import { uuidParam } from '../http/params.js';
import {
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { loadCombat, projectCombat } from './combat-commands.js';

/** `GET /api/campaigns/:campaignId/combat` — MVP-3. The running combat as the caller may see it. */
export function registerCombatRoutes(app: FastifyInstance, db: Queryable): void {
  app.get(
    '/api/campaigns/:campaignId/combat',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply): Promise<CombatResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const access = await loadCampaignAccess(
        db,
        campaignId,
        requirePrincipal(req.principal).profileId,
      );
      if (!access) throw notFound();
      reply.header('cache-control', 'private, no-store');
      const c = await loadCombat(db, campaignId);
      return { data: c ? projectCombat(c, access) : null, meta: { requestId: req.id } };
    },
  );
}
