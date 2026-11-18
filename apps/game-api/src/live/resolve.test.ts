import { describe, expect, it } from 'vitest';
import type { CanonicalCombatant } from './combat-commands.js';
import { attackEdge } from './resolve.js';

const who = (name: string, conditions: string[] = []) =>
  ({ name, conditions }) as unknown as CanonicalCombatant;

describe('attackEdge (SRD 5.2.1 conditions)', () => {
  it('conditions on the attacker and the target', () => {
    expect(attackEdge('normal', who('Wren', ['Poisoned']), who('Goblin'), true, true).edge).toBe(
      'dis',
    );
    expect(attackEdge('normal', who('Wren', ['Invisible']), who('Goblin'), true, true).edge).toBe(
      'adv',
    );
    expect(attackEdge('normal', who('Wren'), who('Goblin', ['Restrained']), true, true).edge).toBe(
      'adv',
    );
    expect(attackEdge('normal', who('Wren'), who('Goblin', ['Dodging']), true, true).edge).toBe(
      'dis',
    );
  });
  it('prone: advantage up close, disadvantage from afar; ranged up close has disadvantage', () => {
    expect(attackEdge('normal', who('Wren'), who('Goblin', ['Prone']), true, true).edge).toBe(
      'adv',
    );
    expect(attackEdge('normal', who('Wren'), who('Goblin', ['Prone']), false, false).edge).toBe(
      'dis',
    );
    expect(attackEdge('normal', who('Wren'), who('Goblin'), true, false).edge).toBe('dis');
  });
  it('advantage and disadvantage cancel out, and the reasons are given', () => {
    const r = attackEdge('adv', who('Wren', ['Poisoned']), who('Goblin'), true, true);
    expect(r.edge).toBe('normal');
    expect(r.why).toMatch(/advantage: chosen; disadvantage: Wren is poisoned \(they cancel\)/);
  });
});
