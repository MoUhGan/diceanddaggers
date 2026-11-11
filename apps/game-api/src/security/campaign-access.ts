import { ERROR_CODES, type CampaignRole, type CampaignStatus } from '@vtt/shared';
import type pg from 'pg';
import { ApiError } from '../http/api-error.js';
import { can, type CampaignAccess, type Capability } from './capabilities.js';
import type { Principal } from './game-access.js';

/**
 * Campaign access resolution (AUTH_AND_PERMISSIONS.md §7) — the ONE place that decides
 * who a caller is inside a campaign. Error rules:
 *
 * - 401: no verified principal.
 * - 404: unknown, malformed or soft-deleted campaign, or the caller is not its owner and
 *   has no ACTIVE membership. Indistinguishable on purpose.
 * - 403: a visible campaign, but the caller lacks the capability.
 */

export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

/** `FOR SHARE` stops the campaign being deleted mid-request; `FOR UPDATE` serializes writers. */
export type CampaignLock = 'none' | 'share' | 'update';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = {
  status: CampaignStatus;
  owner_profile_id: string;
  role: CampaignRole | null;
  is_active: boolean | null;
  permissions: unknown;
};

/** Build access from an already-fetched row (shared by stores that join more data). */
export function accessFromRow(
  campaignId: string,
  profileId: string,
  r: {
    status: CampaignStatus;
    ownerProfileId: string;
    role: CampaignRole | null;
    isActive: boolean | null;
    permissions: unknown;
  },
): CampaignAccess | null {
  const isOwner = r.ownerProfileId === profileId;
  if (!isOwner && !(r.role && r.isActive)) return null;
  return {
    campaignId,
    profileId,
    status: r.status,
    isOwner,
    role: isOwner ? 'dm' : (r.role as CampaignRole),
    permissions: isOwner ? {} : r.permissions,
  };
}

/** The caller's standing in a LIVE campaign, or null (→ 404). */
export async function loadCampaignAccess(
  db: Queryable,
  campaignId: string,
  profileId: string,
  lock: CampaignLock = 'none',
): Promise<CampaignAccess | null> {
  if (!UUID_RE.test(campaignId)) return null;
  const clause = lock === 'update' ? 'FOR UPDATE OF c' : lock === 'share' ? 'FOR SHARE OF c' : '';
  const r = await db.query<Row>(
    `SELECT c.status, c.owner_profile_id, m.role, m.is_active, m.permissions
       FROM campaigns c
       LEFT JOIN campaign_members m ON m.campaign_id = c.id AND m.profile_id = $2
      WHERE c.id = $1 AND c.deleted_at IS NULL
      ${clause}`,
    [campaignId, profileId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return accessFromRow(campaignId, profileId, {
    status: row.status,
    ownerProfileId: row.owner_profile_id,
    role: row.role,
    isActive: row.is_active,
    permissions: row.permissions,
  });
}

export const notFound = () => new ApiError(404, ERROR_CODES.NOT_FOUND, 'Not found.');
export const forbidden = (message = 'You cannot perform this action.') =>
  new ApiError(403, ERROR_CODES.FORBIDDEN, message);

export function requirePrincipal(principal: Principal | null | undefined): Principal {
  if (!principal) throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.');
  return principal;
}

/** Throw 403 unless the resolved access has the capability. */
export function requireCapability(
  access: CampaignAccess,
  capability: Capability,
  message?: string,
): void {
  if (!can(access, capability)) throw forbidden(message);
}

/**
 * Resolve access and require a capability in one step: 401 → 404 → 403, default deny.
 * Mutating stores call `loadCampaignAccess` + `can` inside their own transaction instead,
 * so they can record denied attempts in the audit log before answering.
 */
export async function requireCampaignAccess(
  db: Queryable,
  principal: Principal | null | undefined,
  campaignId: string,
  capability: Capability,
  opts: { lock?: CampaignLock; message?: string } = {},
): Promise<CampaignAccess> {
  const p = requirePrincipal(principal);
  const access = await loadCampaignAccess(db, campaignId, p.profileId, opts.lock ?? 'none');
  if (!access) throw notFound();
  requireCapability(access, capability, opts.message);
  return access;
}
