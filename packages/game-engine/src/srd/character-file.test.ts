import { describe, expect, it } from 'vitest';
import type { CharacterBuild } from './builder';
import { checkCharacterHistory } from './character-file';
import type { LevelEntry } from './leveling';

const build: CharacterBuild = {
  ruleset: 'srd-5.2.1',
  classId: 'tinkerer',
  classSkills: ['arcana', 'investigation'],
  classEquipment: 'A',
  backgroundId: 'criminal',
  abilityBonus: { mode: 'two-one', plus2: 'int', plus1: 'con' },
  backgroundEquipment: 'A',
  speciesId: 'forged',
  speciesSkill: 'perception',
  abilityMethod: 'standard',
  baseScores: { str: 8, dex: 13, con: 14, int: 15, wis: 12, cha: 10 },
  languages: ['Dwarvish', 'Gnomish'],
  cantrips: ['mending', 'fire-bolt'],
  spells: ['cure-wounds', 'grease'],
};
const history: LevelEntry[] = [
  { level: 2, hpGain: 7, spells: ['cure-wounds', 'grease', 'jump'] },
  {
    level: 3,
    hpGain: 7,
    subclass: 'boomsmith',
    spells: ['cure-wounds', 'grease', 'jump', 'identify'],
  },
];

describe('checking a character read from a file', () => {
  it('accepts a build and level-ups the wizard could have made', () => {
    expect(checkCharacterHistory(build, history)).toEqual([]);
  });
  it('accepts a real exported character (Magic Initiate, Sparkslinger at level 3)', () => {
    const fizz: CharacterBuild = {
      ...build,
      classSkills: ['investigation', 'sleight-of-hand'],
      backgroundId: 'sage',
      baseScores: { str: 10, dex: 13, con: 14, int: 15, wis: 12, cha: 8 },
      cantrips: ['fire-bolt', 'shocking-grasp'],
      spells: ['faerie-fire', 'cure-wounds'],
      spellbook: [],
      magicInitiate: {
        list: 'wizard',
        cantrips: ['mage-hand', 'prestidigitation'],
        spell: 'shield',
        ability: 'int',
      },
    };
    const levels: LevelEntry[] = [
      {
        level: 2,
        hpGain: 7,
        hitDie: 8,
        method: 'average',
        roll: null,
        conMod: 2,
        spells: ['faerie-fire', 'cure-wounds', 'identify'],
      },
      {
        level: 3,
        hpGain: 7,
        hitDie: 8,
        method: 'average',
        roll: null,
        conMod: 2,
        subclass: 'boomsmith',
        spells: ['faerie-fire', 'cure-wounds', 'expeditious-retreat', 'identify'],
      },
    ];
    expect(checkCharacterHistory(fizz, levels)).toEqual([]);
  });
  it('refuses impossible HP, levels out of order, bad choices and a bad build', () => {
    const hp = [history[0] as LevelEntry, { ...(history[1] as LevelEntry), hpGain: 40 }];
    expect(checkCharacterHistory(build, hp)[0]?.field).toBe('levels.1.hpGain');
    expect(checkCharacterHistory(build, [history[1] as LevelEntry])[0]?.field).toBe('levels.0');
    const spells = [{ ...(history[0] as LevelEntry), spells: ['fireball', 'grease', 'jump'] }];
    expect(checkCharacterHistory(build, spells)[0]?.field).toMatch(/^levels\.0\./);
    const scores = { ...build, baseScores: { ...build.baseScores, str: 20 } };
    expect(checkCharacterHistory(scores, [])[0]?.field).toMatch(/^build\./);
  });
});
