import type { InvitableRole } from '@vtt/shared';
import { can, type Standing } from '../security/capabilities.js';

/**
 * Invitation policy (AUTH_AND_PERMISSIONS.md §5.2, §6.1), expressed through the shared
 * capability evaluator. Owner: invites co-DMs, players and spectators. Co-DM with
 * `invites.manage_limited`: players and spectators only, and may only see/revoke those.
 */

export function isInviteManager(a: Standing): boolean {
  return can(a, 'invites.manage');
}

export function invitableRoles(a: Standing): readonly InvitableRole[] {
  if (can(a, 'invites.manage_any_role')) return ['co_dm', 'player', 'spectator'];
  if (can(a, 'invites.manage')) return ['player', 'spectator'];
  return [];
}

export function mayHandleInviteFor(a: Standing, role: InvitableRole): boolean {
  return invitableRoles(a).includes(role);
}
