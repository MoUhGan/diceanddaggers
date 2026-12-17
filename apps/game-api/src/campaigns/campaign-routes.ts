import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CampaignDetail,
  CampaignListQuery,
  CampaignSummary,
  CreateCampaignRequest,
  ERROR_CODES,
  UpdateCampaignRequest,
  type CampaignListResponse,
  type CampaignRole,
  type CampaignSettings,
  type CampaignStatus,
  type CreateCampaignBody,
  type UpdateCampaignBody,
} from '@vtt/shared';
import type { z } from 'zod';
import { ApiError } from '../http/api-error.js';
import { noRevocations, type RevocationHub } from '../realtime/revocation-hub.js';
import { requirePrincipal, notFound } from '../security/campaign-access.js';
import { UUID_RE, uuidParam } from '../http/params.js';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { validationDetails } from '../http/validation.js';

/**
 * Campaign REST (API_CONTRACTS.md §5.1–§5.5): list (T1.11) and lifecycle (T1.12).
 *
 * Identity comes only from the verified token. Visibility: owner or ACTIVE member; a
 * campaign the caller cannot see is `404` (existence is not revealed); a member who may
 * see it but not change it gets `403`. Owner-only: edit, archive, delete, restore.
 */

// ---------------------------------------------------------------------------
// Store contract
// ---------------------------------------------------------------------------

export type CampaignRow = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  rulesetId: string | null;
  updatedAt: Date;
  /** Keyset position: `updated_at` in whole microseconds (exact, unlike a JS Date). */
  updatedMicros: string;
  myRole: CampaignRole;
  isOwner: boolean;
  deletedAt: Date | null;
};

/** The caller's view of one live campaign. */
export type CampaignRecord = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  rulesetId: string | null;
  settings: CampaignSettings;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  /** A player's private character library (not a real table). */
  isLibrary: boolean;
  myRole: CampaignRole;
  isOwner: boolean;
  /** The caller's resolved standing; projections ask `can(access, …)`. */
  access: CampaignAccess;
};

export type ListPosition = { updatedMicros: string; id: string };
export type IdempotencyScope = { routeKey: string; key: string; requestHash: string };

export type CreateResult =
  | { kind: 'created'; record: CampaignRecord }
  | { kind: 'replay'; status: number; body: unknown }
  | { kind: 'key_reused' }
  | { kind: 'in_progress' }
  | { kind: 'invalid_ruleset' }
  | { kind: 'email_unverified' };

type Refusal =
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'stale' }
  | { kind: 'invalid_state'; message: string };

export type UpdateResult =
  { kind: 'ok'; record: CampaignRecord } | Refusal | { kind: 'invalid_ruleset' };
export type DeleteResult = { kind: 'ok' } | Refusal;
export type RestoreResult = { kind: 'ok'; record: CampaignRecord } | Refusal;

export interface CampaignStore {
  listForProfile(
    profileId: string,
    opts: {
      status?: CampaignStatus;
      view: 'current' | 'deleted';
      limit: number;
      after: ListPosition | null;
    },
  ): Promise<CampaignRow[]>;
  getForMember(campaignId: string, profileId: string): Promise<CampaignRecord | null>;
  create(
    profileId: string,
    body: CreateCampaignBody,
    idem: IdempotencyScope,
    requestId: string,
  ): Promise<CreateResult>;
  update(
    campaignId: string,
    profileId: string,
    expectedVersion: number,
    changes: UpdateCampaignBody,
    requestId: string,
  ): Promise<UpdateResult>;
  softDelete(
    campaignId: string,
    profileId: string,
    expectedVersion: number | null,
    requestId: string,
  ): Promise<DeleteResult>;
  restore(campaignId: string, profileId: string, requestId: string): Promise<RestoreResult>;
  /**
   * Soft-deletes (restorable) the caller's own drafts that were started on New campaign and
   * then left: still named NEW_CAMPAIGN_NAME, no story, nobody else in them, no characters,
   * scenes or invites, older than a minute. Returns how many.
   */
  clearUntouchedDrafts?(profileId: string, requestId: string): Promise<number>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Opaque cursor = base64url(JSON [micros, id]). It is not signed: every page re-applies
 * the caller's membership filter, so a forged cursor can only move the position within
 * campaigns the caller may already see (API_CONTRACTS.md §2.4 scope check).
 */
export function encodeCursor(p: ListPosition): string {
  return Buffer.from(JSON.stringify([p.updatedMicros, p.id])).toString('base64url');
}

export function decodeCursor(cursor: string): ListPosition | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      typeof v[0] === 'string' &&
      /^[0-9]{1,20}$/.test(v[0]) &&
      typeof v[1] === 'string' &&
      UUID_RE.test(v[1])
    ) {
      return { updatedMicros: v[0], id: v[1].toLowerCase() };
    }
  } catch {
    // fall through
  }
  return null;
}

/** Stable JSON (sorted keys) so equal bodies hash equally regardless of key order. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonicalJson(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export function toSummary(r: CampaignRow): CampaignSummary {
  return CampaignSummary.parse({
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    rulesetId: r.rulesetId,
    updatedAt: r.updatedAt.toISOString(),
    myRole: r.myRole,
    isOwner: r.isOwner,
    // Rename, archive, delete and settings are owner-only (AUTH §5.2 matrix); no grant changes that.
    canEdit: can({ isOwner: r.isOwner, role: r.myRole, permissions: {} }, 'campaign.update'),
    deletedAt: r.deletedAt ? r.deletedAt.toISOString() : null,
  });
}

export function toDetail(r: CampaignRecord): CampaignDetail {
  return CampaignDetail.parse({
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    rulesetId: r.rulesetId,
    settings: r.settings,
    myRole: r.myRole,
    isOwner: r.isOwner,
    canEdit: can(r.access, 'campaign.update'),
    canInvite: can(r.access, 'invites.manage'),
    canManageScenes: can(r.access, 'scenes.manage'),
    canReviewCharacters: can(r.access, 'characters.review'),
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null,
    isLibrary: r.isLibrary,
  });
}

const badRequest = (message = 'The request was not valid.') =>
  new ApiError(400, ERROR_CODES.BAD_REQUEST, message);
const forbidden = () =>
  new ApiError(403, ERROR_CODES.FORBIDDEN, 'Only the campaign owner can do that.');
const stale = () =>
  new ApiError(
    412,
    ERROR_CODES.PRECONDITION_FAILED,
    'This campaign changed elsewhere. Reload and try again.',
  );

function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw new ApiError(
      422,
      ERROR_CODES.VALIDATION_FAILED,
      'Some fields are not valid.',
      {},
      validationDetails(r.error.issues),
    );
  }
  return r.data;
}

/** `If-Match: "<version>"` → number; `null` if absent; throws 412 if malformed. */
function ifMatchVersion(req: FastifyRequest): number | null {
  const h = req.headers['if-match'];
  if (h === undefined) return null;
  const m = /^"([0-9]{1,15})"$/.exec(h.trim());
  if (!m?.[1]) throw stale();
  return Number(m[1]);
}

function refuse(r: Refusal): never {
  switch (r.kind) {
    case 'not_found':
      throw notFound();
    case 'forbidden':
      throw forbidden();
    case 'stale':
      throw stale();
    case 'invalid_state':
      throw new ApiError(409, 'INVALID_STATE', r.message);
  }
}

const invalidRuleset = () =>
  new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Some fields are not valid.', {}, [
    { field: 'rulesetId', message: 'Unknown ruleset.' },
  ]);

function sendDetail(reply: FastifyReply, record: CampaignRecord, status = 200) {
  reply.code(status).header('etag', `"${record.version}"`);
  return { data: toDetail(record), meta: { requestId: reply.request.id } };
}

const CREATE_ROUTE_KEY = 'POST /api/campaigns';

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerCampaignRoutes(
  app: FastifyInstance,
  store: CampaignStore,
  revocations: RevocationHub = noRevocations,
): void {
  app.get(
    '/api/campaigns',
    { config: { access: 'account' } },
    async (req, reply): Promise<CampaignListResponse> => {
      const { profileId } = requirePrincipal(req.principal);
      const q = CampaignListQuery.safeParse(req.query);
      if (!q.success) throw badRequest();
      const after = q.data.cursor ? decodeCursor(q.data.cursor) : null;
      if (q.data.cursor && !after) throw badRequest();

      // Fetch one extra row to know whether another page exists.
      const rows = await store.listForProfile(profileId, {
        ...(q.data.status ? { status: q.data.status } : {}),
        view: q.data.view,
        limit: q.data.limit + 1,
        after,
      });
      const page = rows.slice(0, q.data.limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > q.data.limit && last
          ? encodeCursor({ updatedMicros: last.updatedMicros, id: last.id })
          : null;
      return {
        data: page.map(toSummary),
        page: { limit: q.data.limit, nextCursor },
        meta: { requestId: reply.request.id },
      };
    },
  );

  app.post('/api/campaigns', { config: { access: 'account' } }, async (req, reply) => {
    const { profileId } = requirePrincipal(req.principal);
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !UUID_RE.test(key)) {
      throw badRequest('An Idempotency-Key header (UUID) is required.');
    }
    const body = parseBody(CreateCampaignRequest, req.body);
    // Starting a new one clears the ones that were started and left (owner request 2026-11-24).
    if (store.clearUntouchedDrafts) await store.clearUntouchedDrafts(profileId, req.id);
    const requestHash = createHash('sha256').update(canonicalJson(body)).digest('hex');
    const result = await store.create(
      profileId,
      body,
      { routeKey: CREATE_ROUTE_KEY, key: key.toLowerCase(), requestHash },
      req.id,
    );
    switch (result.kind) {
      case 'created':
        reply.header('location', `/api/campaigns/${result.record.id}`);
        return sendDetail(reply, result.record, 201);
      case 'replay': {
        const stored = result.body as { data: { id: string; version: number } };
        reply
          .code(result.status)
          .header('location', `/api/campaigns/${stored.data.id}`)
          .header('etag', `"${stored.data.version}"`)
          .header('idempotent-replayed', 'true');
        return { data: stored.data, meta: { requestId: req.id } };
      }
      case 'key_reused':
        throw new ApiError(
          422,
          'IDEMPOTENCY_KEY_REUSED',
          'This request key was already used for a different request.',
        );
      case 'in_progress':
        throw new ApiError(409, ERROR_CODES.CONFLICT, 'This request is still being processed.');
      case 'invalid_ruleset':
        throw invalidRuleset();
      case 'email_unverified':
        throw new ApiError(
          403,
          'EMAIL_NOT_VERIFIED',
          'Confirm your email address before creating a campaign.',
        );
    }
  });

  app.get(
    '/api/campaigns/:campaignId',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const record = await store.getForMember(uuidParam(req, 'campaignId'), profileId);
      if (!record) throw notFound();
      return sendDetail(reply, record);
    },
  );

  app.patch(
    '/api/campaigns/:campaignId',
    {
      config: {
        access: {
          campaign: 'campaign.update',
          deniedAudit: { action: 'campaign.update', targetType: 'campaign' },
        },
      },
    },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const campaignId = uuidParam(req, 'campaignId');
      const changes = parseBody(UpdateCampaignRequest, req.body);
      const expected = ifMatchVersion(req);
      if (expected === null) {
        // Visibility first: never tell a non-member that If-Match is what's missing.
        const visible = await store.getForMember(campaignId, profileId);
        if (!visible) throw notFound();
        if (!can(visible.access, 'campaign.update')) throw forbidden();
        throw new ApiError(
          428,
          'PRECONDITION_REQUIRED',
          'Send If-Match with the version you are editing.',
        );
      }
      const result = await store.update(campaignId, profileId, expected, changes, req.id);
      if (result.kind === 'ok') {
        // Post-commit: archiving makes the campaign read-only for everyone in it.
        if (changes.status === 'archived')
          revocations.campaignClosed(campaignId, 'campaign_archived');
        return sendDetail(reply, result.record);
      }
      if (result.kind === 'invalid_ruleset') throw invalidRuleset();
      return refuse(result);
    },
  );

  app.delete(
    '/api/campaigns/:campaignId',
    {
      config: {
        access: {
          campaign: 'campaign.delete',
          deniedAudit: { action: 'campaign.delete', targetType: 'campaign' },
        },
      },
    },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const campaignId = uuidParam(req, 'campaignId');
      const result = await store.softDelete(campaignId, profileId, ifMatchVersion(req), req.id);
      if (result.kind !== 'ok') refuse(result);
      revocations.campaignClosed(campaignId, 'campaign_deleted'); // post-commit
      return reply.code(204).send();
    },
  );

  app.post(
    '/api/campaigns/:campaignId/restore',
    { config: { access: 'account' } },
    async (req, reply) => {
      const { profileId } = requirePrincipal(req.principal);
      const result = await store.restore(uuidParam(req, 'campaignId'), profileId, req.id);
      if (result.kind !== 'ok') refuse(result);
      return sendDetail(reply, result.record);
    },
  );
}
