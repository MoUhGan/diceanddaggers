import { z } from 'zod';

/**
 * Campaign list contracts: `GET /api/campaigns` (API_CONTRACTS.md §5.1).
 * Introduced read-only in T1.11 for the dashboard; create/edit/delete arrive in T1.12.
 */

/** Campaign-scoped membership roles (DATABASE_SCHEMA.md §2). */
export const CAMPAIGN_ROLES = ['dm', 'co_dm', 'player', 'spectator'] as const;
export type CampaignRole = (typeof CAMPAIGN_ROLES)[number];

export function isCampaignRole(value: unknown): value is CampaignRole {
  return typeof value === 'string' && (CAMPAIGN_ROLES as readonly string[]).includes(value);
}

export const CAMPAIGN_STATUSES = ['draft', 'active', 'archived'] as const;
export const CampaignStatus = z.enum(CAMPAIGN_STATUSES);
export type CampaignStatus = z.infer<typeof CampaignStatus>;

export const LIST_LIMIT_DEFAULT = 25;
export const LIST_LIMIT_MAX = 100;

/** What a member may see about a campaign on the dashboard. No notes, no hidden data. */
export const CampaignSummary = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    status: CampaignStatus,
    rulesetId: z.uuid().nullable(),
    updatedAt: z.string(),
    myRole: z.enum(CAMPAIGN_ROLES),
    /** True only for the protected owner DM. */
    isOwner: z.boolean(),
    /** Whether the caller may edit campaign settings (owner only until co-DM grants, T1.13). */
    canEdit: z.boolean(),
  })
  .strict();
export type CampaignSummary = z.infer<typeof CampaignSummary>;

/** Query string. `role` and similar are rejected: access is never taken from the request. */
export const CampaignListQuery = z
  .object({
    status: CampaignStatus.optional(),
    limit: z.coerce.number().int().min(1).max(LIST_LIMIT_MAX).default(LIST_LIMIT_DEFAULT),
    cursor: z.string().min(1).max(200).optional(),
  })
  .strict();
export type CampaignListQuery = z.infer<typeof CampaignListQuery>;

export const CampaignListResponse = z
  .object({
    data: z.array(CampaignSummary),
    page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type CampaignListResponse = z.infer<typeof CampaignListResponse>;
