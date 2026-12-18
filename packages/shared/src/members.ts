import { z } from 'zod';
import { CAMPAIGN_ROLES, type CampaignRole } from './campaigns';

/**
 * Campaign membership contracts (API_CONTRACTS.md §5.6–§5.8, AUTH_AND_PERMISSIONS.md
 * §5.2–§5.3) — T1.13.
 */

/** The allowlisted capability names (AUTH §5.3). No wildcard exists, by design. */
export const GRANT_NAMES = [
  'dm_notes.read',
  'dm_notes.write',
  'scene.manage',
  'fog.manage',
  'combat.manage',
  'actor.manage_all',
  /** Review player characters (approve / request changes / reject) — T2.11, default off. */
  'characters.review',
  'invites.manage_limited',
  'members.manage_limited',
  'handouts.publish',
  'media.moderate',
  'spectator.chat_public',
  'spectator.media_join',
] as const;
export type GrantName = (typeof GRANT_NAMES)[number];

/**
 * Which grants can apply to a role at all. The owner DM needs none (owner powers are
 * implicit and never stored); players have no extra grants in Phase 1.
 */
export const GRANTS_FOR_ROLE: Readonly<Record<CampaignRole, readonly GrantName[]>> = {
  dm: [],
  co_dm: GRANT_NAMES.filter((g) => !g.startsWith('spectator.')),
  player: [],
  spectator: ['spectator.chat_public', 'spectator.media_join'],
};

export const PERMISSIONS_VERSION = 1 as const;

export type Grants = Record<GrantName, boolean>;

export const MemberPermissions = z
  .object({
    schemaVersion: z.literal(PERMISSIONS_VERSION),
    grants: z
      .object(
        Object.fromEntries(GRANT_NAMES.map((g) => [g, z.boolean()])) as Record<
          GrantName,
          z.ZodBoolean
        >,
      )
      .strict(),
  })
  .strict();
export type MemberPermissions = z.infer<typeof MemberPermissions>;

export const noGrants = (): Grants =>
  Object.fromEntries(GRANT_NAMES.map((g) => [g, false])) as Grants;

/**
 * Read stored permissions defensively: only allowlisted names with real booleans, and
 * only those that apply to `role`; everything else is false. A corrupt or hostile
 * stored value can therefore never grant anything.
 */
export function effectivePermissions(stored: unknown, role: CampaignRole): MemberPermissions {
  const grants = noGrants();
  const src =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as { grants?: unknown }).grants
      : undefined;
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const g of GRANTS_FOR_ROLE[role]) {
      if ((src as Record<string, unknown>)[g] === true) grants[g] = true;
    }
  }
  return { schemaVersion: PERMISSIONS_VERSION, grants };
}

export function hasGrant(stored: unknown, role: CampaignRole, grant: GrantName): boolean {
  return effectivePermissions(stored, role).grants[grant];
}

/** Admin-only fields, sent only to the owner or a co-DM member manager. */
export const MemberAdmin = z
  .object({
    isActive: z.boolean(),
    permissions: MemberPermissions,
    joinedAt: z.string(),
    version: z.number().int().nonnegative(),
  })
  .strict();
export type MemberAdmin = z.infer<typeof MemberAdmin>;

/** One roster entry. Never an email, session, preference or invite detail. */
export const MemberSummary = z
  .object({
    profileId: z.uuid(),
    displayName: z.string(),
    role: z.enum(CAMPAIGN_ROLES),
    isOwner: z.boolean(),
    isSelf: z.boolean(),
    /** Whether THIS viewer may manage this member (UI hint; the server re-checks). */
    canManage: z.boolean(),
    /** Last time on a campaign page (owner request 2026-12-18: "last seen"); null = never. */
    lastSeenAt: z.string().nullable(),
    admin: MemberAdmin.nullable(),
  })
  .strict();
export type MemberSummary = z.infer<typeof MemberSummary>;

export const MemberListResponse = z
  .object({
    data: z.array(MemberSummary),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type MemberListResponse = z.infer<typeof MemberListResponse>;

/** Roles a member can be given through the normal route — never `dm` (owner). */
export const ASSIGNABLE_ROLES = ['co_dm', 'player', 'spectator'] as const;

/** `PATCH …/members/:profileId` body. Grants are a partial change; strict throughout. */
export const UpdateMemberRequest = z
  .object({
    role: z.enum(ASSIGNABLE_ROLES).optional(),
    permissions: z
      .object({
        schemaVersion: z.literal(PERMISSIONS_VERSION),
        grants: z
          .object(
            Object.fromEntries(GRANT_NAMES.map((g) => [g, z.boolean().optional()])) as Record<
              GrantName,
              z.ZodOptional<z.ZodBoolean>
            >,
          )
          .strict(),
      })
      .strict()
      .optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.role !== undefined || b.permissions !== undefined || b.isActive !== undefined, {
    message: 'Nothing to update.',
  });
export type UpdateMemberRequest = z.input<typeof UpdateMemberRequest>;
export type UpdateMemberBody = z.output<typeof UpdateMemberRequest>;

/** Display order: owner, co-DMs, players, spectators. */
export const ROLE_ORDER: Readonly<Record<CampaignRole, number>> = {
  dm: 0,
  co_dm: 1,
  player: 2,
  spectator: 3,
};
