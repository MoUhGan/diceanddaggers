import type { CampaignRole, CampaignStatus } from '@vtt/shared';
import type pg from 'pg';
import type { CampaignRow, CampaignStore } from './campaign-routes.js';

/**
 * PostgreSQL campaign reads (T1.11). The caller's profile id comes from the verified
 * token; owner OR active membership is required, soft-deleted campaigns never appear.
 */

type Row = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  ruleset_id: string | null;
  updated_at: Date;
  updated_micros: string;
  my_role: CampaignRole;
  is_owner: boolean;
};

const MICROS = `(extract(epoch FROM c.updated_at) * 1000000)::bigint`;

export function createCampaignStore(pool: pg.Pool): CampaignStore {
  return {
    async listForProfile(profileId, { status, limit, after }) {
      const r = await pool.query<Row>(
        `SELECT c.id, c.name, c.description, c.status, c.ruleset_id, c.updated_at,
                ${MICROS}::text AS updated_micros,
                CASE WHEN c.owner_profile_id = $1 THEN 'dm' ELSE m.role END AS my_role,
                (c.owner_profile_id = $1) AS is_owner
           FROM campaigns c
           LEFT JOIN campaign_members m
             ON m.campaign_id = c.id AND m.profile_id = $1 AND m.is_active
          WHERE c.deleted_at IS NULL
            AND (c.owner_profile_id = $1 OR m.profile_id IS NOT NULL)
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
      }));
    },
  };
}
