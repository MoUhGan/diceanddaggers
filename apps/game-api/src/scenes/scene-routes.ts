import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  CreateSceneRequest,
  ERROR_CODES,
  Scene,
  UpdateSceneRequest,
  type SceneListResponse,
} from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { UUID_RE, uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import {
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import type { SceneFail, SceneStore } from './scene-store.js';

/**
 * Scene REST (API_CONTRACTS.md §6.2–§6.3) — T2.26. Switching the ACTIVE scene is a live
 * command (`scene.activate`, T2.32), not an HTTP shortcut.
 */

function ifMatch(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  if (h === undefined) return null;
  const m = /^"([0-9]{1,15})"$/.exec(h.trim());
  if (!m?.[1])
    throw new ApiError(
      412,
      ERROR_CODES.PRECONDITION_FAILED,
      'This scene changed elsewhere. Reload and try again.',
    );
  return Number(m[1]);
}

function refuse(f: SceneFail): never {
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
    case 'stale':
      throw new ApiError(
        412,
        ERROR_CODES.PRECONDITION_FAILED,
        'This scene changed elsewhere. Reload and try again.',
      );
    case 'precondition_required':
      throw new ApiError(
        428,
        'PRECONDITION_REQUIRED',
        'Send If-Match with the version you are editing.',
      );
  }
}

export function registerSceneRoutes(app: FastifyInstance, store: SceneStore, db: Queryable): void {
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };

  app.get(
    '/api/campaigns/:campaignId/scenes',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply): Promise<SceneListResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const q = req.query as { includeArchived?: unknown };
      if (
        q.includeArchived !== undefined &&
        q.includeArchived !== 'true' &&
        q.includeArchived !== 'false'
      ) {
        throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'The request was not valid.');
      }
      const scenes = await store.list(
        campaignId,
        await accessOf(req, campaignId),
        q.includeArchived === 'true',
      );
      return { data: scenes.map((s) => Scene.parse(s)), meta: { requestId: reply.request.id } };
    },
  );

  app.post(
    '/api/campaigns/:campaignId/scenes',
    {
      config: {
        access: {
          campaign: 'scenes.manage',
          deniedAudit: { action: 'scene.create', targetType: 'scene' },
        },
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
      const parsed = CreateSceneRequest.safeParse(req.body ?? {});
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
        campaignId,
        requirePrincipal(req.principal).profileId,
        parsed.data,
        key.toLowerCase(),
      );
      switch (r.kind) {
        case 'ok':
          reply
            .code(201)
            .header('location', `/api/campaigns/${campaignId}/scenes/${r.scene.id}`)
            .header('etag', `"${r.scene.version}"`);
          if (r.replay) reply.header('idempotent-replayed', 'true');
          return { data: Scene.parse(r.scene), meta: { requestId: req.id } };
        case 'key_reused':
          throw new ApiError(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'This request key was already used for a different request.',
          );
        case 'in_progress':
          throw new ApiError(409, ERROR_CODES.CONFLICT, 'This request is still being processed.');
        default:
          return refuse(r);
      }
    },
  );

  app.get(
    '/api/campaigns/:campaignId/scenes/:sceneId',
    { config: { access: { campaign: 'campaign.read', play: true } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const scene = await store.get(
        campaignId,
        await accessOf(req, campaignId),
        uuidParam(req, 'sceneId'),
      );
      if (!scene) throw notFound();
      reply.header('etag', `"${scene.version}"`);
      return { data: Scene.parse(scene), meta: { requestId: req.id } };
    },
  );

  app.patch(
    '/api/campaigns/:campaignId/scenes/:sceneId',
    {
      config: {
        access: {
          campaign: 'scenes.manage',
          deniedAudit: { action: 'scene.update', targetType: 'scene', targetParam: 'sceneId' },
        },
      },
    },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const parsed = UpdateSceneRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(
          422,
          ERROR_CODES.VALIDATION_FAILED,
          'Some fields are not valid.',
          {},
          validationDetails(parsed.error.issues),
        );
      }
      const r = await store.update(
        campaignId,
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'sceneId'),
        ifMatch(req),
        parsed.data,
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('etag', `"${r.scene.version}"`);
      return { data: Scene.parse(r.scene), meta: { requestId: req.id } };
    },
  );

  app.delete(
    '/api/campaigns/:campaignId/scenes/:sceneId',
    {
      config: {
        access: {
          campaign: 'scenes.manage',
          deniedAudit: { action: 'scene.archive', targetType: 'scene', targetParam: 'sceneId' },
        },
      },
    },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await store.archive(
        campaignId,
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'sceneId'),
      );
      if (r.kind !== 'ok') refuse(r);
      return reply.code(204).send();
    },
  );
}
