import { describe, expect, it } from 'vitest';
import { splitDice } from './dice-line';

describe('splitDice', () => {
  it('reads the dice and the flat bonus', () => {
    expect(splitDice('1d20+5')).toEqual({ dice: [{ sides: 20, count: 1 }], bonus: 5 });
    expect(splitDice('2d20kh1-1')).toEqual({ dice: [{ sides: 20, count: 2 }], bonus: -1 });
    expect(splitDice('1d6+3+2d8')).toEqual({
      dice: [
        { sides: 6, count: 1 },
        { sides: 8, count: 2 },
      ],
      bonus: 3,
    });
    expect(splitDice('1')).toEqual({ dice: [], bonus: 1 });
  });
});
