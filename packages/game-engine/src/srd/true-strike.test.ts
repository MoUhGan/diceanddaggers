import { describe, expect, it } from 'vitest';
import type { DerivedSheet } from './builder';
import { trueStrike } from './true-strike';

const hero = (level: number, attackBonus: number, proficiencyBonus: number) =>
  ({
    level,
    proficiencyBonus,
    attacks: [{ name: 'Dagger', bonus: 2, damage: '1d4 Piercing' }],
    spellcasting: { attackBonus },
  }) as unknown as DerivedSheet;

describe('True Strike', () => {
  it('is a weapon attack with the spellcasting ability', () => {
    expect(trueStrike(hero(1, 5, 2), 'Dagger')).toEqual({
      toHit: 5,
      damage: [{ dice: '1d4+3', type: 'Piercing' }],
    });
  });
  it('adds Radiant damage from level 5', () => {
    expect(trueStrike(hero(5, 7, 3), 'Dagger')?.damage[1]).toEqual({
      dice: '1d6',
      type: 'Radiant',
    });
    expect(trueStrike(hero(17, 11, 6), 'Dagger')?.damage[1]?.dice).toBe('3d6');
  });
  it('needs a weapon you carry', () => {
    expect(trueStrike(hero(1, 5, 2), 'Longbow')).toBeNull();
  });
});
