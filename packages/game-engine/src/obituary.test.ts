import { describe, expect, it } from 'vitest';
import { obituaryLine, obituaryTitle, type DeathFacts } from './obituary';

const base: DeathFacts = { cause: 'saves', natOnes: 0, round: 3, killedBy: null, killerCr: null };

describe('obituary (owner request 2026-11-20)', () => {
  it('an epic title with class and level', () => {
    expect(obituaryTitle('Wren', 'Halfling Rogue', 3)).toBe(
      'Here lies Wren, Halfling Rogue of the third level',
    );
    expect(obituaryTitle('Wren', null, null)).toBe('Here lies Wren');
  });

  it('picks the same line for the same death, from the pool that fits how they died', () => {
    const a = obituaryLine('Wren', { ...base, cause: 'massive' }, 'id-1');
    expect(obituaryLine('Wren', { ...base, cause: 'massive' }, 'id-1')).toBe(a);
    expect(obituaryLine('Wren', { ...base, killedBy: 'Goblin', killerCr: 0.25 }, 'x')).toMatch(
      /Goblin/,
    );
    expect(obituaryLine('Wren', base, 'y')).not.toMatch(/\{name\}|\{killer\}/);
  });
});
