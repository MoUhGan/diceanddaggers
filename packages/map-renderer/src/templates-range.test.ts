import { describe, expect, it } from 'vitest';
import { clampToRange } from './templates';

describe('clampToRange (movement limit while dragging)', () => {
  const r = { center: { x: 5.5, y: 5.5 }, size: 1, cells: 6, tokenId: 't' };

  it('leaves a target inside the range alone', () => {
    expect(clampToRange({ x: 8.5, y: 3.5 }, r)).toEqual({ x: 8.5, y: 3.5 });
  });

  it('stops at the edge, diagonals counting one square each', () => {
    expect(clampToRange({ x: 20.5, y: 20.5 }, r)).toEqual({ x: 11.5, y: 11.5 });
    expect(clampToRange({ x: -9.5, y: 6.5 }, r)).toEqual({ x: -0.5, y: 6.5 });
  });

  it('no movement left keeps the token where it stands', () => {
    expect(clampToRange({ x: 9.5, y: 2.5 }, { ...r, cells: 0 })).toEqual({ x: 5.5, y: 5.5 });
  });
});
