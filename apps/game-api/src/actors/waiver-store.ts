import {
  WAIVER_MAX_DAYS,
  sanitizeCampaignSettings,
  type CreateWaiverRequest,
  type Waiver,
} from '@vtt/shared';
import type pg from 'pg';
import { can } from '../security/capabilities.js';
import { loadCampaignAccess, type Queryable } from '../security/campaign-access.js';

/**
 * Play waivers (T2.12; API_CONTRACTS.md §8.0 C, ADR-042): the DM lets one player play with
 * an unfinished character for a limited time. Only the campaign owner issues or revokes
 * them, only while the campaign allows it, never for more than 30 days. Revoking marks the
 * row; nothing is deleted. Whether a waiver actually lets someone play is decided by the
 * play-eligibility check (T2.14).
 */

type Field = { field: string; message: string };
export type WaiverFail =
  | { kind: 'not_found' }
  | { kind: 'invalid_state'; message: string }
  | { kind: 'invalid'; details: Field[] };

export interface WaiverStore {
  list(campaignId: string): Promise<Waiver[]>;
  create(
    campaignId: string,
    profileId: string,
    body: CreateWaiverRequest,
    requestId: string,
  ): Promise<{ kind: 'ok'; waiver: Waiver } | WaiverFail>;
  revoke(
    campaignId: string,
    profileId: string,
    waiverId: string,
    requestId: string,
  ): Promise<{ kind: 'ok'; profileId: string | null } | WaiverFail>;
}

type Row = {
  id: string;
  profile_id: string;
  display_name: string;
  actor_id: string | null;
  actor_name: string | null;
  reason: string;
  expires_at: Date;
  created_at: Date;
  revoked_at: Date | null;
  active: boolean;
};

const SELECT = `SELECT w.id, w.profile_id, p.display_name, w.actor_id, a.name AS actor_name, w.reason,
    w.expires_at, w.created_at, w.revoked_at, (w.revoked_at IS NULL AND w.expires_at > now()) AS active
  FROM character_waivers w
  JOIN profiles p ON p.id = w.profile_id
  LEFT JOIN actors a ON a.id = w.actor_id AND a.campaign_id = w.campaign_id`;

const toWaiver = (r: Row): Waiver => ({
  id: r.id,
  profileId: r.profile_id,
  displayName: r.display_name,
  actorId: r.actor_id,
  actorName: r.actor_name,
  reason: r.reason,
  expiresAt: r.expires_at.toISOString(),
  createdAt: r.created_at.toISOString(),
  revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
  active: r.active,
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

async function audit(
  c: Queryable,
  a: { actor: string; campaignId: string; action: string; target: string; requestId: string },
  metadata: Record<string, unknown>,
) {
  await c.query(
    `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
     VALUES ($1, $2, $3, 'character_waiver', $4, 'success', $5, $6)`,
    [a.actor, a.campaignId, a.action, a.target, a.requestId, JSON.stringify(metadata)],
  );
}

const invalid = (field: string, message: string): WaiverFail => ({
  kind: 'invalid',
  details: [{ field, message }],
});

export function createWaiverStore(pool: pg.Pool): WaiverStore {
  return {
    async list(campaignId) {
      const r = await pool.query<Row>(
        `${SELECT} WHERE w.campaign_id = $1 ORDER BY w.created_at DESC, w.id LIMIT 200`,
        [campaignId],
      );
      return r.rows.map(toWaiver);
    },

    async create(campaignId, profileId, body, requestId) {
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a || !can(a, 'characters.waive')) return { kind: 'not_found' }; // routes check first
        if (a.status === 'archived') {
          return { kind: 'invalid_state', message: 'Unarchive the campaign first.' };
        }
        const settings = sanitizeCampaignSettings(
          (
            await c.query<{ settings: unknown }>(`SELECT settings FROM campaigns WHERE id = $1`, [
              campaignId,
            ])
          ).rows[0]?.settings,
        ).characters;
        if (!settings.allowTemporaryIncompleteOverride) {
          return {
            kind: 'invalid_state',
            message:
              'Turn on “I may let an incomplete character play temporarily” in the campaign settings first.',
          };
        }
        const now = Date.now();
        const expires = Date.parse(body.expiresAt);
        if (!(expires > now)) return invalid('expiresAt', 'Choose a time in the future.');
        if (expires > now + WAIVER_MAX_DAYS * 86_400_000) {
          return invalid('expiresAt', `A waiver can last at most ${WAIVER_MAX_DAYS} days.`);
        }
        // Only for an active PLAYER: the DM, co-DMs and spectators never need one.
        const member = (
          await c.query<{ role: string }>(
            `SELECT role FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2 AND is_active`,
            [campaignId, body.profileId],
          )
        ).rows[0];
        if (member?.role !== 'player') {
          return invalid('profileId', 'Choose a player in this campaign.');
        }
        if (body.actorId) {
          const actor = (
            await c.query<{ owner: string; status: string }>(
              `SELECT owner_profile_id AS owner, creation_status AS status FROM actors
                WHERE id = $1 AND campaign_id = $2 AND kind = 'pc'`,
              [body.actorId, campaignId],
            )
          ).rows[0];
          if (actor?.owner !== body.profileId) {
            return invalid('actorId', 'Choose one of that player’s characters.');
          }
          if (actor.status === 'rejected' || actor.status === 'retired') {
            return invalid('actorId', 'That character cannot be played.');
          }
        }
        const ins = await c.query<{ id: string }>(
          `INSERT INTO character_waivers (campaign_id, profile_id, actor_id, reason, issued_by_profile_id, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            campaignId,
            body.profileId,
            body.actorId ?? null,
            body.reason,
            profileId,
            new Date(expires),
          ],
        );
        const id = ins.rows[0]?.id ?? '';
        await audit(
          c,
          { actor: profileId, campaignId, action: 'waiver.create', target: id, requestId },
          { profileId: body.profileId, actorId: body.actorId ?? null, expiresAt: body.expiresAt },
        );
        const row = (await c.query<Row>(`${SELECT} WHERE w.id = $1`, [id])).rows[0];
        if (!row) throw new Error('created waiver not readable');
        return { kind: 'ok', waiver: toWaiver(row) };
      });
    },

    async revoke(campaignId, profileId, waiverId, requestId) {
      return inTransaction(pool, async (c) => {
        const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
        if (!a || !can(a, 'characters.waive')) return { kind: 'not_found' };
        const cur = (
          await c.query<{ revoked: boolean; expired: boolean; profile_id: string }>(
            `SELECT revoked_at IS NOT NULL AS revoked, expires_at <= now() AS expired, profile_id
               FROM character_waivers WHERE id = $1 AND campaign_id = $2 FOR UPDATE`,
            [waiverId, campaignId],
          )
        ).rows[0];
        if (!cur) return { kind: 'not_found' };
        if (cur.revoked || cur.expired) return { kind: 'ok', profileId: null }; // already over
        await c.query(
          `UPDATE character_waivers SET revoked_at = now(), revoked_by_profile_id = $2 WHERE id = $1`,
          [waiverId, profileId],
        );
        await audit(
          c,
          { actor: profileId, campaignId, action: 'waiver.revoke', target: waiverId, requestId },
          {},
        );
        return { kind: 'ok', profileId: cur.profile_id };
      });
    },
  };
}
