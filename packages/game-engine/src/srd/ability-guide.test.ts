import { describe, expect, it } from 'vitest';
import {
  ABILITY_INFO,
  STANDARD_ARRAY_BY_CLASS,
  abilityPriority,
  suggestedScores,
} from './ability-guide';
import { CLASSES, POINT_BUY_COST, STANDARD_ARRAY } from './data';

describe('ability score guide (SRD Standard Array by Class)', () => {
  it('has every SRD class, each using the standard array once (also a 27-point buy)', () => {
    for (const c of CLASSES) {
      const s = STANDARD_ARRAY_BY_CLASS[c.id];
      expect(s, c.id).toBeDefined();
      const values = Object.values(s ?? {}).sort((a, b) => b - a);
      expect(values, c.id).toEqual([...STANDARD_ARRAY]);
      expect(
        values.reduce((t, v) => t + (POINT_BUY_COST[v] ?? 99), 0),
        c.id,
      ).toBe(27);
    }
  });

  it('puts rolled scores where the class wants them', () => {
    expect(suggestedScores('wizard', [9, 17, 11, 14, 12, 8])).toEqual({
      int: 17,
      wis: 14,
      con: 12,
      dex: 11,
      cha: 9,
      str: 8,
    });
    expect(abilityPriority('fighter', 'str')).toBe('main');
    expect(abilityPriority('fighter', 'int')).toBe('low');
    expect(abilityPriority('homebrew-thing', 'str')).toBeNull();
    expect(ABILITY_INFO.dex.skills).toContain('Stealth');
  });
});
