import { describe, expect, it } from 'vitest';
import { attacksPerAction, monsterAttacksPerAction } from './action-economy';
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
