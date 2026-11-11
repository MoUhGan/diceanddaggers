import type { FastifyInstance } from 'fastify';
import {
  CampaignListQuery,
  CampaignSummary,
  ERROR_CODES,
  type CampaignListResponse,
  type CampaignRole,
  type CampaignStatus,
} from '@vtt/shared';
import { ApiError } from '../http/api-error.js';

/**
 * `GET /api/campaigns` (API_CONTRACTS.md §5.1) — read-only dashboard list (T1.11).
 * Create/edit/archive/delete arrive with T1.12.
 *
 * Visibility: campaigns where the caller (from the verified token) is the owner or an
 * ACTIVE member, never soft-deleted ones. Nothing in the request can widen that set.
 */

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
};

export type ListPosition = { updatedMicros: string; id: string };

export interface CampaignStore {
  /** Up to `limit` rows strictly after `after`, newest first ((updated_at, id) DESC). */
  listForProfile(
    profileId: string,
    opts: { status?: CampaignStatus; limit: number; after: ListPosition | null },
  ): Promise<CampaignRow[]>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

const badRequest = () => new ApiError(400, ERROR_CODES.BAD_REQUEST, 'The request was not valid.');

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
    // Co-DM edit rights depend on explicit grants (T1.13/T1.16); default deny until then.
    canEdit: r.isOwner,
  });
}

export function registerCampaignRoutes(app: FastifyInstance, store: CampaignStore): void {
  app.get('/api/campaigns', async (req, reply): Promise<CampaignListResponse> => {
    const principal = req.principal;
    if (!principal) throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.');
    const q = CampaignListQuery.safeParse(req.query);
    if (!q.success) throw badRequest();
    const after = q.data.cursor ? decodeCursor(q.data.cursor) : null;
    if (q.data.cursor && !after) throw badRequest();

    // Fetch one extra row to know whether another page exists.
    const rows = await store.listForProfile(principal.profileId, {
      ...(q.data.status ? { status: q.data.status } : {}),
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
  });
}
