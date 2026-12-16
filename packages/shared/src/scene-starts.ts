import { z } from 'zod';

/**
 * Start spots (owner request 2026-12-16): every map has a spot where heroes are placed and
 * a different one for enemies. The DM sets them on the Map tab; until then heroes start on
 * the left side of the map and enemies on the right. Placing a token there takes the
 * nearest free squares, so a party lines up side by side instead of stacking.
 *
 * Spots are grid units (a cell's centre, like token positions), kept in `scenes.settings`.
 */
export const StartSpot = z
  .object({ x: z.number().finite().min(0).max(10_000), y: z.number().finite().min(0).max(10_000) })
  .strict();
export type StartSpot = z.infer<typeof StartSpot>;

export const SceneStarts = z
  .object({ heroes: StartSpot.nullable(), enemies: StartSpot.nullable() })
  .strict();
export type SceneStarts = z.infer<typeof SceneStarts>;

export type StartSide = keyof SceneStarts;

/** The spots saved in a scene's settings (anything malformed counts as not set). */
export function savedStarts(settings: unknown): SceneStarts {
  const raw = (settings as { starts?: unknown } | null)?.starts as
    Record<string, unknown> | undefined;
  const one = (v: unknown) => {
    const p = StartSpot.safeParse(v);
    return p.success ? p.data : null;
  };
  return { heroes: one(raw?.heroes), enemies: one(raw?.enemies) };
}

/** Where a side starts on a map of `cols` × `rows` cells: the DM's spot, or the default. */
export function startSpot(starts: SceneStarts, side: StartSide, cols: number, rows: number) {
  const set = starts[side];
  if (set) return set;
  const inset = Math.max(0, Math.min(2, Math.floor(cols / 4)));
  const y = Math.floor(rows / 2) + 0.5;
  return side === 'heroes' ? { x: inset + 0.5, y } : { x: cols - inset - 0.5, y };
}

export type PlacedToken = {
  position: { x: number; y: number };
  size: { width: number; height: number };
};

/**
 * The centre for a `size`-square token on the free squares nearest `spot`: rings outward from
 * the spot's cell, inside the map, not overlapping any token in `taken`. Null when the map is
 * full (callers then fall back to the spot itself).
 */
export function freeSpotNear(
  spot: { x: number; y: number },
  size: number,
  taken: readonly PlacedToken[],
  cols: number,
  rows: number,
): { x: number; y: number } | null {
  const s = Math.max(1, Math.ceil(size));
  const fits = (i: number, j: number) => {
    if (i < 0 || j < 0 || i + s > cols || j + s > rows) return false;
    return taken.every((t) => {
      const l = t.position.x - t.size.width / 2;
      const r = t.position.x + t.size.width / 2;
      const top = t.position.y - t.size.height / 2;
      const b = t.position.y + t.size.height / 2;
      return i + s <= l + 1e-6 || i >= r - 1e-6 || j + s <= top + 1e-6 || j >= b - 1e-6;
    });
  };
  // The cell the token's top-left would take for it to be centred on the spot.
  const ci = Math.round(spot.x - s / 2);
  const cj = Math.round(spot.y - s / 2);
  const far = Math.max(cols, rows);
  for (let ring = 0; ring <= far; ring++) {
    let best: { i: number; j: number; d: number } | null = null;
    for (let di = -ring; di <= ring; di++) {
      for (let dj = -ring; dj <= ring; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
        const i = ci + di;
        const j = cj + dj;
        if (!fits(i, j)) continue;
        // Within a ring: same row first (a line of heroes), then nearest.
        const d = Math.abs(dj) * 10 + Math.abs(di);
        if (!best || d < best.d) best = { i, j, d };
      }
    }
    if (best) return { x: best.i + s / 2, y: best.j + s / 2 };
  }
  return null;
}
