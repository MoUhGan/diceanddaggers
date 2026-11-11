import type { CharacterSheet, CreationStatus } from '@vtt/shared';

/**
 * Character status wording (CHARACTER_SHEETS.md / Amendment Set 2 B-02, UI_UX_SPEC.md §6.1).
 * Presentation only: the status always comes from the server.
 */
export const STATUS_TEXT: Record<CreationStatus, string> = {
  draft: 'Draft',
  ready: 'Ready',
  pending_review: 'Awaiting Approval',
  approved: 'Approved',
  changes_requested: 'Changes Requested',
  rejected: 'Rejected',
  retired: 'Retired',
};

/** What the owner should do next, in one short sentence. */
export function nextStep(status: CreationStatus): string {
  switch (status) {
    case 'draft':
      return 'Fill in the required fields, then mark it ready.';
    case 'changes_requested':
      return 'The DM asked for changes. Fix them and submit again.';
    case 'pending_review':
      return 'Waiting for the DM to review it.';
    case 'ready':
    case 'approved':
      return 'Ready to play.';
    case 'rejected':
      return 'The DM rejected this character.';
    case 'retired':
      return 'This character is retired.';
  }
}

export const FIELD_TEXT: Record<string, string> = {
  name: 'Name',
  classLabel: 'Class or role',
  level: 'Level',
  'abilityScores.str': 'Strength',
  'abilityScores.dex': 'Dexterity',
  'abilityScores.con': 'Constitution',
  'abilityScores.int': 'Intelligence',
  'abilityScores.wis': 'Wisdom',
  'abilityScores.cha': 'Charisma',
  armorClass: 'Armor Class',
  'speed.walk': 'Walking speed',
};

/** The character a player should be pointed at first: selected, else most recently changed. */
export function primaryCharacter(own: readonly CharacterSheet[]): CharacterSheet | null {
  const live = own.filter((c) => c.status !== 'retired');
  return (
    live.find((c) => c.isSelected) ??
    [...live].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ??
    null
  );
}
