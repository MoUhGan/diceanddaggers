import { z } from 'zod';

/**
 * Campaign invitation contracts (API_CONTRACTS.md §5.9, AUTH_AND_PERMISSIONS.md §6.1) —
 * T1.14 create/list/revoke. Redemption (§5.10) is T1.15.
 */

export const INVITABLE_ROLES = ['co_dm', 'player', 'spectator'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export const INVITE_DEFAULTS = { invitedRole: 'player', expiresInHours: 168, maxUses: 1 } as const;
export const INVITE_MAX_HOURS = 720; // 30 days
export const INVITE_MAX_USES = 20;
/** Open (usable) invitations allowed per campaign at once. */
export const INVITE_OPEN_LIMIT = 25;
/** New invitations one person may create per rolling hour. */
export const INVITE_CREATE_PER_HOUR = 20;

/** The one-time code: 32 random bytes, base64url without padding (43 chars). */
export const INVITE_CODE_RE = /^[A-Za-z0-9_-]{43}$/;

export const CreateInviteRequest = z
  .object({
    invitedRole: z.enum(INVITABLE_ROLES).default(INVITE_DEFAULTS.invitedRole),
    expiresInHours: z
      .number()
      .int()
      .min(1)
      .max(INVITE_MAX_HOURS)
      .default(INVITE_DEFAULTS.expiresInHours),
    maxUses: z.number().int().min(1).max(INVITE_MAX_USES).default(INVITE_DEFAULTS.maxUses),
  })
  .strict();
export type CreateInviteRequest = z.input<typeof CreateInviteRequest>;
export type CreateInviteBody = z.output<typeof CreateInviteRequest>;

export const InviteStatus = z.enum(['open', 'expired', 'revoked', 'used_up']);
export type InviteStatus = z.infer<typeof InviteStatus>;

/** Safe invitation metadata. Never the code or its hash. */
export const InviteSummary = z
  .object({
    id: z.uuid(),
    invitedRole: z.enum(INVITABLE_ROLES),
    status: InviteStatus,
    expiresAt: z.string(),
    maxUses: z.number().int(),
    usesCount: z.number().int(),
    revokedAt: z.string().nullable(),
    createdAt: z.string(),
    createdBy: z.object({ profileId: z.uuid(), displayName: z.string() }).strict(),
  })
  .strict();
export type InviteSummary = z.infer<typeof InviteSummary>;

/**
 * `POST …/invites` → 201. `inviteCode`/`inviteUrl` are present ONLY in the first
 * response; an idempotent replay returns them as null with `codeUnavailable: true`
 * (the code is never stored, so it cannot be shown again — make a new invite instead).
 */
export const CreatedInvite = InviteSummary.extend({
  inviteCode: z.string().regex(INVITE_CODE_RE).nullable(),
  inviteUrl: z.string().nullable(),
  codeUnavailable: z.boolean(),
}).strict();
export type CreatedInvite = z.infer<typeof CreatedInvite>;

/**
 * One invite in the manager's list. `inviteCode`/`inviteUrl` are set for OPEN invites whose code
 * is stored (encrypted) — null for used-up, expired, revoked or older invites.
 */
export const InviteListItem = InviteSummary.extend({
  inviteCode: z.string().regex(INVITE_CODE_RE).nullable(),
  inviteUrl: z.string().nullable(),
}).strict();
export type InviteListItem = z.infer<typeof InviteListItem>;

export const InviteListResponse = z
  .object({
    data: z.array(InviteListItem),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type InviteListResponse = z.infer<typeof InviteListResponse>;

export function inviteStatus(
  i: {
    revokedAt: Date | string | null;
    expiresAt: Date | string;
    usesCount: number;
    maxUses: number;
  },
  now = new Date(),
): InviteStatus {
  if (i.revokedAt) return 'revoked';
  if (i.usesCount >= i.maxUses) return 'used_up';
  if (new Date(i.expiresAt).getTime() <= now.getTime()) return 'expired';
  return 'open';
}

// ---------------------------------------------------------------------------
// Redemption (T1.15) — API_CONTRACTS.md §5.10, AUTH_AND_PERMISSIONS.md §6.2
// ---------------------------------------------------------------------------

export const RedeemInviteRequest = z
  .object({ inviteCode: z.string().regex(INVITE_CODE_RE) })
  .strict();
export type RedeemInviteRequest = z.infer<typeof RedeemInviteRequest>;

/** `joined: false` = already a member: nothing was consumed and nothing changed. */
export const RedeemInviteResult = z
  .object({
    campaignId: z.uuid(),
    campaignName: z.string(),
    myRole: z.enum(['dm', 'co_dm', 'player', 'spectator']),
    joined: z.boolean(),
  })
  .strict();
export type RedeemInviteResult = z.infer<typeof RedeemInviteResult>;

/** The single, deliberately generic answer for any unusable code. */
export const INVITE_INVALID_MESSAGE =
  'This invitation link is not valid any more. Ask for a new one.';
