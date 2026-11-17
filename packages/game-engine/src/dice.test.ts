import { describe, expect, it } from 'vitest';
import { DiceError, parseDice, rollDice } from './dice';

const seq = (...faces: number[]) => {
  let i = 0;
  return () => faces[i++ % faces.length] ?? 1;
};

describe('dice', () => {
  it('rolls, totals and normalizes expressions', () => {
    const r = rollDice(' 2D6 + 3 - 1d4 ', seq(5, 2, 3));
    expect(r).toMatchObject({ expression: '2d6+3-1d4', modifierTotal: 3, total: 5 + 2 + 3 - 3 });
    expect(r.terms[0]).toMatchObject({ faces: [5, 2], kept: [0, 1], subtotal: 7 });
    expect(rollDice('d20', seq(17)).total).toBe(17);
    expect(rollDice('-2', seq(1)).total).toBe(-2);
  });

  it('advantage and disadvantage keep the right die', () => {
    expect(rollDice('2d20kh1+5', seq(4, 18))).toMatchObject({ total: 23 });
    expect(rollDice('2d20kl1', seq(4, 18))).toMatchObject({ total: 4 });
    expect(rollDice('4d6kh3', seq(1, 6, 3, 5)).terms[0]).toMatchObject({
      kept: [1, 2, 3],
      subtotal: 14,
    });
  });

  it('refuses anything outside the bounded grammar', () => {
    for (const bad of [
      '',
      'abc',
      '1d7',
      '0d6',
      '51d6',
      '50d6+50d6+1d6',
      '1d6+1001',
      '2d20kh3',
      '1d6 1d6',
      '1d6++2',
      '1+1+1+1+1+1+1+1+1+1+1',
      'x'.repeat(101),
      '1d6*2',
    ]) {
      expect(() => parseDice(bad), bad).toThrow(DiceError);
    }
  });

  it('uses every face of a real random source within bounds', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const r = rollDice('1d6', (s) => 1 + Math.floor(Math.random() * s));
      seen.add(r.total);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
