/**
 * Square-grid math shared by the browser (preview) and game-api (authority) — T2.28.
 * Pure functions only: no I/O, no randomness, no clocks.
 *
 * Coordinate spaces (MAP_ENGINE.md §5):
 *   - **grid units**: cell (col,row) spans [col, col+1) × [row, row+1); token positions are
 *     stored here as the token's CENTER (ADR-047, `positionAnchorVersion = 1`).
 *   - **map pixels**: the scene's image space; grid unit (0,0) sits at the grid origin
 *     (offset), one unit = `cellPixels` pixels.
 *   - **screen pixels**: the canvas viewport; a camera maps screen ↔ map pixels.
 *
 * Center-anchor rule: a token of width w occupies cells [cx − w/2, cx + w/2). Odd sizes
 * centre on a cell centre (x.5), even sizes on a grid intersection (integer); tiny tokens
 * (size < 1) sit at a cell centre.
 */

export const POSITION_ANCHOR_VERSION = 1 as const;

export type Point = { x: number; y: number };
export type Footprint = { width: number; height: number };
export type Cell = { col: number; row: number };
export type GridSpec = { cellPixels: number; originX: number; originY: number };
export type SceneBounds = { widthPixels: number; heightPixels: number };
export type Camera = { centerX: number; centerY: number; zoom: number };
export type Viewport = { width: number; height: number };

/** Token sizes the engine accepts: tiny (½) and whole cells 1–4 (MAP_ENGINE size categories). */
export const TOKEN_SIZES = [0.5, 1, 2, 3, 4] as const;

const EPS = 1e-9;

function assertFinite(...values: number[]): void {
  for (const v of values)
    if (!Number.isFinite(v)) throw new RangeError('Coordinates must be finite numbers');
}

export function isValidTokenSize(size: number): boolean {
  return (TOKEN_SIZES as readonly number[]).includes(size);
}

/** Snap one axis of a center to the nearest legal center for a footprint of `size` cells. */
function snapAxis(center: number, size: number): number {
  if (size < 1) return Math.floor(center) + 0.5;
  // Top-left edge must land on a grid line: edge = round(center − size/2).
  // `+ EPS` makes exact halfway points round consistently up (no −0 / banker surprises).
  const edge = Math.floor(center - size / 2 + 0.5 + EPS);
  return edge + size / 2;
}

/** Nearest legal center for a token (ADR-047). Values are exact multiples of 0.5. */
export function snapCenter(p: Point, f: Footprint): Point {
  assertFinite(p.x, p.y, f.width, f.height);
  return { x: snapAxis(p.x, f.width), y: snapAxis(p.y, f.height) };
}

/** True when `p` already is a legal snapped center for the footprint. */
export function isSnapped(p: Point, f: Footprint): boolean {
  const s = snapCenter(p, f);
  return Math.abs(s.x - p.x) < EPS && Math.abs(s.y - p.y) < EPS;
}

/** The cell containing a point (in grid units). */
export function cellAt(p: Point): Cell {
  assertFinite(p.x, p.y);
  return { col: Math.floor(p.x + EPS), row: Math.floor(p.y + EPS) };
}

export function cellCenter(c: Cell): Point {
  return { x: c.col + 0.5, y: c.row + 0.5 };
}

/** Every cell a token covers (a tiny token covers the one cell it sits in). */
export function footprintCells(center: Point, f: Footprint): Cell[] {
  if (f.width < 1 || f.height < 1) return [cellAt(center)];
  const left = Math.round(center.x - f.width / 2);
  const top = Math.round(center.y - f.height / 2);
  const cells: Cell[] = [];
  for (let row = top; row < top + f.height; row++) {
    for (let col = left; col < left + f.width; col++) cells.push({ col, row });
  }
  return cells;
}

/** Grid units → map pixels. */
export function gridToPixel(p: Point, g: GridSpec): Point {
  return { x: g.originX + p.x * g.cellPixels, y: g.originY + p.y * g.cellPixels };
}

/** Map pixels → grid units (exact inverse of gridToPixel). */
export function pixelToGrid(p: Point, g: GridSpec): Point {
  if (!(g.cellPixels > 0)) throw new RangeError('cellPixels must be positive');
  return { x: (p.x - g.originX) / g.cellPixels, y: (p.y - g.originY) / g.cellPixels };
}

/** Screen pixels → map pixels for a camera looking at (centerX, centerY) at `zoom`. */
export function screenToMap(s: Point, cam: Camera, view: Viewport): Point {
  if (!(cam.zoom > 0)) throw new RangeError('zoom must be positive');
  return {
    x: cam.centerX + (s.x - view.width / 2) / cam.zoom,
    y: cam.centerY + (s.y - view.height / 2) / cam.zoom,
  };
}

/** Map pixels → screen pixels (exact inverse of screenToMap). */
export function mapToScreen(m: Point, cam: Camera, view: Viewport): Point {
  return {
    x: (m.x - cam.centerX) * cam.zoom + view.width / 2,
    y: (m.y - cam.centerY) * cam.zoom + view.height / 2,
  };
}

/** The scene's extent in grid units: [minX, maxX) × [minY, maxY). */
export function sceneGridBounds(
  scene: SceneBounds,
  g: GridSpec,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const tl = pixelToGrid({ x: 0, y: 0 }, g);
  const br = pixelToGrid({ x: scene.widthPixels, y: scene.heightPixels }, g);
  return { minX: tl.x, minY: tl.y, maxX: br.x, maxY: br.y };
}

/**
 * Whether a token's whole footprint lies inside the scene. The server REFUSES moves that
 * fail this (it never silently clamps a position the player did not ask for).
 */
export function isWithinScene(
  center: Point,
  f: Footprint,
  scene: SceneBounds,
  g: GridSpec,
): boolean {
  const b = sceneGridBounds(scene, g);
  const w = Math.max(f.width, 1);
  const h = Math.max(f.height, 1);
  const halfW = f.width < 1 ? 0.5 : w / 2;
  const halfH = f.height < 1 ? 0.5 : h / 2;
  return (
    center.x - halfW >= b.minX - EPS &&
    center.y - halfH >= b.minY - EPS &&
    center.x + halfW <= b.maxX + EPS &&
    center.y + halfH <= b.maxY + EPS
  );
}

/**
 * Distance between two token centers in whole cells, counting a diagonal step as one
 * cell (the common square-grid default). Alternative rules (e.g. 5-10-5) arrive with the
 * campaign rules settings (GAME_RULES.md), not here.
 */
export function gridDistanceCells(a: Point, b: Point): number {
  assertFinite(a.x, a.y, b.x, b.y);
  return Math.max(Math.round(Math.abs(a.x - b.x)), Math.round(Math.abs(a.y - b.y)));
}

/**
 * Cells between two creatures' nearest edges: 1 = next to each other, however big they are.
 * (Centre to centre, a Large creature right beside you would count as two cells away.)
 */
export function tokenGapCells(a: Point, sizeA: number, b: Point, sizeB: number): number {
  const cells = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  return Math.max(
    0,
    Math.round(cells - (Math.max(1, sizeA) - 1) / 2 - (Math.max(1, sizeB) - 1) / 2),
  );
}

/**
 * Canonicalize a requested token position on the server: snap it, then require that the
 * snapped footprint lies inside the scene. Returns null when the move must be refused.
 */
export function canonicalTokenPosition(
  requested: Point,
  f: Footprint,
  scene: SceneBounds,
  g: GridSpec,
): Point | null {
  if (!isValidTokenSize(f.width) || !isValidTokenSize(f.height)) return null;
  if (!Number.isFinite(requested.x) || !Number.isFinite(requested.y)) return null;
  const s = snapCenter(requested, f);
  return isWithinScene(s, f, scene, g) ? s : null;
}
