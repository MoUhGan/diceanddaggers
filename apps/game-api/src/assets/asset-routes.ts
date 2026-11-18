import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  AssetAccess,
  AssetSummary,
  ConfirmUploadRequest,
  ERROR_CODES,
  UploadIntentRequest,
  UploadIntentResponse,
  type AssetListResponse,
} from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { UUID_RE, uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can, type CampaignAccess } from '../security/capabilities.js';
import type { AssetService } from './asset-service.js';

/**
 * Private asset routes (API_CONTRACTS.md §7) — T2.25. The route layer has already
 * required the declared capability (T1.16); the service re-checks inside its
 * transactions and applies the linked-resource read rule.
 */

const KINDS = new Set(['map', 'token', 'portrait', 'handout', 'prop', 'other']);

async function accessOf(
  db: Queryable,
  req: FastifyRequest,
  campaignId: string,
): Promise<CampaignAccess> {
  const p = requirePrincipal(req.principal);
  const a = await loadCampaignAccess(db, campaignId, p.profileId);
  if (!a) throw notFound();
  return a;
}

const invalid = (issues: Parameters<typeof validationDetails>[0]) =>
  new ApiError(
    422,
    ERROR_CODES.VALIDATION_FAILED,
    'Some fields are not valid.',
    {},
    validationDetails(issues),
  );

export function registerAssetRoutes(
  app: FastifyInstance,
  service: AssetService,
  db: Queryable,
): void {
  app.get(
    '/api/campaigns/:campaignId/assets',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply): Promise<AssetListResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const kind = (req.query as { kind?: unknown }).kind;
      if (kind !== undefined && (typeof kind !== 'string' || !KINDS.has(kind))) {
        throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'The request was not valid.');
      }
      const data = await service.list(campaignId, await accessOf(db, req, campaignId), kind);
      return {
        data: data.map((a) => AssetSummary.parse(a)),
        meta: { requestId: reply.request.id },
      };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/assets/upload-intent',
    {
      config: {
        // Members: a character-sheet PDF is authorized per character by the service;
        // every other upload still needs assets.manage (checked below, denials audited).
        access: { campaign: 'campaign.read' },
      },
    },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !UUID_RE.test(key)) {
        throw new ApiError(
          400,
          ERROR_CODES.BAD_REQUEST,
          'An Idempotency-Key header (UUID) is required.',
        );
      }
      const parsed = UploadIntentRequest.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      const who = await accessOf(db, req, campaignId);
      const forCharacter =
        parsed.data.intendedUse.type === 'characterSheet' ||
        parsed.data.intendedUse.type === 'characterPortrait';
      if (!forCharacter && !can(who, 'assets.manage')) {
        await db.query(
          `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
           VALUES ($1, $2, 'asset.upload', 'asset', $4, 'denied', $3, '{}')`,
          [who.profileId, campaignId, req.id, campaignId],
        );
        throw forbidden();
      }
      const r = await service.createIntent(campaignId, who, parsed.data, key.toLowerCase());
      switch (r.kind) {
        case 'ok':
          // The upload URL is a bearer capability: never cached, never logged.
          reply.code(201).header('cache-control', 'no-store');
          return {
            data: UploadIntentResponse.parse({
              uploadId: r.uploadId,
              method: 'PUT',
              uploadUrl: r.url,
              headers: r.headers,
              expiresAt: r.expiresAt.toISOString(),
            }),
            meta: { requestId: req.id },
          };
        case 'key_reused':
          throw new ApiError(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'This request key was already used for a different upload.',
          );
        case 'already_confirmed':
          throw new ApiError(409, ERROR_CODES.CONFLICT, 'This upload was already completed.');
        case 'quota':
          throw new ApiError(409, 'QUOTA_EXCEEDED', r.message);
        case 'invalid_state':
          throw new ApiError(409, 'INVALID_STATE', r.message);
        case 'not_found':
          throw notFound();
      }
    },
  );

  app.post(
    '/api/campaigns/:campaignId/assets/confirm',
    // Only the person who created the upload can confirm it (checked by the service).
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const parsed = ConfirmUploadRequest.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      const r = await service.confirm(
        campaignId,
        await accessOf(db, req, campaignId),
        parsed.data.uploadId,
      );
      switch (r.kind) {
        case 'ok':
          reply.code(r.replay ? 200 : 201);
          return { data: AssetSummary.parse(r.asset), meta: { requestId: req.id } };
        case 'rejected':
          throw new ApiError(422, 'UPLOAD_REJECTED', r.message);
        case 'invalid_state':
          throw new ApiError(409, 'INVALID_STATE', r.message);
        case 'not_found':
          throw notFound();
      }
    },
  );

  app.get(
    '/api/campaigns/:campaignId/assets/:assetId/access',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await service.access(
        campaignId,
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'assetId'),
      );
      if (r.kind !== 'ok') throw notFound(); // invisible and nonexistent look the same
      reply.header('cache-control', 'private, no-store');
      return {
        data: AssetAccess.parse({ url: r.url, expiresAt: r.expiresAt.toISOString() }),
        meta: { requestId: req.id },
      };
    },
  );

  app.delete(
    '/api/campaigns/:campaignId/assets/:assetId',
    {
      config: {
        access: {
          campaign: 'assets.manage',
          deniedAudit: { action: 'asset.delete', targetType: 'asset', targetParam: 'assetId' },
        },
      },
    },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await service.softDelete(
        campaignId,
        await accessOf(db, req, campaignId),
        uuidParam(req, 'assetId'),
      );
      if (r.kind === 'in_use')
        throw new ApiError(409, 'ASSET_IN_USE', 'This image is still used by a scene or object.');
      if (r.kind === 'not_found') throw notFound();
      if (r.kind === 'invalid_state') throw new ApiError(409, 'INVALID_STATE', r.message);
      return reply.code(204).send();
    },
  );

  // A character's uploaded sheet PDF. No play gate: a player may need it while still
  // preparing their character in the lobby. Invisible = not found.
  app.get(
    '/api/campaigns/:campaignId/actors/:actorId/sheet-pdf',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const r = await service.sheetPdfAccess(
        campaignId,
        requirePrincipal(req.principal).profileId,
        actorId,
      );
      if (r.kind !== 'ok') throw notFound();
      reply.header('cache-control', 'no-store');
      return {
        data: AssetAccess.parse({ url: r.url, expiresAt: r.expiresAt.toISOString() }),
        meta: { requestId: req.id },
      };
    },
  );
  app.delete(
    '/api/campaigns/:campaignId/actors/:actorId/sheet-pdf',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const r = await service.removeSheetPdf(
        campaignId,
        requirePrincipal(req.principal).profileId,
        actorId,
      );
      if (r.kind !== 'ok') throw notFound();
      reply.code(204);
      return null;
    },
  );
}
