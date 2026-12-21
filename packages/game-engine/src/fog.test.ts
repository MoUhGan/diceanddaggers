import { describe, expect, it } from 'vitest';
import { brushCells, cellSet, cellsToRects } from './fog';

const bounds = { x: 0, y: 0, w: 10, h: 8 };
const area = (rs: { w: number; h: number }[]) => rs.reduce((n, r) => n + r.w * r.h, 0);

describe('fog cells', () => {
  it('a reveal bigger than the map leaves nothing covered (Reveal all)', () => {
    const seen = cellSet(bounds, [{ x: -1, y: -1, w: 12, h: 10 }]);
    expect(cellsToRects(bounds, (x, y) => !seen.has(x, y))).toEqual([]);
  });
  it('overlapping reveals leave exactly the rest covered, in few pieces', () => {
    const seen = cellSet(bounds, [
      { x: 1, y: 1, w: 4, h: 4 },
      { x: 3, y: 3, w: 4, h: 4 },
    ]);
    const covered = cellsToRects(bounds, (x, y) => !seen.has(x, y));
    expect(area(covered)).toBe(80 - (16 + 16 - 4));
    expect(covered.length).toBeLessThan(12);
  });
  it('the brush leaves no gaps on a fast stroke, and is round', () => {
    const line = brushCells({ col: 0, row: 0 }, { col: 9, row: 3 }, 1);
    expect(new Set(line.map((c) => c.x)).size).toBe(10);
    expect(brushCells({ col: 5, row: 5 }, { col: 5, row: 5 }, 3)).toHaveLength(9);
    const five = brushCells({ col: 5, row: 5 }, { col: 5, row: 5 }, 5);
    expect(five).toHaveLength(21); // no corners
  });
});
