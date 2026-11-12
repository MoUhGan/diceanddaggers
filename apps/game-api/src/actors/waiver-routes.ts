import { CreateWaiverRequest, ERROR_CODES, type WaiverListResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import { notFound, requirePrincipal } from '../security/campaign-access.js';
import { noRevocations, type RevocationHub } from '../realtime/revocation-hub.js';
import type { WaiverFail, WaiverStore } from './waiver-store.js';

/**
 * Waiver routes (T2.12, API_CONTRACTS.md §8.0 C). The campaign owner only — enforced by the
 * shared policy layer (`characters.waive`, denials audited) before these run. `GET` is a
 * T2.12 addition so the DM can see what to revoke.
 */

function refuse(f: WaiverFail): never {
  switch (f.kind) {
    case 'not_found':
      throw notFound();
    case 'invalid_state':
      throw new ApiError(409, 'INVALID_STATE', f.message);
    case 'invalid':
      throw new ApiError(
        422,
        ERROR_CODES.VALIDATION_FAILED,
        'Some fields are not valid.',
        {},
        f.details,
      );
  }
}

export function registerWaiverRoutes(
  app: FastifyInstance,
  store: WaiverStore,
  revocations: RevocationHub = noRevocations,
): void {
  app.get(
    '/api/campaigns/:campaignId/waivers',
    { config: { access: { campaign: 'characters.waive' } } },
    async (req, reply): Promise<WaiverListResponse> => {
      reply.header('cache-control', 'private, no-store');
      return { data: await store.list(uuidParam(req, 'campaignId')), meta: { requestId: req.id } };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/waivers',
    {
      config: {
        access: {
          campaign: 'characters.waive',
          deniedAudit: { action: 'waiver.create', targetType: 'character_waiver' },
        },
      },
    },
    async (req, reply) => {
      const parsed = CreateWaiverRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const r = await store.create(
        uuidParam(req, 'campaignId'),
        requirePrincipal(req.principal).profileId,
        parsed.data,
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      reply.code(201).header('cache-control', 'private, no-store');
      return { data: r.waiver, meta: { requestId: req.id } };
    },
  );

  app.delete(
    '/api/campaigns/:campaignId/waivers/:waiverId',
    {
      config: {
        access: {
          campaign: 'characters.waive',
          deniedAudit: {
            action: 'waiver.revoke',
            targetType: 'character_waiver',
            targetParam: 'waiverId',
          },
        },
      },
    },
    async (req, reply) => {
      const r = await store.revoke(
        uuidParam(req, 'campaignId'),
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'waiverId'),
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      // The player may have just lost the right to play: re-check their live connection.
      if (r.profileId) revocations.playChanged(uuidParam(req, 'campaignId'), [r.profileId]);
      return reply.code(204).send();
    },
  );
}
