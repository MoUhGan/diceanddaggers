import type { Queryable } from './campaign-access.js';

/**
 * Resource-ancestry resolver (AUTH_AND_PERMISSIONS.md §7 "mandatory database query
 * convention"): a campaign-scoped resource is ONLY ever looked up together with the
 * campaign id from the (already authorized) URL. A guessed id that belongs to another
 * campaign is simply "not found" — never fetched by global id and then compared.
 *
 * Each kind is an allowlisted (table, id column) pair; table names never come from
 * input. New kinds (scene, token, actor …) are added here as their phases arrive.
 */

const RESOURCES = {
  invite: { table: 'campaign_invites', idColumn: 'id', idType: 'uuid' },
  member: { table: 'campaign_members', idColumn: 'profile_id', idType: 'uuid' },
} as const;

export type ResourceKind = keyof typeof RESOURCES;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fetch `columns` of one resource inside `campaignId`, optionally `FOR UPDATE`.
 * `columns` must be a static, code-defined list (never user input).
 */
export async function resolveInCampaign<T extends Record<string, unknown>>(
  db: Queryable,
  campaignId: string,
  kind: ResourceKind,
  id: string,
  columns: readonly string[],
  opts: { forUpdate?: boolean } = {},
): Promise<T | null> {
  const spec = RESOURCES[kind];
  if (!UUID_RE.test(id) || !UUID_RE.test(campaignId)) return null;
  for (const c of columns) {
    if (!/^[a-z_]+$/.test(c)) throw new Error(`invalid column name: ${c}`);
  }
  const r = await db.query<T>(
    `SELECT ${columns.join(', ')} FROM ${spec.table}
      WHERE ${spec.idColumn} = $1::${spec.idType} AND campaign_id = $2::uuid
      ${opts.forUpdate ? 'FOR UPDATE' : ''}`,
    [id, campaignId],
  );
  return r.rows[0] ?? null;
}
