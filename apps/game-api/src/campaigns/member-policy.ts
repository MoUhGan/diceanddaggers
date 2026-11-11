import {
  effectivePermissions,
  GRANTS_FOR_ROLE,
  noGrants,
  type CampaignRole,
  type GrantName,
  type MemberPermissions,
  type UpdateMemberBody,
} from '@vtt/shared';
import { can } from '../security/capabilities.js';

/**
 * Membership management policy (AUTH_AND_PERMISSIONS.md §5.2–§5.3, API_CONTRACTS.md
 * §5.7–§5.8) — pure functions, so every rule is unit-tested without a database.
 *
 * - The owner manages every non-owner member: role, applicable grants, (de)activation.
 * - A co-DM with `members.manage_limited` manages ONLY players and spectators, may switch
 *   them between those two roles and toggle spectator grants; never co-DMs, never
 *   co-DM grants, never themselves.
 * - The owner's membership is never changed, demoted, deactivated or removed here.
 * - Anyone except the owner may leave (deactivate their own membership).
 */

export type Actor = {
  profileId: string;
  role: CampaignRole;
  isOwner: boolean;
  permissions: unknown;
};

export type Target = {
  profileId: string;
  role: CampaignRole;
  isOwner: boolean;
  isActive: boolean;
  permissions: unknown;
};

export function isMemberManager(a: Actor): boolean {
  return can(a, 'members.manage');
}

const LOWER_ROLES: readonly CampaignRole[] = ['player', 'spectator'];

export function canManage(a: Actor, t: Target): boolean {
  if (t.isOwner || a.profileId === t.profileId) return false;
  if (can(a, 'members.manage_any_role')) return true;
  return isMemberManager(a) && LOWER_ROLES.includes(t.role);
}

export type Denial =
  { kind: 'forbidden'; message: string } | { kind: 'invalid'; field: string; message: string };

export type MemberChange = {
  role: CampaignRole;
  permissions: MemberPermissions;
  isActive: boolean;
  /** For the audit log: what changed (names, never secrets). */
  summary: {
    fromRole?: CampaignRole;
    toRole?: CampaignRole;
    grants: GrantName[];
    isActive?: boolean;
  };
};

const OWNER_PROTECTED = 'The campaign owner’s membership cannot be changed.';

export function decideUpdate(
  a: Actor,
  t: Target,
  body: UpdateMemberBody,
): { ok: MemberChange } | { deny: Denial } {
  if (t.isOwner) return { deny: { kind: 'forbidden', message: OWNER_PROTECTED } };
  if (a.profileId === t.profileId) {
    return { deny: { kind: 'forbidden', message: 'You cannot change your own membership.' } };
  }
  if (!canManage(a, t)) {
    return { deny: { kind: 'forbidden', message: 'You cannot manage this member.' } };
  }
  const newRole = body.role ?? t.role;
  if (!can(a, 'members.manage_any_role') && !LOWER_ROLES.includes(newRole)) {
    return {
      deny: { kind: 'forbidden', message: 'Co-DMs can only manage players and spectators.' },
    };
  }

  // A role change starts from no grants: powers never carry over between roles.
  const roleChanged = newRole !== t.role;
  const before = effectivePermissions(t.permissions, t.role).grants;
  const grants = roleChanged ? noGrants() : { ...before };
  const allowed = GRANTS_FOR_ROLE[newRole];
  for (const [name, value] of Object.entries(body.permissions?.grants ?? {}) as [
    GrantName,
    boolean | undefined,
  ][]) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) {
      if (value) {
        return {
          deny: {
            kind: 'invalid',
            field: `permissions.grants.${name}`,
            message: 'This permission is not available for that role.',
          },
        };
      }
      continue;
    }
    if (!can(a, 'members.manage_any_role') && !name.startsWith('spectator.')) {
      return {
        deny: { kind: 'forbidden', message: 'Only the owner can change co-DM permissions.' },
      };
    }
    grants[name] = value;
  }

  const isActive = body.isActive ?? t.isActive;
  const changedGrants = (Object.keys(grants) as GrantName[]).filter((g) => grants[g] !== before[g]);
  return {
    ok: {
      role: newRole,
      permissions: { schemaVersion: 1, grants },
      isActive,
      summary: {
        ...(roleChanged ? { fromRole: t.role, toRole: newRole } : {}),
        grants: changedGrants,
        ...(isActive !== t.isActive ? { isActive } : {}),
      },
    },
  };
}

/** DELETE: deactivate a member, or leave when the target is yourself. */
export function decideDeactivate(
  a: Actor,
  t: Target,
): { ok: { leaving: boolean } } | { deny: Denial } {
  if (t.isOwner) {
    return {
      deny: {
        kind: 'forbidden',
        message:
          a.profileId === t.profileId
            ? 'The campaign owner cannot leave their own campaign.'
            : OWNER_PROTECTED,
      },
    };
  }
  if (a.profileId === t.profileId) return { ok: { leaving: true } };
  if (!canManage(a, t)) {
    return { deny: { kind: 'forbidden', message: 'You cannot manage this member.' } };
  }
  return { ok: { leaving: false } };
}
