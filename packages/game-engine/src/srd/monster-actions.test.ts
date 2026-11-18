import { describe, expect, it } from 'vitest';
import { monsterActions, monsterForCombatant, parseMonsterAction } from './monster-actions';
import { MONSTERS } from './monsters';

describe('monster actions', () => {
  it('parses attacks, damage dice and saves', () => {
    expect(
      parseMonsterAction(
        'Bite. Melee Attack Roll: +5, reach 5 ft. Hit: 10 (2d6 + 3) Slashing damage plus 3 (1d6) Acid damage.',
        'action',
      ),
    ).toMatchObject({
      name: 'Bite',
      toHit: 5,
      kind: 'melee',
      damage: [
        { dice: '2d6+3', type: 'Slashing' },
        { dice: '1d6', type: 'Acid' },
      ],
    });
    expect(
      parseMonsterAction(
        'Fire Breath (Recharge 5–6). Dexterity Saving Throw: DC 13, each creature in a 15-foot Cone. Failure: 24 (7d6) Fire damage. Success: Half damage.',
        'action',
      ),
    ).toMatchObject({
      toHit: null,
      save: { ability: 'Dexterity', dc: 13 },
      damage: [{ dice: '7d6' }],
    });
    expect(
      parseMonsterAction(
        'Bite. Melee Attack Roll: +4, reach 5 ft. Hit: 1 Piercing damage.',
        'action',
      ).damage,
    ).toEqual([{ dice: '1', type: 'Piercing' }]);
  });

  it('finds the creature behind numbered combatants', () => {
    expect(monsterForCombatant('Bandit 3')?.name).toBe('Bandit');
    expect(monsterForCombatant('Wolf')?.name).toBe('Wolf');
    expect(monsterForCombatant('Not A Monster')).toBeNull();
  });

  it('every SRD attack has a usable roll', () => {
    const attacks = MONSTERS.flatMap((m) => monsterActions(m)).filter((a) => a.toHit !== null);
    expect(attacks.length).toBeGreaterThan(300);
    expect(attacks.every((a) => Number.isInteger(a.toHit))).toBe(true);
    const dice = attacks.flatMap((a) => a.damage.map((d) => d.dice));
    expect(dice.every((d) => /^(\d+d\d+([+-]\d+)?|\d+)$/.test(d))).toBe(true);
  });
});
