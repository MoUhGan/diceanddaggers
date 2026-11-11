import {
  ActorSummary,
  CharacterSheet,
  CreateCharacterRequest,
  ERROR_CODES,
  ReviewCharacterRequest,
  UpdateCharacterRequest,
  type ActorListResponse,
  type CharacterListResponse,
  type CharacterResponse,
} from '@vtt/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../http/api-error.js';
import { UUID_RE, uuidParam } from '../http/params.js';
import { validationDetails } from '../http/validation.js';
import { can } from '../security/capabilities.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import type { CharacterFail, CharacterStore } from './character-store.js';

/**
 * Actor routes.
 * - `GET …/actors` (no `kind`): the T2.34 token-assignment picker — scene managers only;
 *   every non-retired actor as id/name/kind/owner, nothing more.
 * - Player characters (API_CONTRACTS.md §8.0, T2.05): `GET …/actors?kind=pc`,
 *   `POST …/actors`, `GET/PATCH …/actors/:actorId`. Any member may call them; the store
 *   decides full sheet vs summary and who may write.
 */

function ifMatch(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  if (h === undefined) return null;
  const m = /^"([0-9]{1,15})"$/.exec(h.trim());
  if (!m?.[1]) throw stale();
  return Number(m[1]);
}
const stale = () =>
  new ApiError(
    412,
    ERROR_CODES.PRECONDITION_FAILED,
    'This character changed elsewhere. Reload and try again.',
  );

function refuse(f: CharacterFail): never {
  switch (f.kind) {
    case 'not_found':
      throw notFound();
    case 'forbidden':
      throw forbidden(f.message);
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
      throw stale();
    case 'precondition_required':
      throw new ApiError(
        428,
        'PRECONDITION_REQUIRED',
        'Send If-Match with the version you are editing.',
      );
  }
}

const invalidBody = (issues: Parameters<typeof validationDetails>[0]) =>
  new ApiError(
    422,
    ERROR_CODES.VALIDATION_FAILED,
    'Some fields are not valid.',
    {},
    validationDetails(issues),
  );

export function registerActorRoutes(
  app: FastifyInstance,
  db: Queryable,
  characters?: CharacterStore,
): void {
  const accessOf = async (req: FastifyRequest, campaignId: string) => {
    const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
    if (!a) throw notFound();
    return a;
  };

  app.get(
    '/api/campaigns/:campaignId/actors',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<ActorListResponse | CharacterListResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const { kind } = req.query as { kind?: unknown };
      reply.header('cache-control', 'private, no-store');
      const access = await accessOf(req, campaignId);

      if (kind !== undefined) {
        if (kind !== 'pc' || !characters) {
          throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'The request was not valid.');
        }
        return { data: await characters.list(campaignId, access), meta: { requestId: req.id } };
      }

      // The token-assignment picker (T2.34): scene managers only.
      if (!can(access, 'scenes.manage')) throw forbidden();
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

  if (!characters) return;

  app.post(
    '/api/campaigns/:campaignId/actors',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !UUID_RE.test(key)) {
        throw new ApiError(
          400,
          ERROR_CODES.BAD_REQUEST,
          'An Idempotency-Key header (UUID) is required.',
        );
      }
      const parsed = CreateCharacterRequest.safeParse(req.body ?? {});
      if (!parsed.success) throw invalidBody(parsed.error.issues);
      const r = await characters.create(
        campaignId,
        requirePrincipal(req.principal).profileId,
        parsed.data,
        key.toLowerCase(),
        req.id,
      );
      switch (r.kind) {
        case 'ok':
          reply
            .code(201)
            .header('location', `/api/campaigns/${campaignId}/actors/${r.sheet.id}`)
            .header('etag', `"${r.sheet.version}"`)
            .header('cache-control', 'private, no-store');
          if (r.replay) reply.header('idempotent-replayed', 'true');
          return {
            data: { view: 'full', sheet: CharacterSheet.parse(r.sheet) },
            meta: { requestId: req.id },
          };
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
    '/api/campaigns/:campaignId/actors/:actorId',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await characters.get(
        campaignId,
        await accessOf(req, campaignId),
        uuidParam(req, 'actorId'),
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('cache-control', 'private, no-store');
      if (r.entry.view === 'full') reply.header('etag', `"${r.version}"`);
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  app.patch(
    '/api/campaigns/:campaignId/actors/:actorId',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const parsed = UpdateCharacterRequest.safeParse(req.body);
      if (!parsed.success) throw invalidBody(parsed.error.issues);
      const r = await characters.update(
        campaignId,
        requirePrincipal(req.principal).profileId,
        actorId,
        ifMatch(req),
        parsed.data.changes,
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  // Mark ready / submit for review (T2.10): owner only; validates the STORED sheet.
  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/submit',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await characters.submit(
        campaignId,
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'actorId'),
        ifMatch(req),
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  // Review a submitted character (T2.11): owner DM, or co-DM with characters.review.
  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/review',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const parsed = ReviewCharacterRequest.safeParse(req.body);
      if (!parsed.success) throw invalidBody(parsed.error.issues);
      const r = await characters.review(
        campaignId,
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'actorId'),
        parsed.data,
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  // Choose my character for play (T2.09): owner only, no body; never changes its status.
  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/select',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const r = await characters.select(
        campaignId,
        requirePrincipal(req.principal).profileId,
        uuidParam(req, 'actorId'),
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );
}
