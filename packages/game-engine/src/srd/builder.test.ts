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
    }); // not Light: no off-hand line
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
    // Light handaxes (4 of them) get an off-hand line without the Str bonus (2026-11-30).
    expect(
      deriveSheet({ ...barb, classEquipment: 'A' }).attacks.find((x) => x.name === 'Handaxe'),
    ).toMatchObject({
      damage: '1d6+3 Slashing',
      offhandDamage: '1d6 Slashing',
      count: 4,
    });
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
      cantrips: ['fire-bolt', 'light', 'mage-hand'],
      spellbook: ['magic-missile', 'shield', 'sleep', 'detect-magic', 'feather-fall', 'mage-armor'],
      spells: ['magic-missile', 'shield', 'sleep', 'mage-armor'],
      magicInitiate: {
        list: 'wizard',
        cantrips: ['ray-of-frost', 'prestidigitation'],
        spell: 'thunderwave',
        ability: 'int',
      },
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

  it('spells: right counts, from the class list; wizards prepare from the spellbook; Magic Initiate', () => {
    const cleric: CharacterBuild = {
      ...fighter,
      classId: 'cleric',
      classSkills: ['history', 'medicine'],
      classEquipment: 'A',
      classOption: 'thaumaturge', // one extra cantrip
      fightingStyle: undefined,
      backgroundId: 'acolyte',
      abilityBonus: { mode: 'two-one', plus2: 'wis', plus1: 'int' },
      speciesFeat: 'savage-attacker',
      cantrips: ['guidance', 'sacred-flame', 'thaumaturgy', 'light'],
      spells: ['bless', 'cure-wounds', 'guiding-bolt', 'shield-of-faith'],
      magicInitiate: {
        list: 'cleric',
        cantrips: ['resistance', 'spare-the-dying'],
        spell: 'command',
        ability: 'wis',
      },
    };
    expect(checkBuild(cleric)).toEqual([]);
    const s = deriveSheet(cleric);
    expect(s.spells.cantrips.map((x) => x.name)).toEqual([
      'Guidance',
      'Sacred Flame',
      'Thaumaturgy',
      'Light',
    ]);
    expect(s.spells.prepared[0]).toMatchObject({ name: 'Bless', level: 1, school: 'Enchantment' });
    expect(s.spells.magicInitiate).toMatchObject({ list: 'cleric', spell: { name: 'Command' } });

    const fields = (b: Partial<CharacterBuild>) =>
      checkBuild({ ...cleric, ...b }).map((p) => p.field);
    expect(fields({ cantrips: ['guidance', 'sacred-flame', 'thaumaturgy'] })).toContain('cantrips'); // one short
    expect(
      fields({ cantrips: ['guidance', 'sacred-flame', 'thaumaturgy', 'fire-bolt'] }),
    ).toContain('cantrips'); // not Cleric
    expect(fields({ spells: ['bless', 'cure-wounds', 'guiding-bolt', 'magic-missile'] })).toContain(
      'spells',
    );
    expect(fields({ spells: ['bless', 'bless', 'guiding-bolt', 'shield-of-faith'] })).toContain(
      'spells',
    );
    expect(fields({ spellbook: ['shield'] })).toContain('spellbook');
    expect(
      fields({
        magicInitiate: {
          list: 'wizard',
          cantrips: ['fire-bolt', 'light'],
          spell: 'shield',
          ability: 'int',
        },
      }),
    ).toContain('magicInitiate'); // Acolyte's list is Cleric
    expect(
      fields({
        magicInitiate: {
          list: 'cleric',
          cantrips: ['guidance', 'resistance'],
          spell: 'command',
          ability: 'wis',
        },
      }),
    ).toContain('magicInitiate'); // already knows Guidance
    // A fighter has no spells to choose at all.
    expect(checkBuild({ ...fighter, cantrips: ['fire-bolt'] }).map((p) => p.field)).toContain(
      'cantrips',
    );
  });

  it('the data covers the whole SRD: 12 classes, 4 backgrounds, 9 species', () => {
    expect(CLASSES.filter((c) => c.page > 0)).toHaveLength(12);
    expect(BACKGROUNDS).toHaveLength(4);
    expect(SPECIES.filter((s) => s.page > 0)).toHaveLength(9);
    for (const c of CLASSES) expect(c.saves).toHaveLength(2);
  });
});
