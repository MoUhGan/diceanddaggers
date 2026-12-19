/** Drawing on the map (owner request 2026-12-19): the line's box and the eraser's reach. */
import type { Scene } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { drawingTransform, eraserHits } from './drawing';

const scene = {
  dimensions: { widthPixels: 500, heightPixels: 400 },
  grid: { type: 'square', cellPixels: 50, originX: 0, originY: 0, unitsPerCell: 5 },
} as unknown as Scene;

describe('drawingTransform', () => {
  it('wraps the points, with a little room', () => {
    const t = drawingTransform(
      [
        { x: 1, y: 1 },
        { x: 3, y: 2 },
      ],
      scene,
    );
    expect(t.x).toBeCloseTo(2);
    expect(t.y).toBeCloseTo(1.5);
    expect(t.width).toBeCloseTo(2.02);
    expect(t.height).toBeCloseTo(1.02);
  });
  it('a nearly straight line still gets the smallest box the server takes, kept on the map', () => {
    const t = drawingTransform(
      [
        { x: 0, y: 5 },
        { x: 0, y: 7 },
      ],
      scene,
    );
    expect(t.width).toBe(0.25);
    expect(t.x - t.width / 2).toBeGreaterThanOrEqual(0);
  });
});

describe('eraserHits', () => {
  const line = {
    width: 0.12,
    points: [
      [0, 0],
      [4, 0],
    ] as [number, number][],
  };
  it('touches a line it passes over', () => {
    expect(eraserHits({ x: 2, y: 0.2 }, line)).toBe(true);
  });
  it('misses a line a square away', () => {
    expect(eraserHits({ x: 2, y: 1 }, line)).toBe(false);
    expect(eraserHits({ x: 5, y: 0 }, line)).toBe(false);
  });
});
