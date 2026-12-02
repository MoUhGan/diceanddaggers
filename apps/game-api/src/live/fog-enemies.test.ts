import { describe, expect, it } from 'vitest';
import { enemyFogBox, fogOverBoxes } from './fog-commands.js';

const inside = (p: { x: number; y: number }, r: { x: number; y: number; w: number; h: number }) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

describe('fog over enemies (owner request 2026-12-02)', () => {
  const scene = { width_px: 1500, height_px: 1000, grid_cell_px: '50' }; // 30 × 20 cells

  it('boxes a token with two cells of margin on each side', () => {
    expect(enemyFogBox({ x: 10.5, y: 5.5, w: 1, h: 1 })).toEqual({ x: 8, y: 3, w: 5, h: 5 });
    expect(enemyFogBox({ x: 11, y: 6, w: 2, h: 2 })).toEqual({ x: 8, y: 3, w: 6, h: 6 });
  });

  it('fog that was off becomes "all revealed but the enemies"', () => {
    const enemy = { x: 10.5, y: 5.5 };
    const hero = { x: 25.5, y: 15.5 };
    const fog = fogOverBoxes({ enabled: false, reveals: [] }, scene, [
      enemyFogBox({ ...enemy, w: 1, h: 1 }),
    ]);
    expect(fog.enabled).toBe(true);
    // The same rule the server uses for players (FOGGED_SQL): centre outside every reveal.
    expect(fog.reveals.some((r) => inside(enemy, r))).toBe(false);
    expect(fog.reveals.some((r) => inside(hero, r))).toBe(true);
  });

  it('fog already on keeps its reveals and only loses the boxes', () => {
    const reveals = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }];
    const fog = fogOverBoxes({ enabled: true, reveals }, scene, [{ x: 20, y: 20, w: 2, h: 2 }]);
    expect(fog.reveals).toEqual(reveals);
  });
});
