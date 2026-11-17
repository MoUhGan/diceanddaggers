import { hasGrant, type CampaignRole, type CampaignStatus } from '@vtt/shared';

/**
 * The single capability evaluator (AUTH_AND_PERMISSIONS.md §5.2 matrix, §7).
 *
 * Every route and store asks `can(access, capability)`; no code checks roles or grants
 * by hand. Capabilities are added here as features arrive — never a wildcard. Grants only
 * count for the role they belong to (`hasGrant` re-filters stored JSON every time).
 *
 * Campaign STATE rules (archived = read-only, etc.) are not permissions: they are
 * checked separately and answered with 409, after the permission check.
 */

export const CAPABILITIES = [
  /** See the campaign overview (any active member). */
  'campaign.read',
  /** Rename, change status/settings/ruleset (owner only — §5.2 row 2). */
  'campaign.update',
  /** Soft-delete (owner only). */
  'campaign.delete',
  /** Restore within the window (owner only). */
  'campaign.restore',
  /** See the roster: names and roles (any active member). */
  'members.read',
  /** See admin fields and former members; manage members within member-policy limits. */
  'members.manage',
  /** Manage co-DMs too and grant co-DM permissions (owner only). */
  'members.manage_any_role',
  /** Create, edit, archive scenes and see every scene (owner, or co-DM with scene.manage). */
  'scenes.manage',
  /** Upload, list all and delete campaign images (owner, or co-DM with scene.manage). */
  'assets.manage',
  /** Create/list/revoke player and spectator invitations. */
  'invites.manage',
  /** Also invite co-DMs and see/revoke co-DM invitations (owner only). */
  'invites.manage_any_role',
  /** See and edit every player character in full (owner, or co-DM with actor.manage_all). */
  'characters.manage_all',
  /** Review submitted player characters (owner, or co-DM with characters.review). */
  'characters.review',
  /** Issue and revoke play waivers for unfinished characters (owner only) — T2.12. */
  'characters.waive',
  /** Run combat: start/end, add, edit, hidden combatants, notes (owner, or co-DM with combat.manage) — MVP-3. */
  'combat.manage',
  /** Read the campaign story (owner, or co-DM with dm_notes.read). */
  'story.read',
  /** Change the campaign story (owner, or co-DM with dm_notes.write). */
  'story.write',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** The caller's resolved standing in one campaign (only ever built by campaign-access). */
export type CampaignAccess = {
  campaignId: string;
  profileId: string;
  status: CampaignStatus;
  isOwner: boolean;
  /** `dm` for the owner; otherwise the ACTIVE membership role. */
  role: CampaignRole;
  /** Raw stored grants; interpreted only through `hasGrant`. */
  permissions: unknown;
};

/** What `can` needs to know about the caller. */
export type Standing = Pick<CampaignAccess, 'isOwner' | 'role' | 'permissions'>;

const coDmWith = (a: Standing, grant: Parameters<typeof hasGrant>[2]) =>
  a.role === 'co_dm' && hasGrant(a.permissions, a.role, grant);

export function can(a: Standing, capability: Capability): boolean {
  switch (capability) {
    case 'campaign.read':
    case 'members.read':
      return true; // an access object exists only for the owner or an active member
    case 'campaign.update':
    case 'campaign.delete':
    case 'campaign.restore':
    case 'invites.manage_any_role':
    case 'members.manage_any_role':
    case 'characters.waive':
      return a.isOwner;
    case 'members.manage':
      return a.isOwner || coDmWith(a, 'members.manage_limited');
    case 'invites.manage':
      return a.isOwner || coDmWith(a, 'invites.manage_limited');
    case 'characters.manage_all':
      return a.isOwner || coDmWith(a, 'actor.manage_all');
    case 'characters.review':
      return a.isOwner || coDmWith(a, 'characters.review');
    case 'assets.manage':
    case 'scenes.manage':
      return a.isOwner || coDmWith(a, 'scene.manage');
    case 'combat.manage':
      return a.isOwner || coDmWith(a, 'combat.manage');
    case 'story.read':
      return a.isOwner || coDmWith(a, 'dm_notes.read');
    case 'story.write':
      return a.isOwner || coDmWith(a, 'dm_notes.write');
  }
}
