import type { CampaignRole, CampaignStatus, UpdateMemberBody } from '@vtt/shared';
import type pg from 'pg';
import {
  decideDeactivate,
  decideUpdate,
  isMemberManager,
  type Actor,
  type Denial,
  type Target,
} from './member-policy.js';

/**
 * Membership persistence (T1.13). Every call is scoped by (campaign_id, profile_id) and
 * starts from the caller's ACTIVE membership in a live (not soft-deleted) campaign.
 * Mutations lock the campaign row (shared) and BOTH the actor's and the target's
 * membership rows in a fixed order, so concurrent changes serialize without deadlocks
 * and an actor demoted mid-request cannot still act.
 */

export type MemberRow = {
  profileId: string;
  displayName: string;
  role: CampaignRole;
  isOwner: boolean;
  isActive: boolean;
  permissions: unknown;
  joinedAt: Date;
  version: number;
};

export type MemberList = { actor: Actor; members: MemberRow[] };

export type MemberRefusal =
  | { kind: 'not_found' }
  | { kind: 'stale' }
  | { kind: 'precondition_required' }
  | { kind: 'invalid_state'; message: string }
  | { kind: 'denied'; denial: Denial };

export type MemberUpdateResult = { kind: 'ok'; actor: Actor; member: MemberRow } | MemberRefusal;
export type MemberDeactivateResult = { kind: 'ok' } | MemberRefusal;

export interface MemberStore {
  list(campaignId: string, actorProfileId: string): Promise<MemberList | null>;
  update(
    campaignId: string,
    actorProfileId: string,
    targetProfileId: string,
    expectedVersion: number | null,
    body: UpdateMemberBody,
    requestId: string,
  ): Promise<MemberUpdateResult>;
  deactivate(
    campaignId: string,
    actorProfileId: string,
    targetProfileId: string,
    expectedVersion: number | null,
    requestId: string,
  ): Promise<MemberDeactivateResult>;
}

type Row = {
  profile_id: string;
  display_name: string;
  role: CampaignRole;
  is_owner: boolean;
  is_active: boolean;
  permissions: unknown;
  joined_at: Date;
  version: string;
};

const MEMBER_COLUMNS = `
  m.profile_id, p.display_name, m.role, (c.owner_profile_id = m.profile_id) AS is_owner,
  m.is_active, m.permissions, m.joined_at, m.version::text AS version`;

const toRow = (r: Row): MemberRow => ({
  profileId: r.profile_id,
  displayName: r.display_name,
  role: r.role,
  isOwner: r.is_owner,
  isActive: r.is_active,
  permissions: r.permissions,
  joinedAt: r.joined_at,
  version: Number(r.version),
});

const asActor = (r: MemberRow): Actor => ({
  profileId: r.profileId,
  role: r.isOwner ? 'dm' : r.role,
  isOwner: r.isOwner,
  permissions: r.permissions,
});

const asTarget = (r: MemberRow): Target => ({ ...asActor(r), isActive: r.isActive });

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

async function audit(
  c: pg.PoolClient,
  a: {
    actor: string;
    campaignId: string;
    action: string;
    target: string;
    outcome: 'success' | 'denied';
    requestId: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await c.query(
    `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id,
                            outcome, request_id, metadata)
     VALUES ($1, $2, $3, 'campaign_member', $4, $5, $6, $7)`,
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

type Locked = { status: CampaignStatus; actor: MemberRow; target: MemberRow };

/** Lock campaign + both memberships; null → 404 (caller cannot see it, or no target). */
async function lockPair(
  c: pg.PoolClient,
  campaignId: string,
  actorId: string,
  targetId: string,
): Promise<Locked | null> {
  const camp = await c.query<{ status: CampaignStatus }>(
    `SELECT status FROM campaigns WHERE id = $1 AND deleted_at IS NULL FOR SHARE`,
    [campaignId],
  );
  const status = camp.rows[0]?.status;
  if (!status) return null;
  const r = await c.query<Row>(
    `SELECT ${MEMBER_COLUMNS}
       FROM campaign_members m
       JOIN profiles p ON p.id = m.profile_id
       JOIN campaigns c ON c.id = m.campaign_id
      WHERE m.campaign_id = $1 AND m.profile_id IN ($2, $3)
      ORDER BY m.profile_id
      FOR UPDATE OF m`,
    [campaignId, actorId, targetId],
  );
  const rows = r.rows.map(toRow);
  const actor = rows.find((x) => x.profileId === actorId);
  const target = rows.find((x) => x.profileId === targetId);
  if (!actor || !(actor.isActive || actor.isOwner) || !target) return null;
  // Inactive members are visible to member managers only.
  if (!target.isActive && !isMemberManager(asActor(actor)) && target.profileId !== actorId)
    return null;
  return { status, actor, target };
}

export function createMemberStore(pool: pg.Pool): MemberStore {
  return {
    async list(campaignId, actorProfileId) {
      const self = await pool.query<Row>(
        `SELECT ${MEMBER_COLUMNS}
           FROM campaign_members m
           JOIN profiles p ON p.id = m.profile_id
           JOIN campaigns c ON c.id = m.campaign_id
          WHERE m.campaign_id = $1 AND m.profile_id = $2 AND c.deleted_at IS NULL`,
        [campaignId, actorProfileId],
      );
      const me = self.rows[0] ? toRow(self.rows[0]) : null;
      if (!me || !(me.isActive || me.isOwner)) return null;
      const actor = asActor(me);
      const r = await pool.query<Row>(
        `SELECT ${MEMBER_COLUMNS}
           FROM campaign_members m
           JOIN profiles p ON p.id = m.profile_id
           JOIN campaigns c ON c.id = m.campaign_id
          WHERE m.campaign_id = $1 AND ($2::boolean OR m.is_active)
          LIMIT 500`,
        [campaignId, isMemberManager(actor)],
      );
      return { actor, members: r.rows.map(toRow) };
    },

    async update(campaignId, actorProfileId, targetProfileId, expectedVersion, body, requestId) {
      return inTransaction(pool, async (c): Promise<MemberUpdateResult> => {
        const locked = await lockPair(c, campaignId, actorProfileId, targetProfileId);
        if (!locked) return { kind: 'not_found' };
        const actor = asActor(locked.actor);
        const decision = decideUpdate(actor, asTarget(locked.target), body);
        if ('deny' in decision) {
          if (decision.deny.kind === 'forbidden') {
            await audit(c, {
              actor: actorProfileId,
              campaignId,
              action: 'member.update',
              target: targetProfileId,
              outcome: 'denied',
              requestId,
            });
          }
          return { kind: 'denied', denial: decision.deny };
        }
        if (locked.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before changing members.',
          };
        }
        if (expectedVersion === null) return { kind: 'precondition_required' };
        if (expectedVersion !== locked.target.version) return { kind: 'stale' };

        const ch = decision.ok;
        await c.query(
          `UPDATE campaign_members
              SET role = $3, permissions = $4, is_active = $5, version = version + 1
            WHERE campaign_id = $1 AND profile_id = $2`,
          [campaignId, targetProfileId, ch.role, JSON.stringify(ch.permissions), ch.isActive],
        );
        const action =
          ch.summary.isActive === false
            ? 'member.deactivate'
            : ch.summary.isActive === true
              ? 'member.reactivate'
              : ch.summary.toRole
                ? 'member.role_change'
                : 'member.permissions_change';
        await audit(c, {
          actor: actorProfileId,
          campaignId,
          action,
          target: targetProfileId,
          outcome: 'success',
          requestId,
          metadata: ch.summary,
        });
        const fresh = await c.query<Row>(
          `SELECT ${MEMBER_COLUMNS}
             FROM campaign_members m
             JOIN profiles p ON p.id = m.profile_id
             JOIN campaigns c ON c.id = m.campaign_id
            WHERE m.campaign_id = $1 AND m.profile_id = $2`,
          [campaignId, targetProfileId],
        );
        const row = fresh.rows[0];
        if (!row) throw new Error('updated member not readable');
        return { kind: 'ok', actor, member: toRow(row) };
      });
    },

    async deactivate(campaignId, actorProfileId, targetProfileId, expectedVersion, requestId) {
      return inTransaction(pool, async (c): Promise<MemberDeactivateResult> => {
        const locked = await lockPair(c, campaignId, actorProfileId, targetProfileId);
        if (!locked) return { kind: 'not_found' };
        const decision = decideDeactivate(asActor(locked.actor), asTarget(locked.target));
        if ('deny' in decision) {
          await audit(c, {
            actor: actorProfileId,
            campaignId,
            action: 'member.deactivate',
            target: targetProfileId,
            outcome: 'denied',
            requestId,
          });
          return { kind: 'denied', denial: decision.deny };
        }
        const { leaving } = decision.ok;
        // Leaving is always possible; managing members waits for unarchive.
        if (!leaving && locked.status === 'archived') {
          return {
            kind: 'invalid_state',
            message: 'Unarchive the campaign before changing members.',
          };
        }
        if (expectedVersion !== null && expectedVersion !== locked.target.version) {
          return { kind: 'stale' };
        }
        if (!locked.target.isActive) return { kind: 'ok' }; // already inactive: idempotent
        // Deactivate, never delete: actors, audit and history keep their references.
        await c.query(
          `UPDATE campaign_members SET is_active = false, version = version + 1
            WHERE campaign_id = $1 AND profile_id = $2`,
          [campaignId, targetProfileId],
        );
        await audit(c, {
          actor: actorProfileId,
          campaignId,
          action: leaving ? 'member.leave' : 'member.deactivate',
          target: targetProfileId,
          outcome: 'success',
          requestId,
          metadata: { role: locked.target.role },
        });
        return { kind: 'ok' };
      });
    },
  };
}
