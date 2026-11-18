import { describe, expect, it } from 'vitest';
import { SPELLS } from './spells';
import { monsterActionTargeting, spellTargeting, weaponTargeting } from './targeting';

const spell = (name: string) => {
  const s = SPELLS.find((x) => x.name === name);
  if (!s) throw new Error(name);
  return spellTargeting(s);
};

describe('targeting', () => {
  it('weapons: reach, and thrown / ammunition ranges from the SRD table', () => {
    expect(weaponTargeting('Longsword')).toEqual({ rangeFt: 5 });
    expect(weaponTargeting('Glaive')).toEqual({ rangeFt: 10 });
    expect(weaponTargeting('Longbow')).toMatchObject({ rangeFt: 150, longFt: 600 });
    expect(weaponTargeting('Javelin')).toMatchObject({ rangeFt: 30, longFt: 120, reachFt: 5 });
    expect(weaponTargeting('Sword of Doom')).toBeNull();
  });

  it('monster actions: reach, range and breath areas', () => {
    expect(monsterActionTargeting('Scimitar. Melee Attack Roll: +4, reach 5 ft. Hit: 5')).toEqual({
      rangeFt: 5,
    });
    expect(
      monsterActionTargeting('Shortbow. Ranged Attack Roll: +4, range 80/320 ft. Hit: 5'),
    ).toMatchObject({ rangeFt: 80, longFt: 320 });
    expect(
      monsterActionTargeting(
        'Fire Breath. Dexterity Saving Throw: DC 13, each creature in a 15-foot Cone.',
      ),
    ).toMatchObject({ rangeFt: 0, area: { shape: 'cone', feet: 15 } });
  });

  it('spells: range and area', () => {
    expect(spell('Fireball')).toMatchObject({ rangeFt: 150, area: { shape: 'sphere', feet: 20 } });
    expect(spell('Burning Hands')).toMatchObject({ rangeFt: 0, area: { shape: 'cone', feet: 15 } });
    expect(spell('Lightning Bolt')).toMatchObject({
      rangeFt: 0,
      area: { shape: 'line', feet: 100, widthFt: 5 },
    });
    expect(spell('Cure Wounds')).toMatchObject({ rangeFt: 5 });
    expect(spell('Fire Bolt').area).toBeUndefined();
  });
});

describe('spell effects', () => {
  it('reads attacks, saves, damage, healing and cantrip scaling', async () => {
    const { spellEffect } = await import('./spell-actions');
    const s = (n: string) => {
      const x = SPELLS.find((y) => y.name === n);
      if (!x) throw new Error(n);
      return x;
    };
    expect(spellEffect(s('Fire Bolt'), 5)).toEqual({
      attack: 'ranged',
      save: null,
      damage: { dice: '2d10', type: 'Fire' },
      heal: null,
    });
    expect(spellEffect(s('Sacred Flame'))).toMatchObject({
      save: 'Dexterity',
      damage: { dice: '1d8' },
    });
    expect(spellEffect(s('Magic Missile'))).toMatchObject({
      damage: { dice: '1d4+1', type: 'Force' },
    });
    expect(spellEffect(s('Cure Wounds'))).toMatchObject({
      heal: { dice: '2d8', addModifier: true },
    });
  });
});
