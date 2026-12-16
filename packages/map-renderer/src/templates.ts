import type { Point } from '@vtt/game-engine';

/**
 * Area-of-effect templates (owner request 2026-11-18; SRD 5.2.1 "Areas of Effect"), pure
 * geometry in GRID units so it is testable without PixiJS.
 *   sphere — radius `size` around `origin`
 *   cube   — a square `size` wide centred on `origin`
 *   cone   — from `origin` toward `toward`, `size` long, as wide as it is long at the end
 *   line   — from `origin` toward `toward`, `size` long and 1 cell (5 ft) wide
 */
export type AoeKind = 'sphere' | 'cube' | 'cone' | 'line';
export type AoeTemplate = {
  kind: AoeKind;
  origin: Point;
  /** Direction point for cones and lines (ignored by sphere/cube). */
  toward: Point | null;
  /** Size in grid cells (radius, side or length). */
  size: number;
  /** Out of range: drawn red. */
  blocked?: boolean | undefined;
};

/** Squares a token can still reach this turn (centre in grid units, size and reach in cells). */
/**
 * Squares a token can still reach this turn. With tokenId set, dragging THAT token stops at
 * the edge of the range (owner request 2026-11-20): each square is one cell, diagonals too.
 */
/** A start spot to mark for the DM (owner request 2026-12-16): heroes green, enemies red. */
export type StartMark = { at: Point; side: 'heroes' | 'enemies' };

export type MoveRange = {
  center: Point;
  size: number;
  cells: number;
  tokenId?: string | undefined;
};

/** Keep a drag target within the range (Chebyshev distance from the centre). */
export function clampToRange(target: Point, r: MoveRange): Point {
  const c = Math.max(0, r.cells);
  return {
    x: Math.min(Math.max(target.x, r.center.x - c), r.center.x + c),
    y: Math.min(Math.max(target.y, r.center.y - c), r.center.y + c),
  };
}
/** Normal (and long) range around a token, in cells. */
export type RangeRings = { center: Point; cells: number; longCells?: number | undefined };

/** Unit direction from origin toward the target (default: to the right). */
function dir(t: AoeTemplate): Point {
  const dx = (t.toward?.x ?? t.origin.x + 1) - t.origin.x;
  const dy = (t.toward?.y ?? t.origin.y) - t.origin.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

/** The template's outline as a polygon (grid units); spheres return null (draw a circle). */
export function templatePolygon(t: AoeTemplate): Point[] | null {
  const o = t.origin;
  if (t.kind === 'sphere') return null;
  if (t.kind === 'cube') {
    const h = t.size / 2;
    return [
      { x: o.x - h, y: o.y - h },
      { x: o.x + h, y: o.y - h },
      { x: o.x + h, y: o.y + h },
      { x: o.x - h, y: o.y + h },
    ];
  }
  const d = dir(t);
  const n = { x: -d.y, y: d.x };
  const end = { x: o.x + d.x * t.size, y: o.y + d.y * t.size };
  if (t.kind === 'cone') {
    const half = t.size / 2;
    return [
      o,
      { x: end.x + n.x * half, y: end.y + n.y * half },
      { x: end.x - n.x * half, y: end.y - n.y * half },
    ];
  }
  const w = 0.5; // a 5-ft-wide line
  return [
    { x: o.x + n.x * w, y: o.y + n.y * w },
    { x: end.x + n.x * w, y: end.y + n.y * w },
    { x: end.x - n.x * w, y: end.y - n.y * w },
    { x: o.x - n.x * w, y: o.y - n.y * w },
  ];
}

function inPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (!a || !b) continue;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Is a point (e.g. a token centre) inside the template? */
export function templateContains(t: AoeTemplate, p: Point): boolean {
  if (t.kind === 'sphere') return Math.hypot(p.x - t.origin.x, p.y - t.origin.y) <= t.size;
  const poly = templatePolygon(t);
  return !!poly && inPolygon(p, poly);
}
