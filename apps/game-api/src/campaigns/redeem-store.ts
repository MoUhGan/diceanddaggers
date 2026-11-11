import { createHash } from 'node:crypto';
import {
  noGrants,
  type CampaignRole,
  type InvitableRole,
  type RedeemInviteResult,
} from '@vtt/shared';
import type pg from 'pg';
import { hashInviteCode } from './invite-store.js';

/**
 * Invitation redemption (T1.15, AUTH_AND_PERMISSIONS.md §6.2) — ONE transaction:
 *
 *   verified email? → idempotency claim → invite row by hash FOR UPDATE → live, open
 *   campaign, not expired/revoked/used up → caller's membership FOR UPDATE →
 *   owner/active member: "already joined" (nothing consumed, nothing changed) →
 *   otherwise insert or reactivate with the invite's role and NO grants → uses + 1 →
 *   audit → commit.
 *
 * Every unusable code produces the same `invalid` result, whatever the reason.
 */

export type RedeemOutcome =
  | { kind: 'ok'; result: RedeemInviteResult }
  | { kind: 'invalid' }
  | { kind: 'email_unverified' }
  | { kind: 'key_reused' }
  | { kind: 'in_progress' };

export interface RedeemStore {
  redeem(
    profileId: string,
    code: string,
    idemKey: string,
    requestId: string,
  ): Promise<RedeemOutcome>;
}

const ROUTE_KEY = 'POST /api/invites/redeem';

class Abort extends Error {
  constructor(public readonly outcome: RedeemOutcome) {
    super(outcome.kind);
  }
}

export function createRedeemStore(pool: pg.Pool): RedeemStore {
  return {
    async redeem(profileId, code, idemKey, requestId) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const out = await redeemIn(c, profileId, code, idemKey, requestId);
        await c.query('COMMIT');
        return out;
      } catch (err) {
        await c.query('ROLLBACK').catch(() => undefined);
        // Failures roll back the idempotency claim too, so nothing about a bad attempt
        // is stored (and a later retry with the same key is evaluated afresh).
        if (err instanceof Abort) return err.outcome;
        throw err;
      } finally {
        c.release();
      }
    },
  };
}

async function redeemIn(
  c: pg.PoolClient,
  profileId: string,
  code: string,
  idemKey: string,
  requestId: string,
): Promise<RedeemOutcome> {
  // NEW-B: a confirmed email is required — checked BEFORE the code is looked at, so an
  // unverified account learns nothing about whether a code exists.
  const who = await c.query<{ email_verified: boolean }>(
    `SELECT u.email_verified FROM profiles p JOIN "user" u ON u.id = p.auth_user_id WHERE p.id = $1`,
    [profileId],
  );
  if (!who.rows[0]?.email_verified) throw new Abort({ kind: 'email_unverified' });

  const tokenHash = hashInviteCode(code);
  // Idempotency: the receipt is keyed by a hash OF the hash; the code is never stored.
  const requestHash = createHash('sha256').update(`redeem:${tokenHash}`).digest('hex');
  await c.query(
    `DELETE FROM http_idempotency_keys
      WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3 AND expires_at < now()`,
    [profileId, ROUTE_KEY, idemKey],
  );
  const claimed = await c.query<{ id: string }>(
    `INSERT INTO http_idempotency_keys (profile_id, route_key, idempotency_key, request_hash, status)
     VALUES ($1, $2, $3, $4, 'in_progress')
     ON CONFLICT ON CONSTRAINT http_idempotency_keys_scope_unique DO NOTHING
     RETURNING id`,
    [profileId, ROUTE_KEY, idemKey, requestHash],
  );
  const keyId = claimed.rows[0]?.id;
  if (!keyId) {
    const prior = await c.query<{ request_hash: string; status: string; response_json: unknown }>(
      `SELECT request_hash, status, response_json FROM http_idempotency_keys
        WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3`,
      [profileId, ROUTE_KEY, idemKey],
    );
    const p = prior.rows[0];
    if (!p) throw new Abort({ kind: 'in_progress' });
    if (p.request_hash !== requestHash) throw new Abort({ kind: 'key_reused' });
    if (p.status === 'completed' && p.response_json) {
      return { kind: 'ok', result: (p.response_json as { data: RedeemInviteResult }).data };
    }
    throw new Abort({ kind: 'in_progress' });
  }

  const inv = await c.query<{
    id: string;
    campaign_id: string;
    invited_role: InvitableRole;
    usable: boolean;
    campaign_live: boolean;
    campaign_name: string;
    owner_profile_id: string;
  }>(
    `SELECT i.id, i.campaign_id, i.invited_role, c.name AS campaign_name, c.owner_profile_id,
            (c.deleted_at IS NULL) AS campaign_live,
            (i.revoked_at IS NULL AND i.expires_at > now() AND i.uses_count < i.max_uses
             AND c.deleted_at IS NULL AND c.status <> 'archived') AS usable
       FROM campaign_invites i
       JOIN campaigns c ON c.id = i.campaign_id
      WHERE i.token_hash = $1
      FOR UPDATE OF i`,
    [tokenHash],
  );
  const invite = inv.rows[0];
  if (!invite?.campaign_live) throw new Abort({ kind: 'invalid' });

  const result = (myRole: CampaignRole, joined: boolean): RedeemInviteResult => ({
    campaignId: invite.campaign_id,
    campaignName: invite.campaign_name,
    myRole,
    joined,
  });
  const finish = async (r: RedeemInviteResult): Promise<RedeemOutcome> => {
    await c.query(
      `UPDATE http_idempotency_keys SET status = 'completed', response_status = 200, response_json = $2
        WHERE id = $1`,
      [keyId, JSON.stringify({ data: r })],
    );
    return { kind: 'ok', result: r };
  };

  if (invite.owner_profile_id === profileId) return finish(result('dm', false));

  const existing = await c.query<{ role: CampaignRole; is_active: boolean }>(
    `SELECT role, is_active FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2 FOR UPDATE`,
    [invite.campaign_id, profileId],
  );
  const member = existing.rows[0];
  if (member?.is_active) {
    // Already in: never consume a use, never change (let alone raise) the role. This is
    // answered even for a used-up/expired link (e.g. clicking it a second time): the
    // caller is a member, so it reveals nothing new.
    return finish(result(member.role, false));
  }
  if (!invite.usable) throw new Abort({ kind: 'invalid' });

  const permissions = JSON.stringify({ schemaVersion: 1, grants: noGrants() });
  if (member) {
    // A former member returning on a NEW valid invitation gets the invited role and no
    // grants — nothing carries over from the earlier membership.
    await c.query(
      `UPDATE campaign_members
          SET role = $3, is_active = true, permissions = $4, version = version + 1
        WHERE campaign_id = $1 AND profile_id = $2`,
      [invite.campaign_id, profileId, invite.invited_role, permissions],
    );
  } else {
    await c.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role, is_active, permissions)
       VALUES ($1, $2, $3, true, $4)`,
      [invite.campaign_id, profileId, invite.invited_role, permissions],
    );
  }
  await c.query(`UPDATE campaign_invites SET uses_count = uses_count + 1 WHERE id = $1`, [
    invite.id,
  ]);
  await c.query(
    `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id,
                            outcome, request_id, metadata)
     VALUES ($1, $2, 'invite.redeem', 'campaign_invite', $3, 'success', $4, $5)`,
    [
      profileId,
      invite.campaign_id,
      invite.id,
      requestId,
      JSON.stringify({ role: invite.invited_role, rejoined: Boolean(member) }),
    ],
  );
  return finish(result(invite.invited_role, true));
}
