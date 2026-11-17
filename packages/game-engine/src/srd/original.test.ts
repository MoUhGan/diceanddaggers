import { describe, expect, it } from 'vitest';
import { checkBuild, deriveSheet, type CharacterBuild } from './builder';
import { checkLevelChoices, levelNeeds } from './leveling';

const tinkerer: CharacterBuild = {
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

describe('original content: Tinkerer + Forged', () => {
  it('builds at level 1 and levels to 3 with a Tinkerer specialty', () => {
    expect(checkBuild(tinkerer)).toEqual([]);
    const s = deriveSheet(tinkerer);
    expect(s.hpMax).toBe(8 + 2); // d8 + Con 15 (+2)
    expect(s.spellcasting).toMatchObject({ ability: 'int', saveDc: 8 + 3 + 2 });
    // Wizard-only spells are not on the Tinkerer list.
    expect(
      checkBuild({ ...tinkerer, spells: ['cure-wounds', 'magic-missile'] }).map((p) => p.field),
    ).toContain('spells');
    const need = levelNeeds(tinkerer, [], 3);
    expect(need.subclassOptions.map((o) => o.id)).toEqual(['clockwork-companion', 'boomsmith']);
    expect(need.features.map((f) => f.name)).toEqual(['Field Repair']);
    const known = { cantrips: ['mending', 'fire-bolt'], spellbook: [] };
    expect(
      checkLevelChoices(
        tinkerer,
        [],
        3,
        { subclass: 'boomsmith', spells: ['cure-wounds', 'grease', 'faerie-fire', 'jump'] },
        known,
        s.scores,
      ),
    ).toEqual([]);
  });
});
