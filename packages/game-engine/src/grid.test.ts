import { describe, expect, it } from 'vitest';
import {
  canonicalTokenPosition,
  cellAt,
  cellCenter,
  footprintCells,
  gridDistanceCells,
  gridToPixel,
  isSnapped,
  isWithinScene,
  mapToScreen,
  pixelToGrid,
  sceneGridBounds,
  screenToMap,
  snapCenter,
  type GridSpec,
} from './grid';

const sq = (n: number) => ({ width: n, height: n });
const grid: GridSpec = { cellPixels: 50, originX: 0, originY: 0 };

describe('center anchor (ADR-047) — T2.28', () => {
  it('matches the worked examples from MAP_ENGINE §5.3', () => {
    // A 1×1 token in cell (2,3) is centred at (2.5, 3.5).
    expect(cellCenter({ col: 2, row: 3 })).toEqual({ x: 2.5, y: 3.5 });
    expect(snapCenter({ x: 2.7, y: 3.2 }, sq(1))).toEqual({ x: 2.5, y: 3.5 });
    // A 2×2 token covering cells 2–3 × 3–4 is centred at (3, 4).
    expect(snapCenter({ x: 3.3, y: 3.8 }, sq(2))).toEqual({ x: 3, y: 4 });
    expect(footprintCells({ x: 3, y: 4 }, sq(2))).toEqual([
      { col: 2, row: 3 },
      { col: 3, row: 3 },
      { col: 2, row: 4 },
      { col: 3, row: 4 },
    ]);
  });

  it('odd sizes snap to cell centres, even sizes to grid intersections, tiny to cell centres', () => {
    for (let x = -5; x <= 5; x += 0.05) {
      const p = { x, y: -x };
      for (const n of [1, 3]) {
        const s = snapCenter(p, sq(n));
        expect(Math.abs(s.x % 1), `${n} @ ${x}`).toBeCloseTo(0.5);
      }
      for (const n of [2, 4]) {
        const s = snapCenter(p, sq(n));
        expect(Number.isInteger(s.x), `${n} @ ${x}`).toBe(true);
      }
      expect(Math.abs(snapCenter(p, sq(0.5)).x % 1)).toBeCloseTo(0.5);
    }
  });

  it('snapping picks the NEAREST legal centre, is idempotent, and never moves more than half a cell', () => {
    for (let x = -3; x <= 3; x += 0.01) {
      for (const n of [0.5, 1, 2, 3, 4]) {
        const s = snapCenter({ x, y: x }, sq(n));
        expect(isSnapped(s, sq(n))).toBe(true);
        expect(snapCenter(s, sq(n))).toEqual(s);
        expect(Math.abs(s.x - x)).toBeLessThanOrEqual(0.5 + 1e-9);
      }
    }
  });

  it('a token covers exactly size × size cells; a tiny token covers its one cell', () => {
    for (const n of [1, 2, 3, 4]) {
      const c = snapCenter({ x: 10.2, y: 7.9 }, sq(n));
      expect(footprintCells(c, sq(n))).toHaveLength(n * n);
    }
    expect(footprintCells({ x: 4.5, y: 1.5 }, sq(0.5))).toEqual([{ col: 4, row: 1 }]);
    expect(cellAt({ x: -0.1, y: 0 })).toEqual({ col: -1, row: 0 });
  });

  it('refuses non-finite coordinates', () => {
    expect(() => snapCenter({ x: Number.NaN, y: 0 }, sq(1))).toThrow(RangeError);
    expect(() => cellAt({ x: Infinity, y: 0 })).toThrow(RangeError);
  });
});

describe('coordinate transforms — T2.28', () => {
  const offsetGrid: GridSpec = { cellPixels: 64, originX: 12, originY: -7 };

  it('grid ↔ map pixels round-trips exactly and honours the grid offset', () => {
    expect(gridToPixel({ x: 0, y: 0 }, offsetGrid)).toEqual({ x: 12, y: -7 });
    expect(gridToPixel({ x: 2.5, y: 1 }, offsetGrid)).toEqual({ x: 172, y: 57 });
    for (const p of [
      { x: 0, y: 0 },
      { x: 3.5, y: -2 },
      { x: 101.25, y: 7.75 },
    ]) {
      const back = pixelToGrid(gridToPixel(p, offsetGrid), offsetGrid);
      expect(back.x).toBeCloseTo(p.x, 10);
      expect(back.y).toBeCloseTo(p.y, 10);
    }
    expect(() => pixelToGrid({ x: 0, y: 0 }, { cellPixels: 0, originX: 0, originY: 0 })).toThrow(
      RangeError,
    );
  });

  it('screen ↔ map round-trips at any zoom; the viewport centre shows the camera centre', () => {
    const view = { width: 1280, height: 720 };
    for (const zoom of [0.25, 1, 3.7]) {
      const cam = { centerX: 400, centerY: 300, zoom };
      expect(screenToMap({ x: 640, y: 360 }, cam, view)).toEqual({ x: 400, y: 300 });
      for (const s of [
        { x: 0, y: 0 },
        { x: 1280, y: 720 },
        { x: 17.5, y: 600 },
      ]) {
        const back = mapToScreen(screenToMap(s, cam, view), cam, view);
        expect(back.x).toBeCloseTo(s.x, 9);
        expect(back.y).toBeCloseTo(s.y, 9);
      }
    }
    expect(() => screenToMap({ x: 0, y: 0 }, { centerX: 0, centerY: 0, zoom: 0 }, view)).toThrow(
      RangeError,
    );
  });

  it('a click on screen lands in the expected cell (full chain)', () => {
    const view = { width: 1000, height: 800 };
    const cam = { centerX: 500, centerY: 400, zoom: 2 };
    // Screen centre → map (500,400) → grid (10, 8) with 50 px cells → cell (10,8).
    const mapPoint = screenToMap({ x: 500, y: 400 }, cam, view);
    expect(cellAt(pixelToGrid(mapPoint, grid))).toEqual({ col: 10, row: 8 });
  });
});

describe('scene bounds and server canonicalization — T2.28', () => {
  const scene = { widthPixels: 500, heightPixels: 300 }; // 10 × 6 cells at 50 px

  it('bounds come from the image size and grid offset', () => {
    expect(sceneGridBounds(scene, grid)).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 6 });
    expect(sceneGridBounds(scene, { cellPixels: 50, originX: 25, originY: 0 })).toEqual({
      minX: -0.5,
      minY: 0,
      maxX: 9.5,
      maxY: 6,
    });
  });

  it('whole footprints must fit; edges are inclusive', () => {
    expect(isWithinScene({ x: 0.5, y: 0.5 }, sq(1), scene, grid)).toBe(true);
    expect(isWithinScene({ x: 9.5, y: 5.5 }, sq(1), scene, grid)).toBe(true);
    expect(isWithinScene({ x: 10.5, y: 5.5 }, sq(1), scene, grid)).toBe(false);
    expect(isWithinScene({ x: 9, y: 5 }, sq(2), scene, grid)).toBe(true);
    expect(isWithinScene({ x: 10, y: 5 }, sq(2), scene, grid)).toBe(false); // half off the edge
    expect(isWithinScene({ x: -0.5, y: 2.5 }, sq(1), scene, grid)).toBe(false);
  });

  it('canonical position = snapped and inside; anything else is refused (never clamped)', () => {
    expect(canonicalTokenPosition({ x: 2.9, y: 3.1 }, sq(1), scene, grid)).toEqual({
      x: 2.5,
      y: 3.5,
    });
    expect(canonicalTokenPosition({ x: 9.8, y: 5.6 }, sq(2), scene, grid)).toBeNull(); // snaps to (10,6): off the edge
    expect(canonicalTokenPosition({ x: 50, y: 50 }, sq(1), scene, grid)).toBeNull();
    expect(canonicalTokenPosition({ x: Number.NaN, y: 1 }, sq(1), scene, grid)).toBeNull();
    expect(canonicalTokenPosition({ x: 2, y: 2 }, sq(5), scene, grid)).toBeNull(); // unsupported size
    expect(
      canonicalTokenPosition({ x: 2, y: 2 }, { width: 1.5, height: 1 }, scene, grid),
    ).toBeNull();
  });

  it('distance in cells counts a diagonal step as one', () => {
    expect(gridDistanceCells({ x: 0.5, y: 0.5 }, { x: 3.5, y: 0.5 })).toBe(3);
    expect(gridDistanceCells({ x: 0.5, y: 0.5 }, { x: 3.5, y: 2.5 })).toBe(3);
    expect(gridDistanceCells({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0);
  });
});
