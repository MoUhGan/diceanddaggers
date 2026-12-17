import {
  canTransition,
  mergeCampaignSettings,
  NEW_CAMPAIGN_NAME,
  RESTORE_WINDOW_DAYS,
  sanitizeCampaignSettings,
  type CampaignRole,
  type CampaignStatus,
  type CreateCampaignBody,
  type UpdateCampaignBody,
} from '@vtt/shared';
import type pg from 'pg';
import { can } from '../security/capabilities.js';
import { hasVerifiedEmail } from '../profile/email-verified.js';
import { accessFromRow } from '../security/campaign-access.js';
import type {
  CampaignRecord,
  CampaignRow,
  CampaignStore,
  CreateResult,
  DeleteResult,
  IdempotencyScope,
  RestoreResult,
  UpdateResult,
} from './campaign-routes.js';
import { toDetail } from './campaign-routes.js';
import { dropUntouchedSavedCopies, saveCharactersToLibraries } from '../actors/keep-characters.js';

/**
 * PostgreSQL campaign persistence (T1.11 list, T1.12 lifecycle).
 *
 * Every method takes the caller's profile id from the verified token. Mutations run in
 * one transaction that locks the campaign row (`FOR UPDATE`), re-checks ownership,
 * version and state, writes, and appends an `audit_log` row (ADR-036) — so a failed
 * check never leaves a partial change and concurrent edits serialize.
 */

type ListRow = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  ruleset_id: string | null;
  updated_at: Date;
  updated_micros: string;
  my_role: CampaignRole;
  is_owner: boolean;
  deleted_at: Date | null;
};

type DetailRow = {
  id: string;
  owner_profile_id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  ruleset_id: string | null;
  settings: unknown;
  version: string;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  deleted_at: Date | null;
  is_library: boolean;
  member_role: CampaignRole | null;
  member_permissions: unknown;
};

const MICROS = `(extract(epoch FROM c.updated_at) * 1000000)::bigint`;
const RESTORE_INTERVAL = `interval '${RESTORE_WINDOW_DAYS} days'`;

/** Columns for a detail row, with the CALLER's active membership role ($2). */
const DETAIL_SELECT = `
  SELECT c.id, c.owner_profile_id, c.name, c.description, c.status, c.ruleset_id,
         c.settings, c.version::text AS version, c.created_at, c.updated_at,
         c.archived_at, c.deleted_at, c.is_library, m.role AS member_role, m.permissions AS member_permissions
    FROM campaigns c
    LEFT JOIN campaign_members m
      ON m.campaign_id = c.id AND m.profile_id = $2 AND m.is_active`;

function toRecord(r: DetailRow, profileId: string): CampaignRecord | null {
  // DETAIL_SELECT joins only ACTIVE memberships, so a present role means active.
  const access = accessFromRow(r.id, profileId, {
    status: r.status,
    ownerProfileId: r.owner_profile_id,
    role: r.member_role,
    isActive: r.member_role !== null,
    permissions: r.member_permissions,
  });
  if (!access) return null;
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    rulesetId: r.ruleset_id,
    settings: sanitizeCampaignSettings(r.settings),
    version: Number(r.version),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    archivedAt: r.archived_at,
    isLibrary: r.is_library,
    myRole: access.role,
    isOwner: access.isOwner,
    access,
  };
}

type Audit = {
  actor: string;
  campaignId: string;
  action: string;
  outcome: 'success' | 'denied';
  requestId: string;
  metadata?: Record<string, unknown>;
};

async function audit(c: pg.PoolClient | pg.Pool, a: Audit): Promise<void> {
  await c.query(
    `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id,
                            outcome, request_id, metadata)
     VALUES ($1, $2::uuid, $3, 'campaign', $2::text, $4, $5, $6)`,
    [a.actor, a.campaignId, a.action, a.outcome, a.requestId, JSON.stringify(a.metadata ?? {})],
  );
}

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

/** Lock the campaign and resolve the caller's view of it (null = invisible → 404). */
async function lockForCaller(c: pg.PoolClient, campaignId: string, profileId: string) {
  const r = await c.query<DetailRow>(`${DETAIL_SELECT} WHERE c.id = $1 FOR UPDATE OF c`, [
    campaignId,
    profileId,
  ]);
  return r.rows[0] ?? null;
}

async function rulesetExists(c: pg.PoolClient, id: string): Promise<boolean> {
  const r = await c.query('SELECT 1 FROM rulesets WHERE id = $1', [id]);
  return (r.rowCount ?? 0) > 0;
}

export function createCampaignStore(pool: pg.Pool): CampaignStore {
  return {
    async listForProfile(profileId, { status, view, limit, after }) {
      const deletedView = view === 'deleted';
      const r = await pool.query<ListRow>(
        `SELECT c.id, c.name, c.description, c.status, c.ruleset_id, c.updated_at,
                ${MICROS}::text AS updated_micros,
                CASE WHEN c.owner_profile_id = $1 THEN 'dm' ELSE m.role END AS my_role,
                (c.owner_profile_id = $1) AS is_owner, c.deleted_at
           FROM campaigns c
           LEFT JOIN campaign_members m
             ON m.campaign_id = c.id AND m.profile_id = $1 AND m.is_active
          WHERE ${
            deletedView
              ? `c.deleted_at IS NOT NULL AND c.owner_profile_id = $1
                 AND c.deleted_at > now() - ${RESTORE_INTERVAL}`
              : `c.deleted_at IS NULL AND (c.owner_profile_id = $1 OR m.profile_id IS NOT NULL)`
          }
            AND NOT c.is_library
            AND ($2::text IS NULL OR c.status = $2::text)
            AND ($3::bigint IS NULL OR (${MICROS}, c.id) < ($3::bigint, $4::uuid))
          ORDER BY ${MICROS} DESC, c.id DESC
          LIMIT $5`,
        [profileId, status ?? null, after?.updatedMicros ?? null, after?.id ?? null, limit],
      );
      return r.rows.map((x): CampaignRow => ({
        id: x.id,
        name: x.name,
        description: x.description,
        status: x.status,
        rulesetId: x.ruleset_id,
        updatedAt: x.updated_at,
        updatedMicros: x.updated_micros,
        myRole: x.my_role,
        isOwner: x.is_owner,
        deletedAt: x.deleted_at,
      }));
    },

    async getForMember(campaignId, profileId) {
      const r = await pool.query<DetailRow>(
        `${DETAIL_SELECT} WHERE c.id = $1 AND c.deleted_at IS NULL`,
        [campaignId, profileId],
      );
      const row = r.rows[0];
      return row ? toRecord(row, profileId) : null;
    },

    async create(profileId, body: CreateCampaignBody, idem: IdempotencyScope, requestId) {
      return inTransaction(pool, async (c): Promise<CreateResult> => {
        // A confirmed email comes first (owner request 2026-12-17), so invitations can reach
        // and come from a real address.
        if (!(await hasVerifiedEmail(c, profileId))) return { kind: 'email_unverified' };
        // ADR-034: the key row is inserted in the SAME transaction as the campaign. A
        // concurrent duplicate blocks on the unique index until this commits, then sees
        // the completed row and replays it — so retries never create a second campaign.
        await c.query(
          `DELETE FROM http_idempotency_keys
            WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3
              AND expires_at < now()`,
          [profileId, idem.routeKey, idem.key],
        );
        const claimed = await c.query<{ id: string }>(
          `INSERT INTO http_idempotency_keys
             (profile_id, route_key, idempotency_key, request_hash, status)
           VALUES ($1, $2, $3, $4, 'in_progress')
           ON CONFLICT ON CONSTRAINT http_idempotency_keys_scope_unique DO NOTHING
           RETURNING id`,
          [profileId, idem.routeKey, idem.key, idem.requestHash],
        );
        const keyId = claimed.rows[0]?.id;
        if (!keyId) {
          const prior = await c.query<{
            request_hash: string;
            status: string;
            response_status: number | null;
            response_json: unknown;
          }>(
            `SELECT request_hash, status, response_status, response_json
               FROM http_idempotency_keys
              WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3`,
            [profileId, idem.routeKey, idem.key],
          );
          const p = prior.rows[0];
          if (!p) return { kind: 'in_progress' };
          if (p.request_hash !== idem.requestHash) return { kind: 'key_reused' };
          if (p.status === 'completed' && p.response_status && p.response_json) {
            return { kind: 'replay', status: p.response_status, body: p.response_json };
          }
          return { kind: 'in_progress' };
        }

        if (body.rulesetId && !(await rulesetExists(c, body.rulesetId))) {
          return { kind: 'invalid_ruleset' };
        }
        const settings = mergeCampaignSettings(sanitizeCampaignSettings({}), body.settings);
        const created = await c.query<{ id: string }>(
          `INSERT INTO campaigns (owner_profile_id, ruleset_id, name, description, settings)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            profileId,
            body.rulesetId ?? null,
            body.name,
            body.description ?? '',
            JSON.stringify(settings),
          ],
        );
        const id = created.rows[0]?.id ?? '';
        await c.query(
          `INSERT INTO campaign_members (campaign_id, profile_id, role, is_active)
           VALUES ($1, $2, 'dm', true)`,
          [id, profileId],
        );
        await c.query(`INSERT INTO campaign_state (campaign_id) VALUES ($1)`, [id]);
        await audit(c, {
          actor: profileId,
          campaignId: id,
          action: 'campaign.create',
          outcome: 'success',
          requestId,
        });

        const row = (await c.query<DetailRow>(`${DETAIL_SELECT} WHERE c.id = $1`, [id, profileId]))
          .rows[0];
        const record = row ? toRecord(row, profileId) : null;
        if (!record) throw new Error('created campaign not readable');
        // Stored for replay: the owner's own detail only — no secrets (ADR-034).
        await c.query(
          `UPDATE http_idempotency_keys
              SET status = 'completed', response_status = 201, response_json = $2
            WHERE id = $1`,
          [keyId, JSON.stringify({ data: toDetail(record) })],
        );
        return { kind: 'created', record };
      });
    },

    async update(campaignId, profileId, expectedVersion, changes: UpdateCampaignBody, requestId) {
      return inTransaction(pool, async (c): Promise<UpdateResult> => {
        const row = await lockForCaller(c, campaignId, profileId);
        if (!row || row.deleted_at) return { kind: 'not_found' };
        const view = toRecord(row, profileId);
        if (!view) return { kind: 'not_found' };
        if (!can(view.access, 'campaign.update')) {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'campaign.update',
            outcome: 'denied',
            requestId,
          });
          return { kind: 'forbidden' };
        }
        if (view.version !== expectedVersion) return { kind: 'stale' };

        const target = changes.status ?? view.status;
        const others = (['name', 'description', 'rulesetId', 'settings'] as const).filter(
          (k) => changes[k] !== undefined,
        );
        if (view.status === 'archived' && (target !== 'active' || others.length > 0)) {
          return { kind: 'invalid_state', message: 'Unarchive the campaign before changing it.' };
        }
        if (!canTransition(view.status, target)) {
          return {
            kind: 'invalid_state',
            message: `A ${view.status} campaign cannot become ${target}.`,
          };
        }
        if (changes.rulesetId !== undefined && changes.rulesetId !== view.rulesetId) {
          if (view.status !== 'draft') {
            return {
              kind: 'invalid_state',
              message: 'The ruleset can only be changed while the campaign is a draft.',
            };
          }
          if (changes.rulesetId && !(await rulesetExists(c, changes.rulesetId))) {
            return { kind: 'invalid_ruleset' };
          }
        }
        const settings = mergeCampaignSettings(view.settings, changes.settings);
        await c.query(
          `UPDATE campaigns
              SET name = $2, description = $3, status = $4, ruleset_id = $5, settings = $6,
                  archived_at = CASE WHEN $4 = 'archived' AND status <> 'archived' THEN now()
                                     WHEN $4 <> 'archived' THEN NULL ELSE archived_at END,
                  version = version + 1, updated_at = now()
            WHERE id = $1`,
          [
            campaignId,
            changes.name ?? view.name,
            changes.description ?? view.description,
            target,
            changes.rulesetId === undefined ? view.rulesetId : changes.rulesetId,
            JSON.stringify(settings),
          ],
        );
        const action =
          target !== view.status
            ? target === 'archived'
              ? 'campaign.archive'
              : view.status === 'archived'
                ? 'campaign.unarchive'
                : 'campaign.activate'
            : 'campaign.update';
        await audit(c, {
          actor: profileId,
          campaignId,
          action,
          outcome: 'success',
          requestId,
          // Field NAMES only — never values (names/descriptions are user content).
          metadata: { fields: [...others, ...(changes.status ? ['status'] : [])] },
        });
        const fresh = await lockForCaller(c, campaignId, profileId);
        const record = fresh ? toRecord(fresh, profileId) : null;
        if (!record) throw new Error('updated campaign not readable');
        return { kind: 'ok', record };
      });
    },

    async softDelete(campaignId, profileId, expectedVersion, requestId) {
      return inTransaction(pool, async (c): Promise<DeleteResult> => {
        const row = await lockForCaller(c, campaignId, profileId);
        if (!row || row.deleted_at) return { kind: 'not_found' };
        const view = toRecord(row, profileId);
        if (!view) return { kind: 'not_found' };
        if (!can(view.access, 'campaign.delete')) {
          await audit(c, {
            actor: profileId,
            campaignId,
            action: 'campaign.delete',
            outcome: 'denied',
            requestId,
          });
          return { kind: 'forbidden' };
        }
        if (expectedVersion !== null && view.version !== expectedVersion) return { kind: 'stale' };
        // Soft delete only: rows, members and assets stay for the restore window; a
        // separate reviewed cleanup job handles permanent removal (API_CONTRACTS §5.5).
        // Every player's character is saved to their own library first (owner request
        // 2026-11-24): deleting a campaign never takes a character with it.
        await saveCharactersToLibraries(c, campaignId, 'campaign_deleted');
        await c.query(
          `UPDATE campaigns SET deleted_at = now(), version = version + 1, updated_at = now()
            WHERE id = $1`,
          [campaignId],
        );
        await audit(c, {
          actor: profileId,
          campaignId,
          action: 'campaign.delete',
          outcome: 'success',
          requestId,
        });
        return { kind: 'ok' };
      });
    },

    async clearUntouchedDrafts(profileId, requestId) {
      const r = await pool.query<{ id: string }>(
        `SELECT c.id FROM campaigns c
          WHERE c.owner_profile_id = $1 AND c.deleted_at IS NULL AND NOT c.is_library
            AND c.status = 'draft' AND c.name = $2
            AND c.created_at < now() - interval '1 minute'
            AND NOT EXISTS (SELECT 1 FROM campaign_stories s WHERE s.campaign_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM campaign_members m
                             WHERE m.campaign_id = c.id AND m.profile_id <> $1)
            AND NOT EXISTS (SELECT 1 FROM actors a WHERE a.campaign_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM scenes x WHERE x.campaign_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM campaign_invites i WHERE i.campaign_id = c.id)`,
        [profileId, NEW_CAMPAIGN_NAME],
      );
      let n = 0;
      for (const { id } of r.rows) {
        if ((await this.softDelete(id, profileId, null, requestId)).kind === 'ok') n += 1;
      }
      return n;
    },

    async restore(campaignId, profileId, requestId) {
      return inTransaction(pool, async (c): Promise<RestoreResult> => {
        const r = await c.query<DetailRow & { in_window: boolean }>(
          `${DETAIL_SELECT.replace('SELECT c.id,', `SELECT (c.deleted_at > now() - ${RESTORE_INTERVAL}) AS in_window, c.id,`)}
            WHERE c.id = $1 FOR UPDATE OF c`,
          [campaignId, profileId],
        );
        const row = r.rows[0];
        // Deleted campaigns are visible to their owner only: anyone else gets 404, not 403.
        const access = row
          ? accessFromRow(campaignId, profileId, {
              status: row.status,
              ownerProfileId: row.owner_profile_id,
              role: row.member_role,
              isActive: row.member_role !== null,
              permissions: row.member_permissions,
            })
          : null;
        if (!row || !access || !can(access, 'campaign.restore')) return { kind: 'not_found' };
        if (!row.deleted_at)
          return { kind: 'invalid_state', message: 'This campaign is not deleted.' };
        if (!row.in_window) {
          return {
            kind: 'invalid_state',
            message: 'The restore window for this campaign has passed.',
          };
        }
        await c.query(
          `UPDATE campaigns SET deleted_at = NULL, version = version + 1, updated_at = now()
            WHERE id = $1`,
          [campaignId],
        );
        await dropUntouchedSavedCopies(c, campaignId);
        await audit(c, {
          actor: profileId,
          campaignId,
          action: 'campaign.restore',
          outcome: 'success',
          requestId,
        });
        const fresh = await lockForCaller(c, campaignId, profileId);
        const record = fresh ? toRecord(fresh, profileId) : null;
        if (!record) throw new Error('restored campaign not readable');
        return { kind: 'ok', record };
      });
    },
  };
}
