import type { FastifyInstance } from 'fastify';
import { ERROR_CODES, Snapshot, type SnapshotResponse } from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { UUID_RE, uuidParam } from '../http/params.js';
import { notFound, requirePrincipal } from '../security/campaign-access.js';
import type { SnapshotStore } from './snapshot-store.js';

/**
 * `GET /api/campaigns/:campaignId/snapshot[?sceneId=]` (API_CONTRACTS.md §6.1) — T2.31.
 *
 * The authoritative resync read for first load, reconnect, restart and weeks-later resume.
 * Only `sceneId` is accepted: no client-supplied role, view or visibility override exists.
 * `Cache-Control: private, no-store` — snapshots must never sit in a shared cache.
 */
export function registerSnapshotRoutes(app: FastifyInstance, store: SnapshotStore): void {
  app.get(
    '/api/campaigns/:campaignId/snapshot',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply): Promise<SnapshotResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const q = (req.query ?? {}) as Record<string, unknown>;
      const extra = Object.keys(q).filter((k) => k !== 'sceneId');
      const sceneId = q.sceneId;
      if (
        extra.length > 0 ||
        (sceneId !== undefined && (typeof sceneId !== 'string' || !UUID_RE.test(sceneId)))
      ) {
        throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'The request was not valid.');
      }
      reply.header('cache-control', 'private, no-store');
      const r = await store.load(
        campaignId,
        requirePrincipal(req.principal).profileId,
        typeof sceneId === 'string' ? sceneId.toLowerCase() : null,
      );
      if (r.kind !== 'ok') throw notFound();
      return { data: Snapshot.parse(r.snapshot), meta: { requestId: req.id } };
    },
  );
}
