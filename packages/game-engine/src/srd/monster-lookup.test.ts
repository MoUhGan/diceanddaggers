import { describe, expect, it } from 'vitest';
import { crValue, findMonster, parseMonsterList, targetCr } from './monster-lookup';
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
      ).map((e) => [e.count, e.label, e.monster?.name ?? null, e.standIn]),
    ).toEqual([
      [4, 'Bandits', 'Bandit', false],
      [1, 'Bandit Captain', 'Bandit Captain', false],
      [2, 'wolves', 'Wolf', false],
      [1, 'Clockwork Sentry', expect.any(String), true],
    ]);
    expect(parseMonsterList('Aboleth, Animated Armor').map((e) => e.monster?.name)).toEqual([
      'Aboleth',
      'Animated Armor',
    ]);
  });

  it('gives invented creatures the stats of a similar SRD creature (owner request 2026-11-22)', () => {
    const one = (text: string, level?: number) => parseMonsterList(text, level)[0];
    // Shares its name.
    expect(one('3 flying swords', 3)).toMatchObject({
      monster: { name: 'Animated Flying Sword' },
      standIn: true,
    });
    expect(one('6 Scrap Rats', 1)?.monster?.name).toBe('Giant Rat');
    // Named by the writer in brackets.
    expect(one('2 Clockwork Hound (as Mastiff)')?.monster?.name).toBe('Mastiff');
    // Made of something: a clockwork hound is a construct, not a Hell Hound.
    expect(one('2 Clockwork Hounds', 3)?.monster?.type.toLowerCase()).toContain('construct');
    // A person by trade, at a challenge rating that fits the level and the group size.
    const boss = one('1 Boiler-Rat Saboteur', 3)?.monster;
    const crew = one('4 Boiler-Rat Saboteurs', 3)?.monster;
    expect(boss?.type.toLowerCase()).toContain('humanoid');
    expect(crValue(boss?.cr ?? '0')).toBeGreaterThan(crValue(crew?.cr ?? '0'));
    expect(one('1 Ghostly Harbor Master', 5)?.monster?.type.toLowerCase()).toContain('undead');
    // Hazards, skill challenges and prose are not creatures.
    expect(one('steam trap hazards')).toMatchObject({ monster: null, standIn: false });
    expect(one('skill challenge')?.monster).toBeNull();
    // Notes, older names, alternatives and ranges written in the monster line.
    expect(one('for SRD use bandits')).toMatchObject({ label: 'Bandit', standIn: false });
    expect(one('2 thugs')?.monster?.name).toBe('Tough');
    expect(one('Bandit captain or veteran')?.monster?.name).toBe('Bandit Captain');
    expect(one('4-6 bandits with steam-vent hazards')).toMatchObject({
      count: 6,
      monster: { name: 'Bandit' },
    });
    expect(targetCr(4, 1)).toBe(4);
    expect(targetCr(4, 4)).toBe(1);
  });
});
