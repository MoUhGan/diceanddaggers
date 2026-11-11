import { CREATION_STATUSES, type CharacterSheet } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { STATUS_TEXT, nextStep, primaryCharacter } from './character-labels';

const pc = (id: string, over: Partial<CharacterSheet>) => ({ id, ...over }) as CharacterSheet;

describe('character labels (T2.03)', () => {
  it('every status has a label and a next step', () => {
    for (const s of CREATION_STATUSES) {
      expect(STATUS_TEXT[s]).toBeTruthy();
      expect(nextStep(s)).toBeTruthy();
    }
    expect(STATUS_TEXT.pending_review).toBe('Awaiting Approval');
  });

  it('the primary character is the selected one, else the most recently changed; never retired', () => {
    const a = pc('a', { status: 'draft', isSelected: false, updatedAt: '2026-11-10T00:00:00Z' });
    const b = pc('b', { status: 'draft', isSelected: false, updatedAt: '2026-11-11T00:00:00Z' });
    const c = pc('c', { status: 'ready', isSelected: true, updatedAt: '2026-11-01T00:00:00Z' });
    const r = pc('r', { status: 'retired', isSelected: false, updatedAt: '2026-11-12T00:00:00Z' });
    expect(primaryCharacter([a, b, r])?.id).toBe('b');
    expect(primaryCharacter([a, b, c])?.id).toBe('c');
    expect(primaryCharacter([r])).toBeNull();
    expect(primaryCharacter([])).toBeNull();
  });
});
