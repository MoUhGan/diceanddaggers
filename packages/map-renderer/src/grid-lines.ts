/**
 * Square-grid overlay geometry (MAP_ENGINE §5.3) — T2.30. Pure: returns the map-pixel
 * positions of every grid line that crosses the scene, honouring the grid offset.
 */
import type { GridSpec, SceneBounds } from '@vtt/game-engine';

/** More lines than this would be unreadable anyway; the overlay is then skipped. */
export const MAX_GRID_LINES = 4000;

export type GridLines = { vertical: number[]; horizontal: number[] };

function axis(origin: number, cell: number, extent: number): number[] {
  // First line at or after 0: origin shifted by a whole number of cells.
  const first = origin - Math.floor(origin / cell) * cell;
  const out: number[] = [];
  for (let k = 0; ; k++) {
    const p = first + k * cell;
    if (p > extent + 1e-9) break;
    out.push(p);
  }
  return out;
}

/** Line positions, or null when the grid would be too dense to draw. */
export function squareGridLines(scene: SceneBounds, grid: GridSpec): GridLines | null {
  if (!(grid.cellPixels > 0)) throw new RangeError('cellPixels must be positive');
  const estimate = scene.widthPixels / grid.cellPixels + scene.heightPixels / grid.cellPixels;
  if (estimate > MAX_GRID_LINES) return null;
  return {
    vertical: axis(grid.originX, grid.cellPixels, scene.widthPixels),
    horizontal: axis(grid.originY, grid.cellPixels, scene.heightPixels),
  };
}
