import type { FastifyInstance } from 'fastify';
import type { ChatListResponse } from '@vtt/shared';
import { uuidParam } from '../http/params.js';
import { requirePrincipal, type Queryable } from '../security/campaign-access.js';
import { listMessages } from './chat-commands.js';

/**
 * `GET /api/campaigns/:campaignId/chat` — MVP-2. The last 100 messages the caller may read,
 * newest first. Membership and the play gate are enforced by the route access declaration.
 */
export function registerChatRoutes(app: FastifyInstance, db: Queryable): void {
  app.get(
    '/api/campaigns/:campaignId/chat',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply): Promise<ChatListResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      reply.header('cache-control', 'private, no-store');
      const me = requirePrincipal(req.principal).profileId;
      return { data: await listMessages(db, campaignId, me), meta: { requestId: req.id } };
    },
  );
}
