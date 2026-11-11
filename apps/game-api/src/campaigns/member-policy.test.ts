import { noGrants } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import {
  canManage,
  decideDeactivate,
  decideUpdate,
  isMemberManager,
  type Actor,
  type Target,
} from './member-policy.js';

const grants = (on: string[]) => ({
  schemaVersion: 1,
  grants: { ...noGrants(), ...Object.fromEntries(on.map((g) => [g, true])) },
});

const owner: Actor = { profileId: 'owner', role: 'dm', isOwner: true, permissions: {} };
const manager: Actor = {
  profileId: 'mgr',
  role: 'co_dm',
  isOwner: false,
  permissions: grants(['members.manage_limited']),
};
const plainCoDm: Actor = { profileId: 'codm', role: 'co_dm', isOwner: false, permissions: {} };
const playerActor: Actor = { profileId: 'p1', role: 'player', isOwner: false, permissions: {} };

const t = (profileId: string, role: Target['role'], extra: Partial<Target> = {}): Target => ({
  profileId,
  role,
  isOwner: false,
  isActive: true,
  permissions: {},
  ...extra,
});
const ownerTarget = t('owner', 'dm', { isOwner: true });

describe('who may manage whom (T1.13)', () => {
  it('owner manages everyone but themselves; limited co-DM manages players/spectators only', () => {
    expect(isMemberManager(owner)).toBe(true);
    expect(isMemberManager(manager)).toBe(true);
    expect(isMemberManager(plainCoDm)).toBe(false);
    expect(isMemberManager(playerActor)).toBe(false);
    // A grant stored on a player is meaningless: grants only count for their role.
    expect(
      isMemberManager({ ...playerActor, permissions: grants(['members.manage_limited']) }),
    ).toBe(false);

    expect(canManage(owner, t('x', 'co_dm'))).toBe(true);
    expect(canManage(owner, ownerTarget)).toBe(false);
    expect(canManage(manager, t('x', 'player'))).toBe(true);
    expect(canManage(manager, t('x', 'spectator'))).toBe(true);
    expect(canManage(manager, t('x', 'co_dm'))).toBe(false);
    expect(canManage(manager, t('mgr', 'co_dm'))).toBe(false);
    expect(canManage(plainCoDm, t('x', 'player'))).toBe(false);
  });
});

describe('decideUpdate (T1.13)', () => {
  it('owner promotes a player to co-DM with grants; role change starts from no grants', () => {
    const r = decideUpdate(owner, t('x', 'player'), {
      role: 'co_dm',
      permissions: { schemaVersion: 1, grants: { 'scene.manage': true } },
    });
    expect('ok' in r && r.ok.role).toBe('co_dm');
    if (!('ok' in r)) throw new Error('denied');
    expect(r.ok.permissions.grants['scene.manage']).toBe(true);
    expect(r.ok.permissions.grants['fog.manage']).toBe(false);
    expect(r.ok.summary).toMatchObject({
      fromRole: 'player',
      toRole: 'co_dm',
      grants: ['scene.manage'],
    });
  });

  it('demoting a co-DM drops every co-DM grant', () => {
    const r = decideUpdate(
      owner,
      t('x', 'co_dm', { permissions: grants(['scene.manage', 'fog.manage']) }),
      {
        role: 'player',
      },
    );
    if (!('ok' in r)) throw new Error('denied');
    expect(Object.values(r.ok.permissions.grants).every((v) => v === false)).toBe(true);
    expect(r.ok.summary.grants.sort()).toEqual(['fog.manage', 'scene.manage']);
  });

  it('refuses grants that do not fit the role (422) but tolerates explicit false', () => {
    const bad = decideUpdate(owner, t('x', 'player'), {
      permissions: { schemaVersion: 1, grants: { 'scene.manage': true } },
    });
    expect(bad).toEqual({
      deny: {
        kind: 'invalid',
        field: 'permissions.grants.scene.manage',
        message: 'This permission is not available for that role.',
      },
    });
    const fine = decideUpdate(owner, t('x', 'player'), {
      permissions: { schemaVersion: 1, grants: { 'scene.manage': false } },
    });
    expect('ok' in fine).toBe(true);
  });

  it('owner membership is untouchable; nobody edits themselves', () => {
    for (const actor of [owner, manager]) {
      const r = decideUpdate(actor, ownerTarget, { role: 'player' });
      expect('deny' in r && r.deny.kind).toBe('forbidden');
    }
    const self = decideUpdate(manager, t('mgr', 'co_dm'), {
      permissions: { schemaVersion: 1, grants: { 'scene.manage': true } },
    });
    expect('deny' in self && self.deny.message).toBe('You cannot change your own membership.');
  });

  it('limited co-DM: player↔spectator and spectator grants only', () => {
    const ok = decideUpdate(manager, t('x', 'player'), {
      role: 'spectator',
      permissions: { schemaVersion: 1, grants: { 'spectator.chat_public': true } },
    });
    if (!('ok' in ok)) throw new Error('denied');
    expect(ok.ok.permissions.grants['spectator.chat_public']).toBe(true);

    for (const body of [
      { role: 'co_dm' as const },
      { permissions: { schemaVersion: 1 as const, grants: { 'members.manage_limited': true } } },
    ]) {
      const r = decideUpdate(
        manager,
        t('x', 'player', { role: body.role ? 'player' : 'spectator' }),
        body,
      );
      expect('deny' in r, JSON.stringify(body)).toBe(true);
    }
    expect('deny' in decideUpdate(manager, t('x', 'co_dm'), { isActive: false })).toBe(true);
    expect('deny' in decideUpdate(plainCoDm, t('x', 'player'), { role: 'spectator' })).toBe(true);
    expect('deny' in decideUpdate(playerActor, t('x', 'player'), { role: 'spectator' })).toBe(true);
  });

  it('deactivate/reactivate via isActive', () => {
    const r = decideUpdate(owner, t('x', 'player', { isActive: false }), { isActive: true });
    if (!('ok' in r)) throw new Error('denied');
    expect(r.ok.isActive).toBe(true);
    expect(r.ok.summary.isActive).toBe(true);
  });
});

describe('decideDeactivate (T1.13)', () => {
  it('anyone but the owner may leave; the owner can neither leave nor be removed', () => {
    expect(decideDeactivate(playerActor, t('p1', 'player'))).toEqual({ ok: { leaving: true } });
    expect(decideDeactivate(plainCoDm, t('codm', 'co_dm'))).toEqual({ ok: { leaving: true } });
    const ownerLeave = decideDeactivate(owner, ownerTarget);
    expect('deny' in ownerLeave && ownerLeave.deny.message).toBe(
      'The campaign owner cannot leave their own campaign.',
    );
    expect('deny' in decideDeactivate(manager, ownerTarget)).toBe(true);
  });

  it('removal follows canManage', () => {
    expect(decideDeactivate(owner, t('x', 'co_dm'))).toEqual({ ok: { leaving: false } });
    expect(decideDeactivate(manager, t('x', 'spectator'))).toEqual({ ok: { leaving: false } });
    expect('deny' in decideDeactivate(manager, t('x', 'co_dm'))).toBe(true);
    expect('deny' in decideDeactivate(playerActor, t('x', 'player'))).toBe(true);
  });
});
