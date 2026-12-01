import { describe, expect, it } from 'vitest';
import {
  attacksPerAction,
  monsterAttacksPerAction,
  offhandRefusal,
  rageDamage,
  rageUses,
  secondWindUses,
} from './action-economy';
import { findMonster } from './monster-lookup';

const m = (actions: string[]) => monsterAttacksPerAction({ actions });

describe('attacks per action', () => {
  it('Extra Attack by class and level', () => {
    expect(attacksPerAction('wizard', 20)).toBe(1);
    expect(attacksPerAction('ranger', 4)).toBe(1);
    expect(attacksPerAction('ranger', 5)).toBe(2);
    expect(attacksPerAction('fighter', 11)).toBe(3);
    expect(attacksPerAction('fighter', 20)).toBe(4);
  });
  it('monster Multiattack', () => {
    expect(
      m(['Multiattack. The aboleth makes two Tentacle attacks and uses either Consume Memories.']),
    ).toBe(2);
    expect(
      m([
        'Multiattack. The devil makes one Claws attack and one Tail attack, or it makes two Hurl Flame attacks.',
      ]),
    ).toBe(2);
    expect(
      m([
        'Multiattack. The assassin makes three attacks, using Shortsword or Light Crossbow in any combination.',
      ]),
    ).toBe(3);
    expect(m(['Multiattack. The behir makes one Bite attack and uses Constrict.'])).toBe(1);
    expect(m(['Bite. Melee Attack Roll: +4'])).toBe(1);
    const goblin = findMonster('Goblin Warrior');
    if (goblin) expect(monsterAttacksPerAction(goblin)).toBe(1);
  });
});

describe('Light weapon extra attack (SRD 5.2.1, owner request 2026-11-30)', () => {
  const dagger = { name: 'Dagger', offhandDamage: '1d4 Piercing', count: 2 };
  const shortsword = { name: 'Shortsword', offhandDamage: '1d6 Piercing', count: 1 };
  const rapier = { name: 'Rapier' };
  const kit = [dagger, shortsword, rapier];
  const hit = (note: string) => [{ kind: 'attack', note }];
  it('needs a Light weapon attack first', () => {
    expect(offhandRefusal([], kit, shortsword)).toMatch(/first/);
    expect(offhandRefusal(hit('Rapier'), kit, shortsword)).toMatch(/first/);
  });
  it('a different Light weapon, or a second of the same', () => {
    expect(offhandRefusal(hit('Dagger'), kit, shortsword)).toBeNull();
    expect(offhandRefusal(hit('Shortsword'), kit, shortsword)).toMatch(/different/);
    expect(offhandRefusal(hit('Dagger'), kit, dagger)).toBeNull(); // two daggers
  });
  it('only Light weapons', () => {
    expect(offhandRefusal(hit('Dagger'), kit, rapier)).toMatch(/not a Light/);
  });
  it('feature uses by level', () => {
    expect([1, 4, 10].map(secondWindUses)).toEqual([2, 3, 4]);
    expect([1, 3, 6, 12, 17].map(rageUses)).toEqual([2, 3, 4, 5, 6]);
    expect([1, 9, 16].map(rageDamage)).toEqual([2, 3, 4]);
  });
});
