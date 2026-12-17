import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  INVITE_CREATE_PER_HOUR,
  INVITE_OPEN_LIMIT,
  type CampaignStatus,
  type CreateInviteBody,
  type InvitableRole,
} from '@vtt/shared';
import type pg from 'pg';
import type { CampaignAccess } from '../security/capabilities.js';
import {
  loadCampaignAccess,
  type CampaignLock,
  type Queryable,
} from '../security/campaign-access.js';
import { resolveInCampaign } from '../security/resource-ancestry.js';
import { hasVerifiedEmail } from '../profile/email-verified.js';
import { invitableRoles, isInviteManager, mayHandleInviteFor } from './invite-policy.js';

/**
 * Invitation persistence (T1.14). The one-time code is generated here, returned to the
 * caller exactly once and NEVER stored: only its SHA-256 hash goes into `token_hash`.
 * Idempotency receipts and audit rows hold metadata only (ADR-034/ADR-036).
 */

export type InviteRecord = {
  id: string;
  invitedRole: InvitableRole;
  expiresAt: Date;
  maxUses: number;
  usesCount: number;
  revokedAt: Date | null;
  createdAt: Date;
  createdBy: { profileId: string; displayName: string };
  /** Listing only: the code of an OPEN invite, when stored encrypted and decryptable. */
  code?: string | null;
};

export type IdempotencyScope = { routeKey: string; key: string; requestHash: string };

type Refusal =
  | { kind: 'not_found' }
  | { kind: 'forbidden'; message: string }
  | { kind: 'invalid_state'; message: string };

export type CreateInviteResult =
  | { kind: 'created'; invite: InviteRecord; code: string }
  | { kind: 'replay'; body: unknown }
  | { kind: 'key_reused' }
  | { kind: 'in_progress' }
  | { kind: 'rate_limited'; retryAfterSeconds: number }
  | { kind: 'too_many_open' }
  | { kind: 'email_unverified' }
  | Refusal;

export type ListInvitesResult = { kind: 'ok'; invites: InviteRecord[] } | Refusal;
export type RevokeInviteResult = { kind: 'ok' } | Refusal;

export interface InviteStore {
  create(
    campaignId: string,
    actorProfileId: string,
    body: CreateInviteBody,
    idem: IdempotencyScope,
    requestId: string,
    /** Builds the replay-safe stored response (metadata only) from the new record. */
    receipt: (invite: InviteRecord) => unknown,
  ): Promise<CreateInviteResult>;
  list(campaignId: string, actorProfileId: string): Promise<ListInvitesResult>;
  revoke(
    campaignId: string,
    actorProfileId: string,
    inviteId: string,
    requestId: string,
  ): Promise<RevokeInviteResult>;
}

/** Hash used for lookup at redemption (T1.15). High-entropy secret → plain SHA-256. */
export const hashInviteCode = (code: string): string =>
  createHash('sha256').update(code, 'utf8').digest('hex');

export const newInviteCode = (): string => randomBytes(32).toString('base64url');

/**
 * Stored invite codes (owner decision 2026-11-17: the DM can see open invites' codes again).
 * AES-256-GCM with a server-only key; the campaign id is authenticated data, so a sealed code
 * only opens for its own campaign. Format: v1.<iv>.<tag>.<ciphertext> (base64url).
 */
export function sealInviteCode(key: Buffer, campaignId: string, code: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(campaignId, 'utf8'));
  const ct = Buffer.concat([c.update(code, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), ct]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function openInviteCode(key: Buffer, campaignId: string, sealed: string): string | null {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAAD(Buffer.from(campaignId, 'utf8'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null; // wrong key or tampered: behave as if no code were stored
  }
}

type Row = {
  id: string;
  invited_role: InvitableRole;
  expires_at: Date;
  max_uses: number;
  uses_count: number;
  revoked_at: Date | null;
  created_at: Date;
  created_by_profile_id: string;
  creator_name: string;
  code_ciphertext: string | null;
};

const INVITE_COLUMNS = `
  i.id, i.invited_role, i.expires_at, i.max_uses, i.uses_count, i.revoked_at, i.created_at,
  i.created_by_profile_id, p.display_name AS creator_name, i.code_ciphertext`;

const toRecord = (r: Row): InviteRecord => ({
  id: r.id,
  invitedRole: r.invited_role,
  expiresAt: r.expires_at,
  maxUses: r.max_uses,
  usesCount: r.uses_count,
  revokedAt: r.revoked_at,
  createdAt: r.created_at,
  createdBy: { profileId: r.created_by_profile_id, displayName: r.creator_name },
});

async function inTransaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

type Ctx = { status: CampaignStatus; actor: CampaignAccess };

/** Live campaign + the caller's ACTIVE membership via the shared resolver, or null (→ 404). */
async function context(
  c: Queryable,
  campaignId: string,
  actorId: string,
  lock: CampaignLock,
): Promise<Ctx | null> {
  const access = await loadCampaignAccess(c, campaignId, actorId, lock);
  return access ? { status: access.status, actor: access } : null;
}

async function audit(
  c: pg.PoolClient,
  a: {
    actor: string;
    campaignId: string;
    action: string;
    target: string | null;
    outcome: 'success' | 'denied';
    requestId: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await c.query(
    `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id,
                            outcome, request_id, metadata)
     VALUES ($1, $2, $3, 'campaign_invite', $4, $5, $6, $7)`,
    [
      a.actor,
      a.campaignId,
      a.action,
      a.target,
      a.outcome,
      a.requestId,
      JSON.stringify(a.metadata ?? {}),
    ],
  );
}

const NOT_ALLOWED = 'You cannot manage invitations for this campaign.';

export function createInviteStore(pool: pg.Pool, codeKey: Buffer | null = null): InviteStore {
  return {
    async create(campaignId, actorProfileId, body, idem, requestId, receipt) {
      return inTransaction(pool, async (c): Promise<CreateInviteResult> => {
        // Serialize this person's invite creation (rate limit) and this campaign's
        // (open-invite cap), so concurrent requests cannot slip past either count.
        await c.query(`SELECT pg_advisory_xact_lock(hashtextextended('invite-create:' || $1, 0))`, [
          actorProfileId,
        ]);
        const ctx = await context(c, campaignId, actorProfileId, 'update');
        if (!ctx) return { kind: 'not_found' };
        if (!mayHandleInviteFor(ctx.actor, body.invitedRole)) {
          await audit(c, {
            actor: actorProfileId,
            campaignId,
            action: 'invite.create',
            target: null,
            outcome: 'denied',
            requestId,
            metadata: { invitedRole: body.invitedRole },
          });
          return {
            kind: 'forbidden',
            message: isInviteManager(ctx.actor)
              ? 'You can only invite players and spectators.'
              : NOT_ALLOWED,
          };
        }
        if (ctx.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before inviting people.',
          };
        }
        // Sending invitations needs a confirmed email (owner request 2026-12-17).
        if (!(await hasVerifiedEmail(c, actorProfileId))) return { kind: 'email_unverified' };

        // Idempotency (ADR-034): same key + same body → replay the stored METADATA.
        await c.query(
          `DELETE FROM http_idempotency_keys
            WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3 AND expires_at < now()`,
          [actorProfileId, idem.routeKey, idem.key],
        );
        const claimed = await c.query<{ id: string }>(
          `INSERT INTO http_idempotency_keys (profile_id, route_key, idempotency_key, request_hash, status)
           VALUES ($1, $2, $3, $4, 'in_progress')
           ON CONFLICT ON CONSTRAINT http_idempotency_keys_scope_unique DO NOTHING
           RETURNING id`,
          [actorProfileId, idem.routeKey, idem.key, idem.requestHash],
        );
        const keyId = claimed.rows[0]?.id;
        if (!keyId) {
          const prior = await c.query<{
            request_hash: string;
            status: string;
            response_json: unknown;
          }>(
            `SELECT request_hash, status, response_json FROM http_idempotency_keys
              WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3`,
            [actorProfileId, idem.routeKey, idem.key],
          );
          const p = prior.rows[0];
          if (!p) return { kind: 'in_progress' };
          if (p.request_hash !== idem.requestHash) return { kind: 'key_reused' };
          if (p.status === 'completed' && p.response_json)
            return { kind: 'replay', body: p.response_json };
          return { kind: 'in_progress' };
        }

        const recent = await c.query<{ n: string; oldest: Date | null }>(
          `SELECT count(*) AS n, min(created_at) AS oldest FROM campaign_invites
            WHERE created_by_profile_id = $1 AND created_at > now() - interval '1 hour'`,
          [actorProfileId],
        );
        const n = Number(recent.rows[0]?.n ?? 0);
        if (n >= INVITE_CREATE_PER_HOUR) {
          const oldest = recent.rows[0]?.oldest?.getTime() ?? Date.now();
          const retry = Math.max(1, Math.ceil((oldest + 3_600_000 - Date.now()) / 1000));
          // Roll back the key claim too: a later retry with the same key may succeed.
          throw new RateLimited(retry);
        }
        const open = await c.query<{ n: string }>(
          `SELECT count(*) AS n FROM campaign_invites
            WHERE campaign_id = $1 AND revoked_at IS NULL AND expires_at > now() AND uses_count < max_uses`,
          [campaignId],
        );
        if (Number(open.rows[0]?.n ?? 0) >= INVITE_OPEN_LIMIT) throw new TooManyOpen();

        const code = newInviteCode();
        const inserted = await c.query<{ id: string }>(
          `INSERT INTO campaign_invites
             (campaign_id, created_by_profile_id, token_hash, invited_role, expires_at, max_uses, code_ciphertext)
           VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5), $6, $7)
           RETURNING id`,
          [
            campaignId,
            actorProfileId,
            hashInviteCode(code),
            body.invitedRole,
            body.expiresInHours,
            body.maxUses,
            codeKey ? sealInviteCode(codeKey, campaignId, code) : null,
          ],
        );
        const id = inserted.rows[0]?.id ?? '';
        const row = (
          await c.query<Row>(
            `SELECT ${INVITE_COLUMNS} FROM campaign_invites i
               JOIN profiles p ON p.id = i.created_by_profile_id WHERE i.id = $1`,
            [id],
          )
        ).rows[0];
        if (!row) throw new Error('created invite not readable');
        const invite = toRecord(row);
        await audit(c, {
          actor: actorProfileId,
          campaignId,
          action: 'invite.create',
          target: id,
          outcome: 'success',
          requestId,
          metadata: {
            invitedRole: body.invitedRole,
            maxUses: body.maxUses,
            expiresInHours: body.expiresInHours,
          },
        });
        await c.query(
          `UPDATE http_idempotency_keys SET status = 'completed', response_status = 201, response_json = $2
            WHERE id = $1`,
          [keyId, JSON.stringify(receipt(invite))],
        );
        return { kind: 'created', invite, code };
      }).catch((err: unknown) => {
        if (err instanceof RateLimited)
          return { kind: 'rate_limited', retryAfterSeconds: err.retryAfterSeconds };
        if (err instanceof TooManyOpen) return { kind: 'too_many_open' };
        throw err;
      });
    },

    async list(campaignId, actorProfileId) {
      const ctx = await context(pool, campaignId, actorProfileId, 'none');
      if (!ctx) return { kind: 'not_found' };
      const roles = invitableRoles(ctx.actor);
      if (roles.length === 0) return { kind: 'forbidden', message: NOT_ALLOWED };
      const r = await pool.query<Row>(
        `SELECT ${INVITE_COLUMNS} FROM campaign_invites i
           JOIN profiles p ON p.id = i.created_by_profile_id
          WHERE i.campaign_id = $1 AND i.invited_role = ANY($2)
          ORDER BY i.created_at DESC, i.id DESC
          LIMIT 200`,
        [campaignId, roles],
      );
      const now = Date.now();
      return {
        kind: 'ok',
        invites: r.rows.map((row) => {
          const open =
            row.revoked_at === null &&
            row.expires_at.getTime() > now &&
            row.uses_count < row.max_uses;
          const code =
            open && codeKey && row.code_ciphertext
              ? openInviteCode(codeKey, campaignId, row.code_ciphertext)
              : null;
          return { ...toRecord(row), code };
        }),
      };
    },

    async revoke(campaignId, actorProfileId, inviteId, requestId) {
      return inTransaction(pool, async (c): Promise<RevokeInviteResult> => {
        const ctx = await context(c, campaignId, actorProfileId, 'share');
        if (!ctx) return { kind: 'not_found' };
        if (!isInviteManager(ctx.actor)) return { kind: 'forbidden', message: NOT_ALLOWED };
        // Scoped by campaign: an invite id from another campaign is simply not found.
        const inv = await resolveInCampaign<{
          invited_role: InvitableRole;
          revoked_at: Date | null;
        }>(c, campaignId, 'invite', inviteId, ['invited_role', 'revoked_at'], { forUpdate: true });
        if (!inv) return { kind: 'not_found' };
        if (!mayHandleInviteFor(ctx.actor, inv.invited_role)) {
          // A limited co-DM cannot see co-DM invites, so do not confirm they exist.
          return { kind: 'not_found' };
        }
        if (inv.revoked_at) return { kind: 'ok' }; // idempotent
        await c.query(`UPDATE campaign_invites SET revoked_at = now() WHERE id = $1`, [inviteId]);
        await audit(c, {
          actor: actorProfileId,
          campaignId,
          action: 'invite.revoke',
          target: inviteId,
          outcome: 'success',
          requestId,
          metadata: { invitedRole: inv.invited_role },
        });
        return { kind: 'ok' };
      });
    },
  };
}

class RateLimited extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super('rate limited');
  }
}
class TooManyOpen extends Error {
  constructor() {
    super('too many open invites');
  }
}
