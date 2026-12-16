import {
  freeSpotNear,
  savedStarts,
  startSpot,
  type PlacedToken,
  type StartSide,
} from '@vtt/shared';
import type { Queryable } from '../security/campaign-access.js';

/**
 * Where a new token starts on a scene (owner request 2026-12-16): the free squares nearest
 * the scene's hero or enemy start spot (see @vtt/shared scene-starts).
 */
export type StartGeo = {
  width_px: number;
  height_px: number;
  grid_cell_px: string;
  grid_offset_x: string;
  grid_offset_y: string;
  settings: unknown;
};

export function gridSize(geo: StartGeo): { cols: number; rows: number } {
  const cell = Number(geo.grid_cell_px);
  return {
    cols: Math.max(1, Math.floor((geo.width_px - Number(geo.grid_offset_x)) / cell)),
    rows: Math.max(1, Math.floor((geo.height_px - Number(geo.grid_offset_y)) / cell)),
  };
}

export async function tokensOnScene(
  db: Queryable,
  campaignId: string,
  sceneId: string,
): Promise<PlacedToken[]> {
  const r = await db.query<{ x: string; y: string; w: string; h: string }>(
    `SELECT position_x::text AS x, position_y::text AS y, width_cells::text AS w, height_cells::text AS h
       FROM tokens WHERE campaign_id = $1 AND scene_id = $2`,
    [campaignId, sceneId],
  );
  return r.rows.map((t) => ({
    position: { x: Number(t.x), y: Number(t.y) },
    size: { width: Number(t.w), height: Number(t.h) },
  }));
}

/** The centre for a `cells`-square token at `side`'s start, given the tokens already there. */
export function startPosition(
  geo: StartGeo,
  side: StartSide,
  cells: number,
  taken: readonly PlacedToken[],
): { x: number; y: number } {
  const { cols, rows } = gridSize(geo);
  const spot = startSpot(savedStarts(geo.settings), side, cols, rows);
  return freeSpotNear(spot, cells, taken, cols, rows) ?? spot;
}
