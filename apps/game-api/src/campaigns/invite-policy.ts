import { hasGrant, type InvitableRole } from '@vtt/shared';
import type { Actor } from './member-policy.js';

/**
 * Invitation policy (AUTH_AND_PERMISSIONS.md §5.2, §6.1) — pure, unit-tested.
 * Owner: invites co-DMs, players and spectators. Co-DM with `invites.manage_limited`:
 * players and spectators only, and may only see/revoke those invitations.
 */

export function isInviteManager(a: Actor): boolean {
  return (
    a.isOwner || (a.role === 'co_dm' && hasGrant(a.permissions, a.role, 'invites.manage_limited'))
  );
}

export function invitableRoles(a: Actor): readonly InvitableRole[] {
  if (a.isOwner) return ['co_dm', 'player', 'spectator'];
  if (isInviteManager(a)) return ['player', 'spectator'];
  return [];
}

export function mayHandleInviteFor(a: Actor, role: InvitableRole): boolean {
  return invitableRoles(a).includes(role);
}
