import { describe, expect, it } from 'vitest';
import {
  CreateCharacterRequest,
  UpdateCharacterRequest,
  healthBand,
  missingFields,
} from './characters';

const blank = {
  name: 'Wren',
  classLabel: null,
  level: null,
  abilityScores: { str: null, dex: null, con: null, int: null, wis: null, cha: null },
  armorClass: null,
  speed: { walk: null, fly: null, swim: null, climb: null, burrow: null },
};

describe('character contracts (T2.05)', () => {
  it('tabletop-basic-v1 lists every missing required field; freeform needs only a name', () => {
    expect(missingFields('tabletop-basic-v1', blank)).toEqual([
      'classLabel',
      'level',
      'abilityScores.str',
      'abilityScores.dex',
      'abilityScores.con',
      'abilityScores.int',
      'abilityScores.wis',
      'abilityScores.cha',
      'armorClass',
      'speed.walk',
    ]);
    expect(missingFields('freeform-minimal-v1', blank)).toEqual([]);
    expect(missingFields('freeform-minimal-v1', { ...blank, name: '  ' })).toEqual(['name']);
    const full = {
      ...blank,
      classLabel: 'Ranger',
      level: 1,
      abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      armorClass: 12,
      speed: { ...blank.speed, walk: 30 },
    };
    expect(missingFields('tabletop-basic-v1', full)).toEqual([]);
    expect(missingFields('tabletop-basic-v1', { ...full, classLabel: '   ' })).toEqual([
      'classLabel',
    ]);
  });

  it('health bands: down at 0, wounded at half or less, healthy above half', () => {
    expect(healthBand(0, 10)).toBe('down');
    expect(healthBand(5, 10)).toBe('wounded');
    expect(healthBand(6, 10)).toBe('healthy');
    expect(healthBand(1, 1)).toBe('healthy');
  });

  it('schemas are strict: server-only fields are refused, a name is required to create', () => {
    expect(CreateCharacterRequest.safeParse({ name: 'x' }).success).toBe(true);
    expect(CreateCharacterRequest.safeParse({}).success).toBe(false);
    for (const k of ['creationStatus', 'ownerProfileId', 'kind', 'version', 'submittedRevision']) {
      expect(CreateCharacterRequest.safeParse({ name: 'x', [k]: 1 }).success, k).toBe(false);
      expect(UpdateCharacterRequest.safeParse({ changes: { [k]: 1 } }).success, k).toBe(false);
    }
    expect(UpdateCharacterRequest.safeParse({ changes: {}, status: 'approved' }).success).toBe(
      false,
    );
    expect(
      UpdateCharacterRequest.safeParse({ changes: { name: '  Wren  ' } }).data?.changes.name,
    ).toBe('Wren');
  });
});
