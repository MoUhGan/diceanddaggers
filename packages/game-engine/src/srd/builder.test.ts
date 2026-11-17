import { describe, expect, it } from 'vitest';
import { checkBuild, deriveSheet, type CharacterBuild } from './builder';
import { BACKGROUNDS, CLASSES, SPECIES } from './data';

const fighter: CharacterBuild = {
  ruleset: 'srd-5.2.1',
  classId: 'fighter',
  classSkills: ['perception', 'acrobatics'],
  classEquipment: 'A',
  fightingStyle: 'defense',
  backgroundId: 'soldier',
  abilityBonus: { mode: 'two-one', plus2: 'str', plus1: 'con' },
  backgroundEquipment: 'A',
  speciesId: 'human',
  size: 'medium',
  speciesSkill: 'survival',
  speciesFeat: 'alert',
  abilityMethod: 'standard',
  baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  languages: ['Dwarvish', 'Orc'],
};

describe('character builder (SRD 5.2.1, level 1)', () => {
  it('a valid fighter derives the right numbers', () => {
    expect(checkBuild(fighter)).toEqual([]);
    const s = deriveSheet(fighter);
    expect(s.scores).toMatchObject({ str: 17, con: 15 });
    expect(s.hpMax).toBe(12); // 10 + Con +2
    expect(s.armorClass).toBe(17); // Chain Mail 16 + Defense
    expect(s.initiative).toBe(1 + 2); // Dex +1, Alert adds PB
    expect(s.saves.find((x) => x.ability === 'str')).toMatchObject({ proficient: true, bonus: 5 });
    // Perception: Wis 12 (+1) + PB 2 → passive 13.
    expect(s.passivePerception).toBe(13);
    expect(s.skills.find((x) => x.id === 'athletics')).toMatchObject({
      proficient: true,
      bonus: 5,
    });
    expect(s.attacks.find((a) => a.name === 'Greatsword')).toEqual({
      name: 'Greatsword',
      bonus: 5,
      damage: '2d6+3 Slashing',
    });
    expect(s.gold).toBe(4 + 14);
    expect(s.languages).toEqual(['Common', 'Dwarvish', 'Orc']);
  });

  it('the SRD passive Perception example: Wisdom 15 + proficiency = 14', () => {
    const b = { ...fighter, baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 } };
    const s = deriveSheet({
      ...b,
      abilityBonus: { mode: 'one-one-one' },
      backgroundId: 'acolyte',
      classSkills: ['perception', 'athletics'],
      baseScores: { ...b.baseScores, wis: 14 },
    });
    expect(s.scores.wis).toBe(15);
    expect(s.passivePerception).toBe(14);
  });

  it('unarmored defense: barbarian adds Con (shield allowed), monk adds Wis', () => {
    const barb: CharacterBuild = {
      ...fighter,
      classId: 'barbarian',
      classSkills: ['perception', 'nature'],
      classEquipment: 'B',
      fightingStyle: undefined,
    };
    expect(checkBuild(barb)).toEqual([]);
    expect(deriveSheet(barb)).toMatchObject({
      armorClass: 10 + 1 + 2,
      armorClassNote: 'Unarmored Defense',
      hpMax: 14,
    });
    const monk: CharacterBuild = {
      ...barb,
      classId: 'monk',
      classSkills: ['acrobatics', 'stealth'],
      classEquipment: 'A',
      baseScores: { str: 8, dex: 15, con: 13, int: 10, wis: 14, cha: 12 },
      abilityBonus: { mode: 'two-one', plus2: 'dex', plus1: 'con' },
    };
    expect(checkBuild(monk)).toEqual([]);
    expect(deriveSheet(monk).armorClass).toBe(10 + 3 + 2);
  });

  it('rogue expertise doubles proficiency; casters get DC and attack bonus', () => {
    const rogue: CharacterBuild = {
      ...fighter,
      classId: 'rogue',
      classSkills: ['acrobatics', 'perception', 'investigation', 'deception'],
      fightingStyle: undefined,
      expertise: ['perception', 'stealth'],
      backgroundId: 'criminal',
      abilityBonus: { mode: 'two-one', plus2: 'dex', plus1: 'con' },
      baseScores: { str: 12, dex: 15, con: 13, int: 14, wis: 10, cha: 8 },
      speciesId: 'elf',
      speciesOption: 'wood-elf',
      speciesSkill: 'survival',
      speciesFeat: undefined,
      size: undefined,
    };
    expect(checkBuild(rogue)).toEqual([]);
    const s = deriveSheet(rogue);
    expect(s.skills.find((x) => x.id === 'stealth')).toMatchObject({
      expertise: true,
      bonus: 3 + 4,
    });
    expect(s.armorClass).toBe(11 + 3); // Leather + Dex
    expect(s.speed).toBe(35); // Wood Elf
    expect(s.languages).toContain("Thieves' Cant");

    const wizard: CharacterBuild = {
      ...fighter,
      classId: 'wizard',
      classSkills: ['investigation', 'medicine'],
      fightingStyle: undefined,
      backgroundId: 'sage',
      classEquipment: 'A',
      abilityBonus: { mode: 'two-one', plus2: 'int', plus1: 'con' },
      baseScores: { str: 8, dex: 12, con: 13, int: 15, wis: 14, cha: 10 },
      speciesId: 'dwarf',
      speciesSkill: undefined,
      speciesFeat: undefined,
      size: undefined,
    };
    expect(checkBuild(wizard)).toEqual([]);
    expect(deriveSheet(wizard)).toMatchObject({
      hpMax: 6 + 2 + 1, // Con 14 (+2) and Dwarven Toughness
      spellcasting: { saveDc: 8 + 3 + 2, attackBonus: 5, cantrips: 3, prepared: 4, slots: 2 },
    });
  });

  it('refuses illegal builds with a reason for each', () => {
    const fields = (b: Partial<CharacterBuild>) =>
      checkBuild({ ...fighter, ...b }).map((p) => p.field);
    expect(
      fields({ baseScores: { str: 15, dex: 15, con: 14, int: 8, wis: 12, cha: 10 } }),
    ).toContain('baseScores');
    expect(
      fields({
        abilityMethod: 'point-buy',
        baseScores: { str: 15, dex: 15, con: 15, int: 8, wis: 8, cha: 8 },
      }),
    ).not.toContain('baseScores'); // exactly 27 points
    expect(
      fields({
        abilityMethod: 'point-buy',
        baseScores: { str: 15, dex: 15, con: 15, int: 10, wis: 8, cha: 8 },
      }),
    ).toContain('baseScores'); // 29 points
    expect(fields({ classSkills: ['athletics', 'perception'] })).toContain('classSkills'); // from Soldier
    expect(fields({ classSkills: ['arcana', 'perception'] })).toContain('classSkills'); // not a Fighter skill
    expect(fields({ abilityBonus: { mode: 'two-one', plus2: 'cha', plus1: 'str' } })).toContain(
      'abilityBonus',
    );
    expect(fields({ fightingStyle: undefined })).toContain('fightingStyle');
    expect(fields({ speciesFeat: undefined })).toContain('speciesFeat');
    expect(fields({ size: undefined })).toContain('size');
    expect(fields({ languages: ['Common', 'Orc'] })).toContain('languages');
    expect(fields({ speciesSkill: 'athletics' })).toContain('speciesSkill');
    expect(checkBuild({ ...fighter, classId: 'necromancer' })).toEqual([
      { field: 'classId', message: 'Choose a class.' },
    ]);
  });

  it('the data covers the whole SRD: 12 classes, 4 backgrounds, 9 species', () => {
    expect(CLASSES).toHaveLength(12);
    expect(BACKGROUNDS).toHaveLength(4);
    expect(SPECIES).toHaveLength(9);
    for (const c of CLASSES) expect(c.saves).toHaveLength(2);
  });
});
