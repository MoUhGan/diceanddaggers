import { describe, expect, it } from 'vitest';
import { findMonster, parseMonsterList } from './monster-lookup';
import { MONSTERS } from './monsters';

describe('SRD monsters', () => {
  it('has every creature with table-ready numbers', () => {
    expect(MONSTERS.length).toBeGreaterThan(300);
    for (const m of MONSTERS) {
      expect(m.ac, m.name).toBeGreaterThan(0);
      expect(m.hp, m.name).toBeGreaterThan(0);
      expect(Object.keys(m.abilities), m.name).toHaveLength(6);
    }
    expect(findMonster('Bandit Captain')).toMatchObject({
      ac: 15,
      hp: 52,
      hitDice: '8d8 + 16',
      cr: '2',
    });
  });

  it('finds creatures by the names encounters use', () => {
    expect(findMonster('wolves')?.name).toBe('Wolf');
    expect(findMonster('Bandits')?.name).toBe('Bandit');
    expect(findMonster('goblin warriors')?.name).toBe('Goblin Warrior');
    expect(findMonster('Steam golem of the deep')).toBeNull();
  });

  it('splits an encounter line into counted creatures', () => {
    expect(
      parseMonsterList(
        '4 Bandits, 1 Bandit Captain and two wolves; a Clockwork Sentry (custom)',
      ).map((e) => [e.count, e.label, e.monster?.name ?? null]),
    ).toEqual([
      [4, 'Bandits', 'Bandit'],
      [1, 'Bandit Captain', 'Bandit Captain'],
      [2, 'wolves', 'Wolf'],
      [1, 'Clockwork Sentry', null],
    ]);
    expect(parseMonsterList('Aboleth, Animated Armor').map((e) => e.monster?.name)).toEqual([
      'Aboleth',
      'Animated Armor',
    ]);
  });
});
