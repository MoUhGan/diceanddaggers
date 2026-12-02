import { checkBuild, deriveSheet, withHomebrew, type CharacterBuild } from '@vtt/game-engine';
import { asEngineHomebrew, loadHomebrew } from '../homebrew/homebrew-routes.js';
import {
  ActorSummary,
  ApplyBuildRequest,
  ImportCharacterRequest,
  CharacterSheet,
  CreateCharacterRequest,
  ERROR_CODES,
  ReviewCharacterRequest,
  UpdateCharacterRequest,
  type ActorListResponse,
  type CharacterListResponse,
  type CharacterResponse,
  type CharacterReadiness,
  type ReadinessRow,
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
import { noRevocations, type RevocationHub } from '../realtime/revocation-hub.js';
import type { CharacterFail, CharacterStore } from './character-store.js';
import { loadReadiness, type ReadinessRow as Row } from './eligibility.js';

/** The wire row (no role), with waiver details only for managers. */
const wireRow = (r: Row, withWaiver: boolean): ReadinessRow => ({
  profileId: r.profileId,
  displayName: r.displayName,
  selectedActor: r.selectedActor,
  ownCharacters: r.ownCharacters,
  eligible: r.eligible,
  blocker: r.blocker,
  viaWaiver: r.viaWaiver,
  waiver: withWaiver ? r.waiver : null,
});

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
  revocations: RevocationHub = noRevocations,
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

  // Readiness (T2.13, §8.0 C/F): managers and reviewers see every player; others see their
  // own row and only "who is ready" for the rest. Eligibility comes from the ONE shared rule.
  app.get(
    '/api/campaigns/:campaignId/character-readiness',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const access = await accessOf(req, campaignId);
      const { settings, rows } = await loadReadiness(db, campaignId);
      const players = rows.filter((r) => r.role === 'player');
      const rules = {
        completenessProfile: settings.characters.completenessProfile,
        requiredBeforePlay: settings.characters.requiredBeforePlay,
        approvalRequired: settings.characters.approvalRequired,
      };
      const manager = can(access, 'characters.manage_all') || can(access, 'characters.review');
      const data: CharacterReadiness = manager
        ? { view: 'manager', ...rules, players: players.map((r) => wireRow(r, true)) }
        : {
            view: 'member',
            ...rules,
            me: (() => {
              const mine = players.find((r) => r.profileId === access.profileId);
              return mine ? wireRow(mine, false) : null;
            })(),
            party: players
              .filter((r) => r.profileId !== access.profileId)
              .map((r) => ({ displayName: r.displayName, eligible: r.eligible })),
          };
      reply.header('cache-control', 'private, no-store');
      return { data, meta: { requestId: req.id } };
    },
  );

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
      if (r.statusChanged && r.entry.view === 'full') {
        revocations.playChanged(campaignId, [r.entry.sheet.ownerProfileId]);
      }
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  // Character builder (SRD 5.2.1, level 1): the server re-checks every choice and derives
  // every number itself, then saves through the normal update (ownership, If-Match, owner
  // locks and re-review rules all apply). The choices are kept as sheet_data.build.
  app.post(
    '/api/campaigns/:campaignId/actors/:actorId/build',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const actorId = uuidParam(req, 'actorId');
      const parsed = ApplyBuildRequest.safeParse(req.body);
      if (!parsed.success) throw invalidBody(parsed.error.issues);
      const build = parsed.data.build as CharacterBuild;
      const hb = asEngineHomebrew((await loadHomebrew(db, campaignId)).homebrew);
      const problems = withHomebrew(hb, () => checkBuild(build));
      if (problems.length > 0) refuse({ kind: 'invalid', details: problems });
      {
        const leveled = await db.query(
          `SELECT 1 FROM actors WHERE id = $1 AND campaign_id = $2
              AND jsonb_array_length(COALESCE(sheet_data->'levels', '[]'::jsonb)) > 0`,
          [actorId, campaignId],
        );
        if (leveled.rowCount) {
          throw new ApiError(
            409,
            'INVALID_STATE',
            'This character has already levelled up, so the level 1 builder is locked. Ask the DM to edit the sheet.',
          );
        }
      }
      const d = withHomebrew(hb, () => deriveSheet(build));
      const r = await characters.update(
        campaignId,
        requirePrincipal(req.principal).profileId,
        actorId,
        ifMatch(req),
        {
          level: 1,
          classLabel: d.classLabel,
          speciesLabel: d.speciesLabel,
          backgroundLabel: d.backgroundLabel,
          abilityScores: d.scores,
          hpMax: d.hpMax,
          hpCurrent: d.hpMax,
          tempHp: 0,
          armorClass: d.armorClass,
          speed: { walk: d.speed },
          size: d.size,
        },
        req.id,
        { build: parsed.data.build },
      );
      if (r.kind !== 'ok') refuse(r);
      if (r.statusChanged && r.entry.view === 'full') {
        revocations.playChanged(campaignId, [r.entry.sheet.ownerProfileId]);
      }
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
      if (r.entry.view === 'full') {
        revocations.playChanged(campaignId, [r.entry.sheet.ownerProfileId]);
      }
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
      const me = requirePrincipal(req.principal).profileId;
      const r = await characters.select(campaignId, me, uuidParam(req, 'actorId'), req.id);
      if (r.kind !== 'ok') refuse(r);
      revocations.playChanged(campaignId, [me]);
      reply.header('etag', `"${r.version}"`).header('cache-control', 'private, no-store');
      return { data: r.entry, meta: { requestId: req.id } };
    },
  );

  // The chosen character leaves the table (owner request 2026-12-02): a player for themself,
  // the DM side for any player. The character and its sheet stay; only the choice is cleared.
  app.post(
    '/api/campaigns/:campaignId/members/:profileId/leave-table',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const me = requirePrincipal(req.principal).profileId;
      const target = uuidParam(req, 'profileId');
      const r = await characters.leaveTable(campaignId, me, target, req.id);
      if (r.kind !== 'ok') refuse(r);
      revocations.playChanged(campaignId, [target]);
      reply.header('cache-control', 'private, no-store');
      return { data: { left: r.actorId !== null }, meta: { requestId: req.id } };
    },
  );

  // Bring a copy of one of my characters from another campaign (owner request 2026-11-18).
  app.post(
    '/api/campaigns/:campaignId/actors/import',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply): Promise<CharacterResponse> => {
      const campaignId = uuidParam(req, 'campaignId');
      const me = requirePrincipal(req.principal).profileId;
      const parsed = ImportCharacterRequest.safeParse(req.body);
      if (!parsed.success) throw invalidBody(parsed.error.issues);
      const r = await characters.importFrom(campaignId, me, parsed.data.sourceActorId, req.id);
      if (r.kind !== 'ok') refuse(r);
      const a = await accessOf(req, campaignId);
      const got = await characters.get(campaignId, a, r.actorId);
      if (got.kind !== 'ok') refuse(got);
      reply
        .code(201)
        .header('etag', `"${got.version}"`)
        .header('cache-control', 'private, no-store');
      return { data: got.entry, meta: { requestId: req.id } };
    },
  );

  // Delete a character for good (owner request 2026-11-18): its owner or the DM. If-Match.
  app.delete(
    '/api/campaigns/:campaignId/actors/:actorId',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const me = requirePrincipal(req.principal).profileId;
      const r = await characters.remove(
        campaignId,
        me,
        uuidParam(req, 'actorId'),
        ifMatch(req),
        req.id,
      );
      if (r.kind !== 'ok') refuse(r);
      // Post-commit: whoever was playing it loses play access until they choose another.
      if (r.wasSelected) revocations.playChanged(campaignId, [r.ownerProfileId]);
      return reply.code(204).send();
    },
  );
}
