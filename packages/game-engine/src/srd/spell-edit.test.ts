import { describe, expect, it } from 'vitest';
import { deriveSheet, type CharacterBuild } from './builder';
import type { LevelEntry } from './leveling';
import { applySpellEdit } from './spell-edit';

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
// Levels 2 and 3, like the level-up wizard stores them (whole prepared list each time).
const history: LevelEntry[] = [
  { level: 2, hpGain: 7, spells: ['cure-wounds', 'grease', 'jump'] },
  {
    level: 3,
    hpGain: 7,
    subclass: 'boomsmith',
    spells: ['cure-wounds', 'grease', 'jump', 'identify'],
  },
];

describe('changing spells after levelling up', () => {
  it('swaps the prepared list and keeps it on the latest level', () => {
    const out = applySpellEdit(
      build,
      history,
      {
        cantrips: ['mending', 'fire-bolt'],
        prepared: ['faerie-fire', 'grease', 'jump', 'identify'],
      },
      { cantrips: false },
    );
    expect(out.problems).toEqual([]);
    const s = deriveSheet(out.build, out.history);
    expect(s.spells.prepared.map((x) => x.id)).toEqual([
      'faerie-fire',
      'grease',
      'jump',
      'identify',
    ]);
  });

  it('refuses the wrong count, spells off the list or above the slot level', () => {
    const bad = (prepared: string[]) =>
      applySpellEdit(
        build,
        history,
        { cantrips: ['mending', 'fire-bolt'], prepared },
        { cantrips: false },
      ).problems.map((p) => p.field);
    expect(bad(['cure-wounds', 'grease', 'jump'])).toContain('prepared');
    expect(bad(['magic-missile', 'grease', 'jump', 'identify'])).toContain('prepared');
    expect(bad(['heat-metal', 'grease', 'jump', 'identify'])).toContain('prepared');
  });

  it('changes cantrips only when allowed (drafts)', () => {
    const edit = {
      cantrips: ['acid-splash', 'fire-bolt'],
      prepared: ['cure-wounds', 'grease', 'jump', 'identify'],
    };
    expect(applySpellEdit(build, history, edit, { cantrips: false }).problems[0]?.field).toBe(
      'cantrips',
    );
    const out = applySpellEdit(build, history, edit, { cantrips: true });
    expect(out.problems).toEqual([]);
    expect(out.build.cantrips).toEqual(['acid-splash', 'fire-bolt']);
  });

  it('checks a level 1 character with the builder rules', () => {
    const ok = applySpellEdit(
      build,
      [],
      { cantrips: ['mending', 'fire-bolt'], prepared: ['jump', 'grease'] },
      { cantrips: false },
    );
    expect(ok.problems).toEqual([]);
    expect(ok.build.spells).toEqual(['jump', 'grease']);
    const tooHigh = applySpellEdit(
      build,
      [],
      { cantrips: ['mending', 'fire-bolt'], prepared: ['heat-metal', 'grease'] },
      { cantrips: false },
    );
    expect(tooHigh.problems.map((p) => p.field)).toContain('prepared');
  });
});
