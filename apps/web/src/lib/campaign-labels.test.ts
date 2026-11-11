import { describe, expect, it } from 'vitest';
import { primaryAction, roleLabel } from './campaign-labels';

describe('campaign card wording per role (T1.11)', () => {
  it('labels each role, distinguishing the owner DM', () => {
    expect(roleLabel({ myRole: 'dm', isOwner: true })).toBe('Owner DM');
    expect(roleLabel({ myRole: 'co_dm', isOwner: false })).toBe('Co-DM');
    expect(roleLabel({ myRole: 'player', isOwner: false })).toBe('Player');
    expect(roleLabel({ myRole: 'spectator', isOwner: false })).toBe('Spectator');
  });

  it('gives one clear action per role (UI_UX_SPEC.md §5.2)', () => {
    expect(primaryAction({ myRole: 'dm' })).toBe('Manage Campaign');
    expect(primaryAction({ myRole: 'co_dm' })).toBe('Open Campaign');
    expect(primaryAction({ myRole: 'player' })).toBe('Open Campaign');
    expect(primaryAction({ myRole: 'spectator' })).toBe('View Campaign');
  });
});
