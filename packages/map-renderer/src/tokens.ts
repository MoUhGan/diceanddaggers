import { snapCenter, type Footprint, type Point } from '@vtt/game-engine';

/**
 * Pure token geometry for the renderer (T2.34; MAP_ENGINE §6) — no PixiJS here, so it is
 * unit-tested directly. All points are GRID units (token centres, ADR-047).
 */

/** What the renderer draws for one token (already authorized for this viewer). */
export type RenderToken = {
  id: string;
  label: string;
  /** Centre in grid units. */
  position: Point;
  size: Footprint;
  rotation: number;
  /** This viewer may drag it (server still decides on drop). */
  draggable: boolean;
  /** DM view only: hidden from players (drawn translucent). */
  hiddenFromPlayers?: boolean;
  /** DM view only: players cannot see it because it is under fog (MVP-4). */
  inFog?: boolean;
  /** The viewer's own token (drawn in the "mine" colour). */
  mine?: boolean;
  /** Condition icons shown on the token (image URLs, e.g. SVG data URLs), from the combat tracker. */
  badges?: readonly string[] | undefined;
  /** The mark drawn over a down or dead token (an image URL). */
  stateIcon?: string | undefined;
  /** Its turn in combat: drawn with a gold ring. */
  active?: boolean | undefined;
  /** A picture to show inside the token (character portrait), loaded once and cached. */
  imageUrl?: string | undefined;
  /** Token colour (player's pick, or red for creatures the DM controls). */
  color?: number | undefined;
  /** The chosen action can target it: drawn with a gold target ring. */
  targetable?: boolean | undefined;
  /** At 0 HP ('down') or dead: drawn grey with a mark. */
  state?: 'down' | 'dead' | undefined;
  /** Part of the DM's group selection: drawn with a blue ring. */
  grouped?: boolean | undefined;
  /**
   * A 3D model's live picture (owner request 2026-12-16): drawn standing on the token's
   * base instead of the portrait. The canvas is redrawn in place; `version` bumps each time.
   */
  model?: TokenModelVisual | undefined;
};

/** A canvas someone else keeps redrawing (the 3D token stage), shown as a token's figure. */
export type TokenModelVisual = { canvas: HTMLCanvasElement; version: number };

/** Axis-aligned footprint rectangle in grid units: [x0, x1) × [y0, y1). */
export function footprintRect(t: Pick<RenderToken, 'position' | 'size'>) {
  const w = t.size.width;
  const h = t.size.height;
  return {
    x0: t.position.x - w / 2,
    y0: t.position.y - h / 2,
    x1: t.position.x + w / 2,
    y1: t.position.y + h / 2,
  };
}

/**
 * The token under a grid point: the LAST one in draw order wins (it is drawn on top).
 * Small (½) tokens get a full-cell hit area so they stay easy to grab.
 */
export function tokenAt(tokens: readonly RenderToken[], p: Point): RenderToken | null {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const t = tokens[i];
    if (!t) continue;
    const pad = (s: number) => (s < 1 ? (1 - s) / 2 : 0);
    const r = footprintRect(t);
    const px = pad(t.size.width);
    const py = pad(t.size.height);
    if (p.x >= r.x0 - px && p.x < r.x1 + px && p.y >= r.y0 - py && p.y < r.y1 + py) return t;
  }
  return null;
}

/**
 * Where a dragged token would land: keep the offset between the pointer and the token
 * centre from the moment it was grabbed, then snap like the server does.
 */
export function dragTarget(grabbed: Point, grabCenter: Point, pointer: Point, f: Footprint): Point {
  return snapCenter(
    { x: pointer.x + (grabCenter.x - grabbed.x), y: pointer.y + (grabCenter.y - grabbed.y) },
    f,
  );
}

/** Pointer travel (screen px) below which a press is a click, not a drag. */
export const CLICK_SLOP_PX = 4;

/** A placed map object as the renderer draws it (already authorized for this viewer). */
export type RenderObject = {
  id: string;
  kind: 'pin' | 'shape' | 'text' | 'drawing';
  /** Centre and size in grid units. */
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** Label (pin, shape) or the text itself. */
  text: string;
  /** `#rrggbb` */
  color: string;
  /** DM view only: on the DM-only layer or hidden from players (drawn translucent). */
  hiddenFromPlayers?: boolean;
  /** A drawing's line: its points in grid units, and its width (grid units). */
  points?: readonly Point[];
  lineWidth?: number;
};

/** `#rrggbb` → 0xRRGGBB, with a neutral fallback for anything else. */
export function colorNumber(hex: string): number {
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? Number.parseInt(hex.slice(1), 16) : 0x999999;
}
