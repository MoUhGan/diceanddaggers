import { CreateInviteRequest, inviteStatus, noGrants } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { hashInviteCode, newInviteCode } from './invite-store.js';
import { invitableRoles, isInviteManager, mayHandleInviteFor } from './invite-policy.js';
import type { Actor } from './member-policy.js';

const grant = (g: string) => ({ schemaVersion: 1, grants: { ...noGrants(), [g]: true } });
const owner: Actor = { profileId: 'o', role: 'dm', isOwner: true, permissions: {} };
const inviter: Actor = {
  profileId: 'i',
  role: 'co_dm',
  isOwner: false,
  permissions: grant('invites.manage_limited'),
};
const coDm: Actor = { profileId: 'c', role: 'co_dm', isOwner: false, permissions: {} };
const player: Actor = {
  profileId: 'p',
  role: 'player',
  isOwner: false,
  permissions: grant('invites.manage_limited'),
};

describe('invite policy (T1.14)', () => {
  it('owner invites any role; limited co-DM only players/spectators; nobody else', () => {
    expect(invitableRoles(owner)).toEqual(['co_dm', 'player', 'spectator']);
    expect(invitableRoles(inviter)).toEqual(['player', 'spectator']);
    expect(invitableRoles(coDm)).toEqual([]);
    // A grant stored on a player means nothing: grants only count for their role.
    expect(isInviteManager(player)).toBe(false);
    expect(mayHandleInviteFor(inviter, 'co_dm')).toBe(false);
  });

  it('codes are 256-bit base64url, unique, and hashed with SHA-256', () => {
    const codes = new Set(Array.from({ length: 200 }, newInviteCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashInviteCode('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('defaults and status', () => {
    expect(CreateInviteRequest.parse({})).toEqual({
      invitedRole: 'player',
      expiresInHours: 168,
      maxUses: 1,
    });
    const base = {
      revokedAt: null,
      expiresAt: new Date(Date.now() + 1000),
      usesCount: 0,
      maxUses: 1,
    };
    expect(inviteStatus(base)).toBe('open');
    expect(inviteStatus({ ...base, usesCount: 1 })).toBe('used_up');
    expect(inviteStatus({ ...base, expiresAt: new Date(Date.now() - 1) })).toBe('expired');
    expect(inviteStatus({ ...base, revokedAt: new Date() })).toBe('revoked');
  });
});
