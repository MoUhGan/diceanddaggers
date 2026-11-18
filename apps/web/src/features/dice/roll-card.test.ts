import { describe, expect, it } from 'vitest';
import { rollTarget } from './roll-card';

describe('rollTarget', () => {
  it('finds who a damage or healing roll is aimed at', () => {
    expect(rollTarget('Wren: Longsword damage → Goblin A')).toEqual({
      target: 'Goblin A',
      heal: false,
    });
    expect(rollTarget('Wren: Longsword damage (critical) → Goblin B')).toEqual({
      target: 'Goblin B',
      heal: false,
    });
    expect(rollTarget('Wren: Longsword damage → Goblin B (critical)')).toEqual({
      target: 'Goblin B',
      heal: false,
    });
    expect(rollTarget('Mira: Cure Wounds healing → Brakka')).toEqual({
      target: 'Brakka',
      heal: true,
    });
    expect(rollTarget('Wren: Longsword to hit → Goblin A')).toBeNull();
    expect(rollTarget('Stealth')).toBeNull();
  });
});
