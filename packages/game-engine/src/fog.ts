/**
 * Fog as whole grid cells (playtest 2026-12-20: a brush to draw fog freehand). Any set of
 * cells becomes a short list of rectangles that never overlap: the server stores the revealed
 * ones, the map draws the covered ones.
 */
export type CellRect = { x: number; y: number; w: number; h: number };

/** The cells of `bounds` for which `has` is true, as non-overlapping rectangles. */
export function cellsToRects(bounds: CellRect, has: (x: number, y: number) => boolean): CellRect[] {
  const out: CellRect[] = [];
  // Rectangles that reach down to the row just finished, by their left edge.
  let open = new Map<number, CellRect>();
  for (let y = bounds.y; y < bounds.y + bounds.h; y++) {
    const next = new Map<number, CellRect>();
    let x = bounds.x;
    while (x < bounds.x + bounds.w) {
      if (!has(x, y)) {
        x++;
        continue;
      }
      const from = x;
      while (x < bounds.x + bounds.w && has(x, y)) x++;
      const above = open.get(from);
      if (above && above.w === x - from) {
        above.h += 1;
        next.set(from, above);
      } else {
        const r = { x: from, y, w: x - from, h: 1 };
        out.push(r);
        next.set(from, r);
      }
    }
    open = next;
  }
  return out;
}

/** A test for "is this cell inside one of these rectangles?", quick for many cells. */
export function cellSet(bounds: CellRect, rects: readonly CellRect[]) {
  const on = new Uint8Array(bounds.w * bounds.h);
  const at = (x: number, y: number) =>
    x < bounds.x || y < bounds.y || x >= bounds.x + bounds.w || y >= bounds.y + bounds.h
      ? -1
      : (y - bounds.y) * bounds.w + (x - bounds.x);
  const set = (list: readonly CellRect[], value: boolean) => {
    for (const r of list) {
      const x0 = Math.max(bounds.x, Math.floor(r.x));
      const y0 = Math.max(bounds.y, Math.floor(r.y));
      const x1 = Math.min(bounds.x + bounds.w, Math.ceil(r.x + r.w));
      const y1 = Math.min(bounds.y + bounds.h, Math.ceil(r.y + r.h));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) on[at(x, y)] = value ? 1 : 0;
    }
  };
  set(rects, true);
  return { has: (x: number, y: number) => on[at(x, y)] === 1, set };
}

/** The cells a round brush `size` cells wide covers when moved from one cell to another. */
export function brushCells(
  from: { col: number; row: number },
  to: { col: number; row: number },
  size: number,
): { x: number; y: number }[] {
  const reach = Math.floor(size / 2);
  const steps = Math.max(1, Math.abs(to.col - from.col), Math.abs(to.row - from.row));
  const out = new Map<string, { x: number; y: number }>();
  for (let i = 0; i <= steps; i++) {
    const cx = Math.round(from.col + ((to.col - from.col) * i) / steps);
    const cy = Math.round(from.row + ((to.row - from.row) * i) / steps);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (dx * dx + dy * dy > (size / 2) ** 2) continue;
        out.set(`${cx + dx},${cy + dy}`, { x: cx + dx, y: cy + dy });
      }
    }
  }
  return [...out.values()];
}
