import type { CharacterSheet } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { fromSheet, rebase, toPatch, type FieldKey } from './sheet-form';

const sheet = {
  name: 'Wren',
  classLabel: null,
  speciesLabel: 'Elf',
  backgroundLabel: null,
  level: 3,
  abilityScores: { str: 10, dex: 16, con: null, int: null, wis: null, cha: null },
  hpMax: 24,
  hpCurrent: 20,
  tempHp: 0,
  armorClass: null,
  speed: { walk: 30, fly: null, swim: null, climb: null, burrow: null },
  size: null,
  appearance: '',
  backstory: 'Raised by wolves',
} as unknown as CharacterSheet;

describe('sheet form (T2.04)', () => {
  it('round-trips a sheet into input strings (null → empty)', () => {
    const v = fromSheet(sheet);
    expect(v.level).toBe('3');
    expect(v['abilityScores.con']).toBe('');
    expect(v.classLabel).toBe('');
    expect(v['speed.walk']).toBe('30');
  });

  it('builds a nested patch from changed fields only', () => {
    const v = {
      ...fromSheet(sheet),
      'abilityScores.con': '14',
      'speed.walk': '35',
      classLabel: 'Ranger',
    };
    const r = toPatch(v, ['abilityScores.con', 'speed.walk', 'classLabel']);
    expect(r).toEqual({
      ok: true,
      patch: { abilityScores: { con: 14 }, speed: { walk: 35 }, classLabel: 'Ranger' },
    });
  });

  it('empty optional fields become null; empty required numbers are an error', () => {
    const v = { ...fromSheet(sheet), level: '', classLabel: '  ', hpMax: '' };
    expect(toPatch(v, ['level', 'classLabel'])).toEqual({
      ok: true,
      patch: { level: null, classLabel: null },
    });
    expect(toPatch(v, ['hpMax'])).toEqual({ ok: false, errors: { hpMax: 'Enter a number.' } });
  });

  it('reports out-of-range and non-numeric values per field, in plain words', () => {
    const v = { ...fromSheet(sheet), 'abilityScores.str': '31', level: 'abc', name: '' };
    const r = toPatch(v, ['abilityScores.str', 'level', 'name']);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors['abilityScores.str']).toBe('Use a whole number from 1 to 30.');
    expect(r.errors.level).toBe('Use a level from 1 to 30.');
    expect(r.errors.name).toBe('Give the character a name.');
  });

  it('current HP above maximum is refused before sending', () => {
    const v = { ...fromSheet(sheet), hpCurrent: '30' };
    expect(toPatch(v, ['hpCurrent'])).toEqual({
      ok: false,
      errors: { hpCurrent: 'Current HP cannot be more than maximum HP.' },
    });
  });

  it('rebase: keeps my untouched-elsewhere edits, lets the other device win where both changed', () => {
    const base = fromSheet(sheet);
    const local = { ...base, level: '4', backstory: 'Mine', name: 'Wren II' };
    const remote = { ...base, backstory: 'Theirs', appearance: 'Tall' };
    const pending = new Set<FieldKey>(['level', 'backstory', 'name']);
    const r = rebase(base, local, remote, pending);
    expect(r.values.level).toBe('4'); // only I changed it
    expect(r.values.name).toBe('Wren II');
    expect(r.values.backstory).toBe('Theirs'); // both changed: theirs wins
    expect(r.values.appearance).toBe('Tall'); // their unrelated edit arrives
    expect(r.resend.sort()).toEqual(['level', 'name']);
    expect(r.overwritten).toEqual(['backstory']);
  });

  it('rebase: identical edits on both sides are neither resent nor reported', () => {
    const base = fromSheet(sheet);
    const same = { ...base, level: '5' };
    const r = rebase(base, same, same, new Set<FieldKey>(['level']));
    expect(r).toEqual({ values: same, resend: [], overwritten: [] });
  });
});
