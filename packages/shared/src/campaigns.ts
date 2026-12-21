import { z } from 'zod';
import { COMPLETENESS_PROFILES, DEFAULT_COMPLETENESS_PROFILE } from './characters';
import { codePoints, hasForbiddenChars, normalizeLine, normalizeMultiline } from './text';

/**
 * Campaign contracts: list (T1.11) and lifecycle (T1.12) — API_CONTRACTS.md §5.1–§5.5.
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
    /** Whether the caller may rename/archive/delete/configure it: owner only (AUTH §5.2). */
    canEdit: z.boolean(),
    /** Set only in the owner's `view=deleted` list (restorable campaigns). */
    deletedAt: z.string().nullable(),
  })
  .strict();
export type CampaignSummary = z.infer<typeof CampaignSummary>;

/** Query string. `role` and similar are rejected: access is never taken from the request. */
export const CampaignListQuery = z
  .object({
    status: CampaignStatus.optional(),
    /** `deleted` = the caller's OWN soft-deleted campaigns still inside the restore window. */
    view: z.enum(['current', 'deleted']).default('current'),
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

// ---------------------------------------------------------------------------
// Lifecycle (T1.12)
// ---------------------------------------------------------------------------

export const CAMPAIGN_NAME_MAX = 120;
export const CAMPAIGN_DESCRIPTION_MAX = 5000;
/**
 * The name a campaign gets when the DM picks how to start its story on New campaign (owner
 * request 2026-11-24): the real name comes from the story's title when the story is saved.
 */
export const NEW_CAMPAIGN_NAME = 'New campaign';
/** Soft-deleted campaigns can be restored for this long (DATABASE_SCHEMA.md §8.4 proposal). */
export const RESTORE_WINDOW_DAYS = 30;

export const CampaignName = z
  .string()
  .max(CAMPAIGN_NAME_MAX * 4)
  .transform(normalizeLine)
  .refine((s) => s.length > 0, { message: 'Campaign name cannot be empty.' })
  .refine((s) => codePoints(s) <= CAMPAIGN_NAME_MAX, {
    message: `Campaign name can be at most ${CAMPAIGN_NAME_MAX} characters.`,
  })
  .refine((s) => !hasForbiddenChars(s), {
    message: 'Campaign name contains characters that are not allowed.',
  });

export const CampaignDescription = z
  .string()
  .max(CAMPAIGN_DESCRIPTION_MAX * 4)
  .transform(normalizeMultiline)
  .refine((s) => codePoints(s) <= CAMPAIGN_DESCRIPTION_MAX, {
    message: `Description can be at most ${CAMPAIGN_DESCRIPTION_MAX} characters.`,
  })
  .refine((s) => !hasForbiddenChars(s, true), {
    message: 'Description contains characters that are not allowed.',
  });

/**
 * Campaign settings, schema version 1 — product workflow switches only
 * (CHARACTER_SHEETS.md §3.4 "character readiness" placeholders, enforced from Phase 2;
 * grid unit default for new scenes). Game-rule toggles (`rulesEngine`, GAME_RULES.md §7)
 * are added in their own phase with their own reviewed schema.
 */
export const CAMPAIGN_SETTINGS_VERSION = 1 as const;

/** The on/off character rules (everything in `CharacterSettings` except the profile). */
export const CHARACTER_TOGGLES = [
  'requiredBeforePlay',
  'approvalRequired',
  'creationAllowed',
  'allowMultiplePlayerCharacters',
  'allowTemporaryIncompleteOverride',
  'allowHomebrewAndManualEntries',
  'requireReviewAfterMajorEdit',
] as const;
export type CharacterToggle = (typeof CHARACTER_TOGGLES)[number];

export const CharacterSettings = z
  .object({
    /** What a character needs before it can be marked ready (T2.08, API_CONTRACTS §8.0 E). */
    completenessProfile: z.enum(COMPLETENESS_PROFILES),
    requiredBeforePlay: z.boolean(),
    approvalRequired: z.boolean(),
    creationAllowed: z.boolean(),
    allowMultiplePlayerCharacters: z.boolean(),
    allowTemporaryIncompleteOverride: z.boolean(),
    allowHomebrewAndManualEntries: z.boolean(),
    requireReviewAfterMajorEdit: z.boolean(),
  })
  .strict();
export type CharacterSettings = z.infer<typeof CharacterSettings>;

/**
 * House rule for characters knocked to 0 HP again and again (owner request 2026-11-20).
 * 'none' = the SRD (no limit); 'exhaustion' = each knockdown gives a level of Exhaustion;
 * 'rising_dc' = each knockdown in the same fight raises the death save DC by 5.
 */
export const KNOCKDOWN_RULES = ['none', 'exhaustion', 'rising_dc'] as const;
export type KnockdownRule = (typeof KNOCKDOWN_RULES)[number];

export const CampaignSettingValues = z
  .object({
    gridDistanceUnit: z.enum(['ft', 'm']),
    characters: CharacterSettings,
    knockdownRule: z.enum(KNOCKDOWN_RULES),
    /** The Light weapon's extra attack as a Bonus Action (playtest 2026-12-20: the DM may switch it off). */
    offhandAttacks: z.boolean(),
  })
  .strict();
export type CampaignSettingValues = z.infer<typeof CampaignSettingValues>;

export const DEFAULT_CAMPAIGN_SETTINGS: CampaignSettingValues = {
  gridDistanceUnit: 'ft',
  knockdownRule: 'none',
  offhandAttacks: true,
  characters: {
    completenessProfile: DEFAULT_COMPLETENESS_PROFILE,
    requiredBeforePlay: true,
    approvalRequired: false,
    creationAllowed: true,
    allowMultiplePlayerCharacters: true,
    allowTemporaryIncompleteOverride: false,
    allowHomebrewAndManualEntries: true,
    requireReviewAfterMajorEdit: false,
  },
};

export const CampaignSettings = CampaignSettingValues.extend({
  schemaVersion: z.literal(CAMPAIGN_SETTINGS_VERSION),
});
export type CampaignSettings = z.infer<typeof CampaignSettings>;

/** Partial change: any subset of fields, including a subset of `characters`. Strict. */
export const CampaignSettingsPatch = z
  .object({
    gridDistanceUnit: CampaignSettingValues.shape.gridDistanceUnit.optional(),
    characters: CharacterSettings.partial().strict().optional(),
    knockdownRule: CampaignSettingValues.shape.knockdownRule.optional(),
    offhandAttacks: z.boolean().optional(),
  })
  .strict();
export type CampaignSettingsPatch = z.infer<typeof CampaignSettingsPatch>;

/** Read stored settings defensively (unknown/invalid → defaults). Never throws. */
export function sanitizeCampaignSettings(stored: unknown): CampaignSettings {
  const src = isRecord(stored) ? stored : {};
  const chars = isRecord(src.characters) ? src.characters : {};
  const characters = { ...DEFAULT_CAMPAIGN_SETTINGS.characters };
  for (const k of CHARACTER_TOGGLES) {
    const v = chars[k];
    if (typeof v === 'boolean') characters[k] = v;
  }
  const profile = CharacterSettings.shape.completenessProfile.safeParse(chars.completenessProfile);
  if (profile.success) characters.completenessProfile = profile.data;
  const unit = CampaignSettingValues.shape.gridDistanceUnit.safeParse(src.gridDistanceUnit);
  const knockdown = CampaignSettingValues.shape.knockdownRule.safeParse(src.knockdownRule);
  return {
    schemaVersion: CAMPAIGN_SETTINGS_VERSION,
    gridDistanceUnit: unit.success ? unit.data : DEFAULT_CAMPAIGN_SETTINGS.gridDistanceUnit,
    characters,
    knockdownRule: knockdown.success ? knockdown.data : DEFAULT_CAMPAIGN_SETTINGS.knockdownRule,
    offhandAttacks: src.offhandAttacks !== false,
  };
}

/** Apply a validated patch to current settings, producing a complete v1 document. */
export function mergeCampaignSettings(
  current: CampaignSettings,
  patch: CampaignSettingsPatch | undefined,
): CampaignSettings {
  if (!patch) return current;
  const characters = { ...current.characters };
  for (const k of CHARACTER_TOGGLES) {
    const v = patch.characters?.[k];
    if (typeof v === 'boolean') characters[k] = v;
  }
  if (patch.characters?.completenessProfile) {
    characters.completenessProfile = patch.characters.completenessProfile;
  }
  return {
    schemaVersion: CAMPAIGN_SETTINGS_VERSION,
    gridDistanceUnit: patch.gridDistanceUnit ?? current.gridDistanceUnit,
    characters,
    knockdownRule: patch.knockdownRule ?? current.knockdownRule,
    offhandAttacks: patch.offhandAttacks ?? current.offhandAttacks,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Allowed status moves (API_CONTRACTS.md §5.4). Archiving keeps all data; unarchiving
 * returns the campaign to `active`. Draft campaigns are not archived (delete instead).
 */
export const STATUS_TRANSITIONS: Readonly<Record<CampaignStatus, readonly CampaignStatus[]>> = {
  draft: ['active'],
  active: ['archived'],
  archived: ['active'],
};

export function canTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  return from === to || STATUS_TRANSITIONS[from].includes(to);
}

/** `POST /api/campaigns` body. New campaigns start as `draft`. */
export const CreateCampaignRequest = z
  .object({
    name: CampaignName,
    description: CampaignDescription.optional(),
    rulesetId: z.uuid().nullable().optional(),
    settings: CampaignSettingsPatch.optional(),
  })
  .strict();
export type CreateCampaignRequest = z.input<typeof CreateCampaignRequest>;
export type CreateCampaignBody = z.output<typeof CreateCampaignRequest>;

/** `PATCH /api/campaigns/:id` body (owner only, `If-Match` required). */
export const UpdateCampaignRequest = z
  .object({
    name: CampaignName.optional(),
    description: CampaignDescription.optional(),
    status: CampaignStatus.optional(),
    rulesetId: z.uuid().nullable().optional(),
    settings: CampaignSettingsPatch.optional(),
  })
  .strict()
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: 'Nothing to update.',
  });
export type UpdateCampaignRequest = z.input<typeof UpdateCampaignRequest>;
export type UpdateCampaignBody = z.output<typeof UpdateCampaignRequest>;

/**
 * `GET /api/campaigns/:id` and lifecycle responses. Role-projected: settings are
 * workflow switches members need to know (e.g. whether approval is required) and hold
 * no secret material; DM-only content will live in separate, separately-authorized
 * resources, never in this object.
 */
export const CampaignDetail = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    status: CampaignStatus,
    rulesetId: z.uuid().nullable(),
    settings: CampaignSettings,
    myRole: z.enum(CAMPAIGN_ROLES),
    isOwner: z.boolean(),
    canEdit: z.boolean(),
    /** Whether the caller may create/list/revoke invitations (owner, or co-DM grant). */
    canInvite: z.boolean(),
    /** Whether the caller may create/edit scenes and upload map images (T2.27). */
    canManageScenes: z.boolean(),
    /** Whether the caller may review submitted characters (owner, or co-DM grant) — T2.11. */
    canReviewCharacters: z.boolean(),
    version: z.number().int().nonnegative(),
    createdAt: z.string(),
    updatedAt: z.string(),
    archivedAt: z.string().nullable(),
    /** The player's own character library (owner request 2026-11-23), not a real table. */
    isLibrary: z.boolean().default(false),
  })
  .strict();
export type CampaignDetail = z.infer<typeof CampaignDetail>;
