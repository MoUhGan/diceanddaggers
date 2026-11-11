import { describe, expect, it } from 'vitest';
import { dragTarget, footprintRect, tokenAt, type RenderToken } from './tokens';

const tok = (id: string, x: number, y: number, s = 1): RenderToken => ({
  id,
  label: id,
  position: { x, y },
  size: { width: s, height: s },
  rotation: 0,
  draggable: true,
});

describe('token geometry (T2.34)', () => {
  it('footprints follow the centre anchor', () => {
    expect(footprintRect(tok('a', 2.5, 3.5))).toEqual({ x0: 2, y0: 3, x1: 3, y1: 4 });
    expect(footprintRect(tok('b', 3, 4, 2))).toEqual({ x0: 2, y0: 3, x1: 4, y1: 5 });
  });

  it('hit-testing picks the top-most token and misses empty cells', () => {
    const under = tok('under', 3, 4, 2);
    const over = tok('over', 2.5, 3.5);
    expect(tokenAt([under, over], { x: 2.6, y: 3.6 })?.id).toBe('over');
    expect(tokenAt([over, under], { x: 2.6, y: 3.6 })?.id).toBe('under');
    expect(tokenAt([under, over], { x: 3.9, y: 4.9 })?.id).toBe('under');
    expect(tokenAt([under, over], { x: 4.01, y: 4.5 })).toBeNull(); // right edge is exclusive
    expect(tokenAt([], { x: 0, y: 0 })).toBeNull();
  });

  it('a half-size token still has a full-cell hit area', () => {
    const tiny = tok('tiny', 2.5, 3.5, 0.5);
    expect(tokenAt([tiny], { x: 2.05, y: 3.05 })?.id).toBe('tiny');
    expect(tokenAt([tiny], { x: 1.95, y: 3.5 })).toBeNull();
  });

  it('dragging keeps the grab offset and snaps like the server', () => {
    // Grabbed a 1×1 token (centre 2.5,3.5) near its top-left corner, pointer moved 3 cells right.
    expect(
      dragTarget(
        { x: 2.1, y: 3.1 },
        { x: 2.5, y: 3.5 },
        { x: 5.1, y: 3.1 },
        { width: 1, height: 1 },
      ),
    ).toEqual({
      x: 5.5,
      y: 3.5,
    });
    // A 2×2 token snaps to intersections.
    expect(
      dragTarget({ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 6.2, y: 1.7 }, { width: 2, height: 2 }),
    ).toEqual({
      x: 6,
      y: 2,
    });
  });
});

describe('object colours (T2.35)', () => {
  it('parses #rrggbb and falls back for anything else', async () => {
    const { colorNumber } = await import('./tokens');
    expect(colorNumber('#3a7bd5')).toBe(0x3a7bd5);
    expect(colorNumber('red')).toBe(0x999999);
    expect(colorNumber('#12345')).toBe(0x999999);
  });
});
