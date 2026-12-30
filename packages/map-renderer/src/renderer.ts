/**
 * PixiJS 8 map renderer — T2.30 (MAP_ENGINE §4). Browser-only: import it dynamically from
 * a client component, never from a server component.
 *
 * It draws ONLY what it is given (an already-authorized scene view and its tokens) and owns
 * nothing durable: the camera is local and transient, and pointer input produces previews,
 * selections and drop REQUESTS (callbacks), never game state. Tokens (T2.34) sit above the
 * grid; other people's drags show as ghosts. Objects and fog arrive in later tasks.
 */
import {
  clampToRange,
  templatePolygon,
  type AoeTemplate,
  type MoveRange,
  type StartMark,
  type RangeRings,
} from './templates';
import {
  brushCells,
  cellAt,
  cellSet,
  cellsToRects,
  gridToPixel,
  pixelToGrid,
  screenToMap,
  type Camera,
  type Cell,
  type CellRect,
  type GridSpec,
  type Point,
  type Viewport,
} from '@vtt/game-engine';
import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import {
  clampCamera,
  fitCamera,
  panBy,
  worldTransform,
  zoomAt,
  zoomLimits,
  type ZoomLimits,
} from './camera';
import { squareGridLines } from './grid-lines';
import {
  droppingAt,
  isMoving,
  motionLook,
  restingAt,
  stepMotion,
  type MotionGoal,
  type MotionState,
} from './motion';
import {
  CLICK_SLOP_PX,
  colorNumber,
  dragTarget,
  tokenAt,
  type RenderObject,
  type RenderToken,
  type TokenModelVisual,
} from './tokens';

/** What the renderer is allowed to show for one scene. */
export type MapSceneView = {
  widthPixels: number;
  heightPixels: number;
  /** Square grid to overlay, or null (e.g. hex grids, which arrive in a later phase). */
  grid: GridSpec | null;
  /** Short-lived authorized URL for the background, or null for a plain board. */
  backgroundUrl: string | null;
};

/** Fog lite (MVP-4): when enabled, everything outside the revealed cell rectangles is covered. */
export type RenderFog = {
  enabled: boolean;
  reveals: readonly { x: number; y: number; w: number; h: number }[];
  /** true for players (solid), false for the DM (see-through). */
  opaque: boolean;
};

export type MapRendererCallbacks = {
  /** Fired after every camera change (pan, zoom, fit, resize). */
  onCamera?: (camera: Camera, limits: ZoomLimits) => void;
  /** The grid cell under the pointer, or null when the pointer is off the map. */
  onPointerCell?: (cell: Cell | null) => void;
  /** Background failed to load, or the GPU context was lost. */
  onProblem?: (problem: 'background' | 'context-lost') => void;
  /** A click (not a drag) on a token, or on empty map (null). */
  /** additive: Shift/Ctrl/Cmd held (add to / remove from a group selection). */
  onTokenSelect?: (tokenId: string | null, additive?: boolean) => void;
  /** While dragging a token: its snapped target (grid units); null when the drag ends/cancels. */
  onTokenDrag?: (tokenId: string, target: Point | null) => void;
  /** A drag finished on a new snapped spot. The renderer never moves tokens itself. */
  onTokenDrop?: (tokenId: string, target: Point) => void;
  /** Area tool: the DM pressed, dragged and let go; the two corner cells (inclusive). */
  onArea?: (from: Cell, to: Cell, mode: AreaTool) => void;
  /** The same with a brush: the cells painted, once the DM lets go. */
  onPaint?: (cells: CellRect[], mode: AreaTool) => void;
  /** The token under the mouse changed (null: none). */
  onTokenHover?: (tokenId: string | null) => void;
  /** A token was set down on the table after being lifted (for the tock). */
  onTokenLand?: (tokenId: string) => void;
  /**
   * Tracer (owner request 2026-12-19): new points of the line this viewer is tracing right
   * now (grid units), to send to the table. `traceId` is the same for one press and drag.
   */
  onTrace?: (traceId: string, points: Point[]) => void;
};

/** How long a traced line stays before it has faded away. */
export const TRACE_FADE_MS = 1000;

/** Press and drag on the map (fog): reveal cells or hide them again, by brush or by box. */
export type AreaTool = 'reveal' | 'hide';

export type MapRenderer = {
  /** Show a scene; resolves once its background is loaded (or failed). Refits the camera. */
  setScene(view: MapSceneView): Promise<void>;
  fit(): void;
  /** Zoom about the viewport centre. */
  zoomBy(factor: number): void;
  /** Pan by a screen-pixel delta. */
  panBy(dx: number, dy: number): void;
  getCamera(): Camera;
  /**
   * Lock the view: no panning or zooming by mouse, wheel, keys or buttons (owner request
   * 2026-11-19). Clicking and dragging your own tokens still works.
   */
  setViewLocked(locked: boolean): void;
  /** Grid cell at a viewport point (CSS pixels from the canvas top-left), or null. */
  cellAtViewportPoint(p: Point): Cell | null;
  /** Replace the drawn tokens (already authorized for this viewer). */
  setTokens(tokens: readonly RenderToken[], selectedId: string | null): void;
  /** Other people's drags in progress: token id → previewed centre (grid units). */
  setGhosts(ghosts: ReadonlyMap<string, Point>): void;
  /** Replace the drawn map objects (T2.35), drawn under the tokens. */
  setObjects(objects: readonly RenderObject[], selectedId: string | null): void;
  /** Draw the fog over map objects and under tokens (a player's own token stays visible). */
  setFog(fog: RenderFog | null): void;
  /** Ruler line between two points (grid units), or null (MVP-5). */
  setMeasure(line: { from: Point; to: Point } | null): void;
  /** Pings to show right now (grid units). */
  setPings(points: readonly Point[]): void;
  /** Hero and enemy start spots (DM view only). */
  setStartMarks(marks: readonly StartMark[]): void;
  /** An area-of-effect template to draw, or null. */
  setTemplate(t: AoeTemplate | null): void;
  /** Squares a token can still reach this turn: its centre ± cells (grid units). */
  setMoveRange(r: MoveRange | null): void;
  /** Range rings around a token for the attack or spell being aimed (cells). */
  setRangeRings(r: RangeRings | null): void;
  /** While set, a press and drag draws a box of cells (no panning, no token drags). */
  /** `brush`: cells across, painted freehand; 0 draws a box. */
  setAreaTool(mode: AreaTool | null, brush?: number): void;
  /** Tracer on: presses trace a glowing line that fades, instead of panning or dragging. */
  setTraceTool(on: boolean): void;
  /** Someone else's traced points (grid units) to show and fade. */
  addTrace(traceId: string, points: readonly Point[]): void;
  destroy(): void;
};

/** How long the dust ring of a landing lasts. */
const DUST_MS = 380;
const TOKEN_COLOR = 0xb5651d;
const MINE_COLOR = 0x3fa34d;
const SELECTED_COLOR = 0xffd54a;
const TRACE_COLOR = 0xffc107;
/** DM view: hidden from players / under fog. */
const HIDDEN_COLOR = 0xd14cff;
const FOG_COLOR = 0x9fb4cf;

const BOARD_COLOR = 0x1d2329;
const EMPTY_SCENE_COLOR = 0x2a3138;
const WHEEL_STEP = 1.0015; // zoom factor per wheel delta unit (smooth on trackpads)

export async function createMapRenderer(
  host: HTMLElement,
  callbacks: MapRendererCallbacks = {},
): Promise<MapRenderer> {
  const app = new Application();
  await app.init({
    resizeTo: host,
    preference: 'webgl',
    background: BOARD_COLOR,
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
  });
  const canvas = app.canvas;
  canvas.style.display = 'block';
  // Out of the flow so the host's CSS size alone decides the map size (no resize loop).
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.touchAction = 'none'; // the canvas owns its own gestures
  host.appendChild(canvas);
  // Pixi's resizeTo only follows WINDOW resizes. The host also changes size without one
  // (entering full screen before the page's layout catches up, the side panel drag bar),
  // so watch the host itself.
  const hostObserver =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => app.resize());
  hostObserver?.observe(host);

  // Visual stack (§4.2). Only the layers that exist so far are created.
  const world = new Container({ label: 'world' });
  const backgroundLayer = new Container({ label: 'background' });
  const gridLayer = new Graphics({ label: 'grid' });
  const objectLayer = new Container({ label: 'objects' });
  // Fog (owner request 2026-11-28): a blurred copy of the map, not a grey sheet. The shape
  // (everything but the revealed boxes) masks it.
  const fogLayer = new Container({ label: 'fog' });
  const fogBlur = new Sprite();
  const fogTint = new Graphics();
  const fogShape = new Graphics();
  fogLayer.addChild(fogBlur, fogTint, fogShape);
  fogLayer.mask = fogShape;
  const shadowLayer = new Graphics({ label: 'token-shadows' });
  const tokenLayer = new Container({ label: 'tokens' });
  const ghostLayer = new Graphics({ label: 'drag-ghosts' });
  const overlayLayer = new Graphics({ label: 'ruler-and-pings' });
  // The start-spot badges and words sit under the tokens, so a token on the spot hides them.
  const startLabelLayer = new Container({ label: 'start-labels' });
  // Traced lines (owner request 2026-12-19): over everything, fading as they go.
  const traceLayer = new Graphics({ label: 'traces' });
  world.addChild(
    backgroundLayer,
    gridLayer,
    objectLayer,
    fogLayer,
    shadowLayer,
    startLabelLayer,
    tokenLayer,
    ghostLayer,
    overlayLayer,
    traceLayer,
  );
  app.stage.addChild(world);

  let scene: MapSceneView | null = null;
  let camera: Camera = { centerX: 0, centerY: 0, zoom: 1 };
  let limits: ZoomLimits = { min: 1, max: 8 };
  let backgroundTexture: Texture | null = null;
  let fogTexture: Texture | null = null;
  let moveRange: MoveRange | null = null;
  let rangeRings: RangeRings | null = null;
  // Token pictures: url → texture once loaded ('loading' / 'failed' while not usable).
  const tokenTextures = new Map<string, Texture | 'loading' | 'failed'>();
  const tokenTexture = (url: string): Texture | null => {
    const hit = tokenTextures.get(url);
    if (hit instanceof Texture) return hit;
    if (hit) return null;
    tokenTextures.set(url, 'loading');
    loadImage(url)
      .then((img) => {
        if (destroyed) return;
        tokenTextures.set(url, Texture.from(img, true));
        drawTokens();
      })
      .catch(() => tokenTextures.set(url, 'failed'));
    return null;
  };
  // 3D token figures (owner request 2026-12-16): each canvas becomes one texture, sent to
  // the GPU again only when its version moves on (the 3D stage redraws it in place).
  const modelTextures = new Map<HTMLCanvasElement, { tex: Texture; version: number }>();
  const modelTexture = (v: TokenModelVisual): Texture => {
    let hit = modelTextures.get(v.canvas);
    if (!hit) {
      hit = { tex: Texture.from(v.canvas, true), version: v.version };
      modelTextures.set(v.canvas, hit);
    }
    return hit.tex;
  };
  const refreshModels = () => {
    for (const t of tokens) {
      const hit = t.model ? modelTextures.get(t.model.canvas) : undefined;
      if (hit && t.model && hit.version !== t.model.version) {
        hit.version = t.model.version;
        hit.tex.source.update();
      }
    }
  };
  app.ticker.add(refreshModels);
  let sceneToken = 0; // guards against an older scene's image arriving late
  let destroyed = false;
  let tokens: readonly RenderToken[] = [];
  let selectedId: string | null = null;
  let ghosts: ReadonlyMap<string, Point> = new Map();
  let objects: readonly RenderObject[] = [];
  let selectedObjectId: string | null = null;
  let fog: RenderFog | null = null;
  let measure: { from: Point; to: Point } | null = null;
  let template: AoeTemplate | null = null;
  let pings: readonly Point[] = [];
  let startMarks: readonly StartMark[] = [];
  /**
   * The token being dragged by THIS viewer: `raw` is where the hand holds it (grid units,
   * not snapped), `target` the square it would land on.
   */
  let dragging: { id: string; target: Point; raw: Point } | null = null;
  // Picking pieces up and setting them down (owner request 2026-12-16), see motion.ts.
  const motions = new Map<string, MotionState>();
  /** Each drawn token: its container and radius, so a frame can move it without a redraw. */
  const drawn = new Map<string, { c: Container; r: number }>();
  /** Dropped by this viewer: set down there while the server confirms the move. */
  const pendingDrops = new Map<string, { target: Point; until: number }>();
  /** Dust rings where pieces landed (map pixels; start time in ms). */
  let dust: { x: number; y: number; r: number; start: number }[] = [];
  /** False until this scene's first tokens arrive (those appear in place, no drop-in). */
  let seeded = false;
  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let viewLocked = false;
  let areaTool: AreaTool | null = null;
  let brush = 0;
  /** Cells under the brush stroke being drawn ("x,y"), or null when not painting. */
  let painted: Map<string, { x: number; y: number }> | null = null;
  let traceTool = false;
  /** The trace this viewer is drawing right now, if any. */
  let myTrace: string | null = null;
  /** Traced lines being shown: points in grid units with the time each arrived. */
  const traces = new Map<string, { x: number; y: number; t: number }[]>();
  /** The box being dragged right now (cells, inclusive corners). */
  let area: { from: Cell; to: Cell } | null = null;
  /** The token under the pointer: only it shows its name (owner request 2026-11-20). */
  let hoveredId: string | null = null;
  /** That token's name label: kept at a fixed screen size whatever the zoom. */
  let hoverLabel: Text | null = null;
  /** Hover names: about a 10 pt font on screen (owner request 2026-11-20). */
  const HOVER_LABEL_PX = 13;

  const view = (): Viewport => ({ width: app.screen.width, height: app.screen.height });

  function apply(next: Camera): void {
    if (!scene) return;
    limits = zoomLimits(scene, view());
    camera = clampCamera(next, scene, limits, view());
    const t = worldTransform(camera, view());
    world.position.set(t.x, t.y);
    world.scale.set(t.scale);
    hoverLabel?.scale.set(1 / camera.zoom);
    // Keep grid lines about one screen pixel wide at any zoom.
    drawGrid();
    showStartWords();
    callbacks.onCamera?.(camera, limits);
  }

  /** The start-spot words: hidden when a square is under about 26 screen pixels. */
  function showStartWords(): void {
    const big = (scene?.grid?.cellPixels ?? 0) * world.scale.x >= 26;
    for (const ch of startLabelLayer.children) if (ch.label === 'start-word') ch.visible = big;
  }

  function drawGrid(): void {
    gridLayer.clear();
    if (!scene?.grid) return;
    const lines = squareGridLines(scene, scene.grid);
    if (!lines) return;
    const width = 1 / camera.zoom;
    for (const x of lines.vertical) gridLayer.moveTo(x, 0).lineTo(x, scene.heightPixels);
    for (const y of lines.horizontal) gridLayer.moveTo(0, y).lineTo(scene.widthPixels, y);
    // Quiet lines (owner request 2026-11-24: the white grid was too bright): faint dark lines
    // over a map picture, faint light ones on an empty scene.
    gridLayer.stroke(
      backgroundTexture
        ? { width, color: 0x000000, alpha: 0.28 }
        : { width, color: 0xffffff, alpha: 0.16 },
    );
  }

  function clearBackground(): void {
    backgroundLayer.removeChildren().forEach((c) => c.destroy());
    backgroundTexture?.destroy(true);
    backgroundTexture = null;
    fogBlur.texture = Texture.EMPTY;
    fogTexture?.destroy(true);
    fogTexture = null;
  }

  /**
   * A very blurry copy of the map for the fog: drawn small and blurred once, then stretched
   * back over the map (cheap, and nothing sharp survives).
   */
  function blurredCopy(img: HTMLImageElement): Texture | null {
    const w = Math.max(8, Math.round(img.naturalWidth / 16));
    const h = Math.max(8, Math.round(img.naturalHeight / 16));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.filter = 'blur(2px)'; // ignored where unsupported: the shrink alone still blurs
    ctx.drawImage(img, 0, 0, w, h);
    return Texture.from(c, true);
  }

  function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous'; // private bucket answers with CORS for our origin
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('background failed to load'));
      img.src = url;
    });
  }

  function cellAtViewportPoint(p: Point): Cell | null {
    if (!scene?.grid) return null;
    const m = screenToMap(p, camera, view());
    if (m.x < 0 || m.y < 0 || m.x >= scene.widthPixels || m.y >= scene.heightPixels) return null;
    return cellAt(pixelToGrid(m, scene.grid));
  }

  /** Grid-unit point under a viewport point (may be off the map), or null without a grid. */
  function gridAt(p: Point): Point | null {
    if (!scene?.grid) return null;
    return pixelToGrid(screenToMap(p, camera, view()), scene.grid);
  }

  // ---- ruler and pings ------------------------------------------------------------------
  function drawOverlay(): void {
    overlayLayer.clear();
    for (const old of startLabelLayer.removeChildren()) old.destroy();
    const grid = scene?.grid;
    if (!grid) return;
    const cell = grid.cellPixels;
    // Start spots (owner request 2026-12-19): a round badge in the spot's square, a shield for
    // heroes and a skull for enemies (the toolbar's icons), with the word under it. They sit
    // under the tokens, and the words hide when zoomed far out.
    for (const m of startMarks) {
      const c = gridToPixel(m.at, grid);
      const heroes = m.side === 'heroes';
      const ring = heroes ? 0x66bb6a : 0xe57373;
      const ink = heroes ? 0xc8e6c9 : 0xffcdd2;
      const r = cell * 0.42;
      const g = new Graphics();
      g.circle(c.x, c.y, r)
        .fill({ color: heroes ? 0x1b5e20 : 0x7f1d1d, alpha: 0.92 })
        .stroke({ width: Math.max(1.5, cell * 0.05), color: ring });
      const u = r / 10; // icon units: about 12 across
      const line = {
        width: Math.max(1.2, u * 1.4),
        color: ink,
        cap: 'round',
        join: 'round',
      } as const;
      if (heroes) {
        g.moveTo(c.x, c.y - 6 * u)
          .lineTo(c.x + 5 * u, c.y - 4 * u)
          .lineTo(c.x + 5 * u, c.y + 0.5 * u)
          .bezierCurveTo(
            c.x + 5 * u,
            c.y + 3.5 * u,
            c.x + 2.5 * u,
            c.y + 5.5 * u,
            c.x,
            c.y + 6.5 * u,
          )
          .bezierCurveTo(
            c.x - 2.5 * u,
            c.y + 5.5 * u,
            c.x - 5 * u,
            c.y + 3.5 * u,
            c.x - 5 * u,
            c.y + 0.5 * u,
          )
          .lineTo(c.x - 5 * u, c.y - 4 * u)
          .closePath()
          .stroke(line);
      } else {
        g.circle(c.x, c.y - 1.2 * u, 4.6 * u).stroke(line);
        g.circle(c.x - 1.8 * u, c.y - 1.2 * u, 1.1 * u).fill({ color: ink });
        g.circle(c.x + 1.8 * u, c.y - 1.2 * u, 1.1 * u).fill({ color: ink });
        g.moveTo(c.x - 2.4 * u, c.y + 3.2 * u)
          .lineTo(c.x - 2.4 * u, c.y + 5.6 * u)
          .stroke(line);
        g.moveTo(c.x, c.y + 3.6 * u)
          .lineTo(c.x, c.y + 5.8 * u)
          .stroke(line);
        g.moveTo(c.x + 2.4 * u, c.y + 3.2 * u)
          .lineTo(c.x + 2.4 * u, c.y + 5.6 * u)
          .stroke(line);
      }
      startLabelLayer.addChild(g);
      const word = new Text({
        label: 'start-word',
        text: heroes ? 'Heroes' : 'Enemies',
        resolution: 2,
        style: {
          fontFamily: 'system-ui, sans-serif',
          fontSize: Math.max(10, cell * 0.3),
          fontWeight: '700',
          fill: ring,
          stroke: { color: 0x000000, width: Math.max(2, cell * 0.06) },
        },
      });
      word.anchor.set(0.5, 0);
      word.position.set(c.x, c.y + r + cell * 0.06);
      startLabelLayer.addChild(word);
    }
    showStartWords();
    if (painted && areaTool) {
      const reveal = areaTool === 'reveal';
      for (const c of painted.values()) {
        const a = gridToPixel(c, grid);
        overlayLayer.rect(a.x, a.y, cell, cell);
      }
      overlayLayer.fill({ color: reveal ? 0xffe9a8 : 0x0b0d10, alpha: reveal ? 0.35 : 0.55 });
    } else if (area && areaTool) {
      const x0 = Math.min(area.from.col, area.to.col);
      const y0 = Math.min(area.from.row, area.to.row);
      const x1 = Math.max(area.from.col, area.to.col) + 1;
      const y1 = Math.max(area.from.row, area.to.row) + 1;
      const a = gridToPixel({ x: x0, y: y0 }, grid);
      const b = gridToPixel({ x: x1, y: y1 }, grid);
      const reveal = areaTool === 'reveal';
      overlayLayer
        .rect(a.x, a.y, b.x - a.x, b.y - a.y)
        .fill({ color: reveal ? 0xffe9a8 : 0x0b0d10, alpha: reveal ? 0.22 : 0.55 })
        .stroke({ width: Math.max(2, cell * 0.06), color: reveal ? 0xffd54a : 0x9fb4cf });
    }
    if (measure) {
      const a = gridToPixel(measure.from, grid);
      const b = gridToPixel(measure.to, grid);
      overlayLayer
        .moveTo(a.x, a.y)
        .lineTo(b.x, b.y)
        .stroke({ width: Math.max(2, cell * 0.08), color: 0xffd54a, alpha: 0.95 });
      overlayLayer.circle(a.x, a.y, cell * 0.12).fill({ color: 0xffd54a });
      overlayLayer.circle(b.x, b.y, cell * 0.12).fill({ color: 0xffd54a });
    }
    if (moveRange) {
      // Every square the token can still reach: a soft green block with a crisp edge.
      const half = moveRange.size / 2 + moveRange.cells;
      const a = gridToPixel({ x: moveRange.center.x - half, y: moveRange.center.y - half }, grid);
      const b = gridToPixel({ x: moveRange.center.x + half, y: moveRange.center.y + half }, grid);
      const colour = moveRange.cells > 0 ? 0x66bb6a : 0xe57373;
      overlayLayer
        .roundRect(a.x, a.y, b.x - a.x, b.y - a.y, cell * 0.15)
        .fill({ color: colour, alpha: 0.13 })
        .stroke({ width: Math.max(2, cell * 0.05), color: colour, alpha: 0.85 });
    }
    if (rangeRings) {
      const c = gridToPixel(rangeRings.center, grid);
      if (rangeRings.longCells && rangeRings.longCells > rangeRings.cells) {
        // Long range (disadvantage): a faint outer ring.
        overlayLayer
          .circle(c.x, c.y, rangeRings.longCells * cell)
          .stroke({ width: Math.max(1.5, cell * 0.035), color: 0xffd54a, alpha: 0.45 });
      }
      overlayLayer
        .circle(c.x, c.y, rangeRings.cells * cell)
        .fill({ color: 0xffd54a, alpha: 0.07 })
        .stroke({ width: Math.max(2, cell * 0.06), color: 0xffd54a, alpha: 0.9 });
    }
    if (template) {
      const tint = template.blocked ? 0xe53935 : 0xff7043;
      const style = { color: tint, alpha: 0.28 };
      const edge = { width: Math.max(2, cell * 0.06), color: tint, alpha: 0.95 };
      const poly = templatePolygon(template);
      if (poly) {
        const pts = poly.map((p) => gridToPixel(p, grid));
        overlayLayer
          .poly(pts.flatMap((p) => [p.x, p.y]))
          .fill(style)
          .stroke(edge);
      } else {
        const c = gridToPixel(template.origin, grid);
        overlayLayer
          .circle(c.x, c.y, template.size * cell)
          .fill(style)
          .stroke(edge);
      }
      const o = gridToPixel(template.origin, grid);
      overlayLayer.circle(o.x, o.y, cell * 0.1).fill({ color: tint });
    }
    for (const p of pings) {
      const c = gridToPixel(p, grid);
      overlayLayer.circle(c.x, c.y, cell * 0.45).stroke({ width: cell * 0.08, color: 0x4fc3f7 });
      overlayLayer
        .circle(c.x, c.y, cell * 0.8)
        .stroke({ width: cell * 0.05, color: 0x4fc3f7, alpha: 0.5 });
    }
  }

  // ---- fog -----------------------------------------------------------------------------
  function drawFog(): void {
    fogShape.clear();
    fogTint.clear();
    const grid = scene?.grid;
    if (!scene || !grid || !fog?.enabled) {
      fogLayer.visible = false;
      return;
    }
    fogLayer.visible = true;
    const { widthPixels: w, heightPixels: h } = scene;
    // Drawn as the covered cells, not as holes cut in one sheet: a hole reaching past the map's
    // edge or over another hole came out wrong, so "Reveal all" revealed nothing (playtest
    // 2026-12-20).
    const from = cellAt(pixelToGrid({ x: 0, y: 0 }, grid));
    const to = cellAt(pixelToGrid({ x: w, y: h }, grid));
    const bounds = {
      x: from.col,
      y: from.row,
      w: to.col - from.col + 1,
      h: to.row - from.row + 1,
    };
    const seen = cellSet(bounds, fog.reveals);
    for (const r of cellsToRects(bounds, (x, y) => !seen.has(x, y))) {
      const a = gridToPixel({ x: r.x, y: r.y }, grid);
      const b = gridToPixel({ x: r.x + r.w, y: r.y + r.h }, grid);
      const x0 = Math.max(0, a.x);
      const y0 = Math.max(0, a.y);
      const x1 = Math.min(w, b.x);
      const y1 = Math.min(h, b.y);
      if (x1 > x0 && y1 > y0) fogShape.rect(x0, y0, x1 - x0, y1 - y0).fill(0xffffff);
    }
    if (fogTexture) {
      // Players: the map out of focus and a little darker. DM: the same, see-through.
      fogBlur.texture = fogTexture;
      fogBlur.width = w;
      fogBlur.height = h;
      fogBlur.visible = true;
      fogBlur.alpha = fog.opaque ? 1 : 0.7;
      fogTint.rect(0, 0, w, h).fill({ color: 0x0b0d10, alpha: fog.opaque ? 0.3 : 0.15 });
    } else {
      // No map picture: nothing to blur, so a plain cover as before.
      fogBlur.visible = false;
      fogTint.rect(0, 0, w, h).fill({ color: 0x0b0d10, alpha: fog.opaque ? 1 : 0.5 });
    }
  }

  // ---- tokens --------------------------------------------------------------------------
  function drawTokens(): void {
    tokenLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    drawn.clear();
    hoverLabel = null;
    const grid = scene?.grid;
    if (!grid) return;
    const cell = grid.cellPixels;
    for (const t of tokens) {
      const at = t.position; // where it stands; a lifted piece is moved by applyMotion
      const px = gridToPixel(at, grid);
      const r = (Math.min(t.size.width, t.size.height) * cell * 0.85) / 2;
      const g = new Graphics();
      g.circle(0, 0, r).fill({
        color: t.state ? 0x6b7280 : (t.color ?? (t.mine ? MINE_COLOR : TOKEN_COLOR)),
        // A 3D figure stands on a see-through base in the token's colour.
        alpha: t.model
          ? 0.38
          : t.imageUrl && tokenTextures.get(t.imageUrl) instanceof Texture
            ? 0
            : 0.92,
      });
      g.circle(0, 0, r).stroke({
        width:
          t.id === selectedId ? cell * 0.08 : t.color !== undefined ? cell * 0.07 : cell * 0.03,
        color: t.id === selectedId ? SELECTED_COLOR : t.state ? 0x4b5563 : (t.color ?? 0x111111),
      });
      // No facing tick (owner 2026-11-28: a move is a move; which way it faces does not matter).
      const c = new Container({ label: `token:${t.id}` });
      c.position.set(px.x, px.y);
      if (t.targetable) {
        const ring = new Graphics();
        ring
          .circle(0, 0, r + cell * 0.14)
          .stroke({ width: cell * 0.07, color: 0xffd54a, alpha: 0.95 });
        ring
          .circle(0, 0, r + cell * 0.26)
          .stroke({ width: cell * 0.03, color: 0xffd54a, alpha: 0.5 });
        c.addChild(ring);
      }
      if (t.grouped) {
        c.addChild(
          new Graphics()
            .circle(0, 0, r + cell * 0.1)
            .stroke({ width: cell * 0.06, color: 0x4fc3f7 }),
        );
      }
      const tex = t.imageUrl && !t.model ? tokenTexture(t.imageUrl) : null;
      if (tex) {
        // The picture fills the token circle; the ring stays on top.
        const pic = new Sprite(tex);
        pic.anchor.set(0.5);
        const scale = (r * 2) / Math.min(tex.width || 1, tex.height || 1);
        pic.scale.set(scale);
        const mask = new Graphics().circle(0, 0, r * 0.97).fill({ color: 0xffffff });
        pic.mask = mask;
        c.addChild(pic, mask);
      }
      // DM view: make tokens players cannot see unmistakable (dashed ring + tag).
      const concealed = t.hiddenFromPlayers ? 'HIDDEN' : t.inFog ? 'IN FOG' : null;
      if (concealed) {
        const ring = r + cell * 0.1;
        const color = t.hiddenFromPlayers ? HIDDEN_COLOR : FOG_COLOR;
        const dashes = 14;
        for (let i = 0; i < dashes; i++) {
          const start = (i / dashes) * Math.PI * 2;
          const end = start + (Math.PI * 2) / dashes / 1.8;
          g.moveTo(Math.cos(start) * ring, Math.sin(start) * ring).arc(0, 0, ring, start, end);
        }
        g.stroke({ width: Math.max(2, cell * 0.06), color, alpha: 0.95 });
      }
      if (t.active) {
        g.circle(0, 0, r + cell * 0.16).stroke({
          width: Math.max(3, cell * 0.08),
          color: 0xf0c674,
          alpha: 0.95,
        });
      }
      c.alpha = t.hiddenFromPlayers ? 0.7 : t.inFog ? 0.8 : 1;
      c.addChild(g);
      if (t.model) {
        // The figure's picture frames 1.3 × its footprint, seen from the south; lift it so
        // its feet stand on the base and it rises above the token like a miniature.
        const fig = new Sprite(modelTexture(t.model));
        fig.anchor.set(0.5, 0.6);
        fig.width = fig.height = t.size.width * cell * 1.3;
        c.addChild(fig);
      }
      if (concealed) {
        const tag = new Text({
          text: concealed,
          style: {
            fontFamily: 'system-ui, sans-serif',
            fontSize: Math.max(9, cell * 0.2),
            fontWeight: '700',
            fill: t.hiddenFromPlayers ? HIDDEN_COLOR : FOG_COLOR,
            stroke: { color: 0x000000, width: Math.max(2, cell * 0.05) },
          },
        });
        tag.anchor.set(0.5, 1);
        tag.position.set(0, -r - cell * 0.12);
        c.addChild(tag);
      }
      if (t.state) {
        // Down or dead: the whole token fades to grey, with a mark in the middle.
        for (const child of c.children) {
          if (child instanceof Sprite) {
            child.tint = 0x777777;
            child.alpha = 0.55;
          }
        }
        g.alpha = 0.7;
        const markTex = t.stateIcon ? tokenTexture(t.stateIcon) : null;
        if (markTex) {
          const mark = new Sprite(markTex);
          mark.anchor.set(0.5);
          mark.width = mark.height = Math.max(14, r * 1.1);
          c.addChild(mark);
        }
      }
      if (t.badges?.length) {
        // Condition icons in small dark discs along the token's top right.
        const size = Math.max(10, cell * 0.26);
        t.badges.forEach((url, i) => {
          const tex = tokenTexture(url);
          const x = r * 0.45 + size / 2 + i * size * 1.1;
          const y = -r * 0.45 - size / 2;
          c.addChild(
            new Graphics()
              .circle(x, y, size * 0.62)
              .fill({ color: 0x111111, alpha: 0.85 })
              .stroke({ width: Math.max(1, cell * 0.015), color: 0xffffff, alpha: 0.6 }),
          );
          if (!tex) return;
          const icon = new Sprite(tex);
          icon.anchor.set(0.5);
          icon.position.set(x, y);
          icon.width = icon.height = size * 0.82;
          c.addChild(icon);
        });
      }
      if (t.label && t.id === hoveredId) {
        // Only on hover, so names never clutter the table; a fixed size on screen.
        const label = new Text({
          text: t.label.length > 24 ? `${t.label.slice(0, 23)}…` : t.label,
          resolution: 2,
          style: {
            fontFamily: 'system-ui, sans-serif',
            fontSize: HOVER_LABEL_PX,
            fontWeight: '600',
            fill: 0xffffff,
            stroke: { color: 0x000000, width: 3 },
          },
        });
        label.alpha = 0.95;
        label.scale.set(1 / camera.zoom);
        hoverLabel = label;
        label.anchor.set(0.5, 0);
        label.position.set(0, r + cell * 0.04);
        c.addChild(label);
      }
      tokenLayer.addChild(c);
      drawn.set(t.id, { c, r });
    }
    applyMotion();
  }

  function drawObjects(): void {
    objectLayer.removeChildren().forEach((c) => c.destroy({ children: true }));
    const grid = scene?.grid;
    if (!grid) return;
    const cell = grid.cellPixels;
    for (const o of objects) {
      const c = new Container({ label: `object:${o.id}` });
      const at = gridToPixel({ x: o.x, y: o.y }, grid);
      c.position.set(at.x, at.y);
      c.rotation = (o.rotation * Math.PI) / 180;
      c.alpha = o.hiddenFromPlayers ? 0.55 : 1;
      const color = colorNumber(o.color);
      const selected = o.id === selectedObjectId;
      const w = o.width * cell;
      const h = o.height * cell;
      const g = new Graphics();
      if (o.kind === 'shape') {
        g.rect(-w / 2, -h / 2, w, h).fill({ color, alpha: 0.3 });
        g.rect(-w / 2, -h / 2, w, h).stroke({
          width: selected ? cell * 0.08 : cell * 0.04,
          color: selected ? SELECTED_COLOR : color,
        });
      } else if (o.kind === 'pin') {
        const r = Math.min(w, h) * 0.22;
        g.circle(0, 0, r).fill({ color });
        g.circle(0, 0, r).stroke({
          width: selected ? cell * 0.07 : cell * 0.03,
          color: selected ? SELECTED_COLOR : 0x111111,
        });
      } else if (selected) {
        g.rect(-w / 2, -h / 2, w, h).stroke({ width: cell * 0.05, color: SELECTED_COLOR });
      }
      c.addChild(g);
      if (o.text) {
        const t = new Text({
          text: o.text.length > 80 ? `${o.text.slice(0, 79)}…` : o.text,
          style: {
            fontFamily: 'system-ui, sans-serif',
            fontSize: Math.max(10, cell * (o.kind === 'text' ? 0.32 : 0.24)),
            fill: o.kind === 'text' ? color : 0xffffff,
            stroke: { color: 0x000000, width: Math.max(2, cell * 0.05) },
            wordWrap: true,
            wordWrapWidth: Math.max(w, cell * 2),
            align: 'center',
          },
        });
        t.anchor.set(0.5, o.kind === 'pin' ? -0.6 : 0.5);
        c.addChild(t);
      }
      objectLayer.addChild(c);
    }
  }

  // ---- picking pieces up and setting them down ----------------------------------------
  const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
  /** Where each token is heading this frame (map pixels), and whether a hand holds it. */
  function goalFor(t: RenderToken, now: number): MotionGoal | null {
    const grid = scene?.grid;
    if (!grid) return null;
    if (dragging?.id === t.id) return { ...gridToPixel(dragging.raw, grid), held: true };
    const drop = pendingDrops.get(t.id);
    if (drop) {
      if (now < drop.until && !same(drop.target, t.position))
        return { ...gridToPixel(drop.target, grid), held: false };
      pendingDrops.delete(t.id); // confirmed (or refused: it goes back where it stands)
    }
    const ghost = ghosts.get(t.id);
    if (ghost) return { ...gridToPixel(ghost, grid), held: true };
    return { ...gridToPixel(t.position, grid), held: false };
  }
  /** Put every drawn token where its motion says, with its shadow, plus the dust rings. */
  function applyMotion(): void {
    const grid = scene?.grid;
    shadowLayer.clear();
    if (!grid) return;
    const cell = grid.cellPixels;
    for (const [id, d] of drawn) {
      const m = motions.get(id);
      if (!m) continue;
      const look = motionLook(m, cell);
      d.c.position.set(look.x, look.y);
      d.c.scale.set(look.scaleX, look.scaleY);
      d.c.rotation = look.rotation;
      if (look.shadow) {
        shadowLayer
          .ellipse(
            look.shadow.x,
            look.shadow.y + d.r * 0.1,
            d.r * look.shadow.grow,
            d.r * 0.8 * look.shadow.grow,
          )
          .fill({ color: 0x000000, alpha: look.shadow.alpha });
      }
    }
    const now = performance.now();
    dust = dust.filter((p) => now - p.start < DUST_MS);
    for (const p of dust) {
      const k = (now - p.start) / DUST_MS;
      shadowLayer.circle(p.x, p.y, p.r * (1 + 0.7 * k)).stroke({
        width: Math.max(1.5, cell * 0.05) * (1 - k),
        color: 0xd9c7a3,
        alpha: 0.6 * (1 - k),
      });
    }
  }
  let wasActive = false;
  const stepMotions = () => {
    const grid = scene?.grid;
    if (!grid || destroyed) return;
    const now = performance.now();
    const dt = Math.min(0.1, app.ticker.deltaMS / 1000);
    let active = dust.length > 0;
    for (const t of tokens) {
      const goal = goalFor(t, now);
      if (!goal) continue;
      const was = motions.get(t.id) ?? restingAt(goal.x, goal.y);
      if (
        was.phase === 'rest' &&
        was.settle <= 0 &&
        !goal.held &&
        was.x === goal.x &&
        was.y === goal.y
      ) {
        motions.set(t.id, was);
        continue;
      }
      const { state, landed } = stepMotion(was, goal, dt, {
        cell: grid.cellPixels,
        reduced: reducedMotion,
      });
      motions.set(t.id, state);
      if (landed) {
        const d = drawn.get(t.id);
        dust.push({ x: state.x, y: state.y, r: d?.r ?? grid.cellPixels * 0.4, start: now });
        callbacks.onTokenLand?.(t.id);
      }
      if (isMoving(state)) active = true;
    }
    // Draw while anything moves, and once more after, so it rests exactly in place.
    if (active || wasActive) applyMotion();
    wasActive = active;
  };
  app.ticker.add(stepMotions);

  /** While this viewer carries a token: the square it would land on, faintly. */
  function drawGhosts(): void {
    ghostLayer.clear();
    const grid = scene?.grid;
    if (!grid || !dragging) return;
    const t = tokens.find((x) => x.id === dragging?.id);
    if (!t) return;
    const px = gridToPixel(dragging.target, grid);
    const r = (Math.min(t.size.width, t.size.height) * grid.cellPixels * 0.85) / 2;
    ghostLayer
      .circle(px.x, px.y, r)
      .fill({ color: SELECTED_COLOR, alpha: 0.08 })
      .stroke({ width: grid.cellPixels * 0.04, color: SELECTED_COLOR, alpha: 0.6 });
  }

  // ---- input: drag a token you control; otherwise pan; click selects; wheel zooms ------
  type Press = {
    id: number;
    start: Point;
    last: Point;
    moved: boolean;
    token: RenderToken | null;
    grab: Point | null;
  };
  let press: Press | null = null;
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const endDrag = (drop: boolean) => {
    const d = dragging;
    dragging = null;
    if (!d) return;
    callbacks.onTokenDrag?.(d.id, null);
    const t = tokens.find((x) => x.id === d.id);
    if (drop && t && !same(t.position, d.target)) {
      pendingDrops.set(d.id, { target: d.target, until: performance.now() + 3000 });
    }
    if (drop) callbacks.onTokenDrop?.(d.id, d.target);
    drawGhosts();
  };
  /** Add points to a trace (now), so they fade from this moment. */
  const pushTrace = (id: string, points: readonly Point[]) => {
    const now = performance.now();
    const line = traces.get(id) ?? [];
    for (const p of points) line.push({ x: p.x, y: p.y, t: now });
    traces.set(id, line);
  };
  /** Each frame: fade traced lines, a soft glow under a bright core, then drop old points. */
  const drawTraces = () => {
    if (!traces.size) return;
    traceLayer.clear();
    const grid = scene?.grid;
    if (!grid) return;
    const cell = grid.cellPixels;
    const now = performance.now();
    for (const [id, line] of traces) {
      while (line.length && now - (line[0] as { t: number }).t > TRACE_FADE_MS) line.shift();
      if (!line.length) {
        traces.delete(id);
        continue;
      }
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1] as { x: number; y: number; t: number };
        const b = line[i] as { x: number; y: number; t: number };
        const life = Math.max(0, 1 - (now - b.t) / TRACE_FADE_MS);
        const pa = gridToPixel(a, grid);
        const pb = gridToPixel(b, grid);
        traceLayer
          .moveTo(pa.x, pa.y)
          .lineTo(pb.x, pb.y)
          .stroke({ width: cell * 0.32, color: TRACE_COLOR, alpha: 0.25 * life, cap: 'round' });
        traceLayer
          .moveTo(pa.x, pa.y)
          .lineTo(pb.x, pb.y)
          .stroke({ width: cell * 0.1, color: 0xfff6d5, alpha: 0.95 * life, cap: 'round' });
      }
      const head = line[line.length - 1] as { x: number; y: number; t: number };
      const life = Math.max(0, 1 - (now - head.t) / TRACE_FADE_MS);
      const ph = gridToPixel(head, grid);
      traceLayer.circle(ph.x, ph.y, cell * 0.12).fill({ color: 0xfff6d5, alpha: life });
    }
    if (!traces.size) traceLayer.clear();
  };
  app.ticker.add(drawTraces);
  /** The cell under a viewport point, pulled onto the map when the pointer is off its edge. */
  const clampedCell = (p: Point): Cell | null => {
    const g = gridAt(p);
    if (!g || !scene?.grid) return null;
    const cols = Math.max(1, Math.ceil(scene.widthPixels / scene.grid.cellPixels));
    const rows = Math.max(1, Math.ceil(scene.heightPixels / scene.grid.cellPixels));
    return {
      col: Math.min(cols - 1, Math.max(0, Math.floor(g.x))),
      row: Math.min(rows - 1, Math.max(0, Math.floor(g.y))),
    };
  };
  /** Add the cells the brush passes over (only those on the map). */
  const paint = (from: Cell, to: Cell) => {
    if (!painted || !scene?.grid) return;
    const cols = Math.max(1, Math.ceil(scene.widthPixels / scene.grid.cellPixels));
    const rows = Math.max(1, Math.ceil(scene.heightPixels / scene.grid.cellPixels));
    for (const c of brushCells(from, to, brush)) {
      if (c.x >= 0 && c.y >= 0 && c.x < cols && c.y < rows) painted.set(`${c.x},${c.y}`, c);
    }
  };
  const strokeRects = (cells: ReadonlyMap<string, { x: number; y: number }>): CellRect[] => {
    const xs = [...cells.values()].map((c) => c.x);
    const ys = [...cells.values()].map((c) => c.y);
    if (!xs.length) return [];
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return cellsToRects(
      { x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1 },
      (cx, cy) => cells.has(`${cx},${cy}`),
    );
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || press) return;
    const p = local(e);
    const g = gridAt(p);
    // Tracer: every press traces, even over a token.
    if (traceTool && g && scene?.grid) {
      press = { id: e.pointerId, start: p, last: p, moved: false, token: null, grab: null };
      canvas.setPointerCapture(e.pointerId);
      myTrace = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const at = { x: g.x, y: g.y };
      pushTrace(myTrace, [at]);
      callbacks.onTrace?.(myTrace, [at]);
      return;
    }
    const hit = g ? tokenAt(tokens, g) : null;
    // A press on a token always picks it up (owner request): brushes only start on open map.
    if (areaTool && !hit) {
      const c = cellAtViewportPoint(p);
      if (!c) return;
      area = { from: c, to: c };
      if (brush > 0) {
        painted = new Map();
        paint(c, c);
      }
      press = { id: e.pointerId, start: p, last: p, moved: false, token: null, grab: null };
      canvas.setPointerCapture(e.pointerId);
      drawOverlay();
      return;
    }
    // A finger never moves before it taps, and the map may have shifted under a still mouse:
    // say which square was pressed, so aiming at a target works from the press alone.
    callbacks.onPointerCell?.(cellAtViewportPoint(p));
    press = { id: e.pointerId, start: p, last: p, moved: false, token: hit, grab: g };
    canvas.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    if (press && press.id === e.pointerId && traceTool && myTrace) {
      const g = gridAt(p);
      const line = traces.get(myTrace);
      const last = line?.[line.length - 1];
      // A point every tenth of a square.
      if (g && (!last || Math.hypot(g.x - last.x, g.y - last.y) >= 0.1)) {
        const at = { x: g.x, y: g.y };
        pushTrace(myTrace, [at]);
        callbacks.onTrace?.(myTrace, [at]);
      }
      press.last = p;
      callbacks.onPointerCell?.(cellAtViewportPoint(p));
      return;
    }
    if (press && press.id === e.pointerId && area) {
      const c = clampedCell(p);
      if (c && (c.col !== area.to.col || c.row !== area.to.row)) {
        if (painted) paint(area.to, c);
        area = { from: area.from, to: c };
        drawOverlay();
      }
      press.last = p;
    } else if (press && press.id === e.pointerId) {
      if (!press.moved && Math.hypot(p.x - press.start.x, p.y - press.start.y) > CLICK_SLOP_PX) {
        press.moved = true;
      }
      if (press.moved) {
        const t = press.token;
        const g = gridAt(p);
        if (t?.draggable && press.grab && g) {
          const snapped = dragTarget(press.grab, t.position, g, t.size);
          // The acting creature can only be dragged as far as its movement left this turn.
          const target = moveRange?.tokenId === t.id ? clampToRange(snapped, moveRange) : snapped;
          // In the hand: exactly under the pointer, keeping where it was grabbed.
          const raw = {
            x: g.x + (t.position.x - press.grab.x),
            y: g.y + (t.position.y - press.grab.y),
          };
          const changed =
            !dragging || dragging.target.x !== target.x || dragging.target.y !== target.y;
          dragging = { id: t.id, target, raw };
          if (changed) {
            drawGhosts();
            callbacks.onTokenDrag?.(t.id, target);
          }
        } else if (!t?.draggable && !viewLocked) {
          apply(panBy(camera, p.x - press.last.x, p.y - press.last.y));
        }
      }
      press.last = p;
    }
    callbacks.onPointerCell?.(cellAtViewportPoint(p));
    const g = gridAt(p);
    setHovered(g ? (tokenAt(tokens, g)?.id ?? null) : null);
  };
  const setHovered = (id: string | null) => {
    if (id === hoveredId) return;
    hoveredId = id;
    drawTokens();
    callbacks.onTokenHover?.(id);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (press?.id !== e.pointerId) return;
    const was = press;
    press = null;
    if (myTrace) {
      myTrace = null;
      return;
    }
    if (traceTool) return;
    if (area) {
      const done = area;
      const stroke = painted;
      area = null;
      painted = null;
      drawOverlay();
      if (e.type !== 'pointerup' || !areaTool) return;
      if (stroke) callbacks.onPaint?.(strokeRects(stroke), areaTool);
      else callbacks.onArea?.(done.from, done.to, areaTool);
      return;
    }
    if (!was.moved) {
      callbacks.onTokenSelect?.(was.token?.id ?? null, e.shiftKey || e.ctrlKey || e.metaKey);
      return;
    }
    endDrag(e.type === 'pointerup');
  };
  const onPointerLeave = () => {
    callbacks.onPointerCell?.(null);
    setHovered(null);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault(); // zoom the map, not the page — only while over the canvas
    if (viewLocked) return;
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    apply(zoomAt(camera, Math.pow(WHEEL_STEP, -delta), local(e), view(), limits));
  };
  const onContextLost = (e: Event) => {
    e.preventDefault();
    callbacks.onProblem?.('context-lost');
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('webglcontextlost', onContextLost);

  // Window/host resizes keep the same map point centred (positions are never rescaled).
  const onResize = () => apply(camera);
  app.renderer.on('resize', onResize);

  return {
    async setScene(next) {
      const token = ++sceneToken;
      scene = next;
      clearBackground();
      const plain = new Graphics()
        .rect(0, 0, next.widthPixels, next.heightPixels)
        .fill(EMPTY_SCENE_COLOR);
      backgroundLayer.addChild(plain);
      apply(fitCamera(next, view()));
      dragging = null;
      motions.clear();
      pendingDrops.clear();
      dust = [];
      seeded = false;
      drawObjects();
      drawFog();
      drawTokens();
      drawOverlay();
      drawGhosts();
      if (!next.backgroundUrl) return;
      try {
        const img = await loadImage(next.backgroundUrl);
        if (destroyed || token !== sceneToken) return;
        backgroundTexture = Texture.from(img, true);
        const sprite = new Sprite(backgroundTexture);
        // World space is the scene's pixel rectangle (§4.3).
        sprite.width = next.widthPixels;
        sprite.height = next.heightPixels;
        backgroundLayer.addChild(sprite);
        fogTexture = blurredCopy(img);
        drawGrid();
        drawFog();
      } catch {
        if (!destroyed && token === sceneToken) callbacks.onProblem?.('background');
      }
    },
    fit() {
      if (scene) apply(fitCamera(scene, view()));
    },
    zoomBy(factor) {
      if (viewLocked) return;
      const v = view();
      apply(zoomAt(camera, factor, { x: v.width / 2, y: v.height / 2 }, v, limits));
    },
    panBy(dx, dy) {
      if (viewLocked) return;
      apply(panBy(camera, dx, dy));
    },
    getCamera: () => camera,
    setViewLocked(locked) {
      viewLocked = locked;
    },
    cellAtViewportPoint,
    setTokens(next, selected) {
      tokens = next;
      selectedId = selected;
      // Free the figures of tokens that no longer have one.
      const live = new Set(next.flatMap((t) => (t.model ? [t.model.canvas] : [])));
      for (const [canvasEl, hit] of modelTextures) {
        if (!live.has(canvasEl)) {
          hit.tex.destroy(true);
          modelTextures.delete(canvasEl);
        }
      }
      // A drag whose token vanished (deleted, hidden, scene changed) is abandoned.
      if (dragging && !next.some((t) => t.id === dragging?.id)) {
        const id = dragging.id;
        dragging = null;
        callbacks.onTokenDrag?.(id, null);
      }
      const ids = new Set(next.map((t) => t.id));
      for (const id of [...motions.keys()]) if (!ids.has(id)) motions.delete(id);
      const grid = scene?.grid;
      if (grid) {
        for (const t of next) {
          if (motions.has(t.id)) continue;
          const p = gridToPixel(t.position, grid);
          // A token placed while we watch is set down; the scene's first ones just stand there.
          motions.set(t.id, seeded && !reducedMotion ? droppingAt(p.x, p.y) : restingAt(p.x, p.y));
        }
        if (next.length) seeded = true;
      }
      drawTokens();
      drawGhosts();
    },
    setObjects(next, selected) {
      objects = next;
      selectedObjectId = selected;
      drawObjects();
    },
    setMeasure(next) {
      measure = next;
      drawOverlay();
    },
    setMoveRange(next) {
      moveRange = next;
      drawOverlay();
    },
    setRangeRings(next) {
      rangeRings = next;
      drawOverlay();
    },
    setTemplate(next) {
      template = next;
      drawOverlay();
    },
    setPings(next) {
      pings = next;
      drawOverlay();
    },
    setStartMarks(next) {
      startMarks = next;
      drawOverlay();
    },
    setFog(next) {
      fog = next;
      drawFog();
    },
    setTraceTool(on) {
      traceTool = on;
      canvas.style.cursor = on ? 'crosshair' : '';
      if (!on) myTrace = null;
    },
    addTrace(traceId, points) {
      pushTrace(`them:${traceId}`, points);
    },
    setAreaTool(next, size = 0) {
      areaTool = next;
      brush = size;
      if (!next && area) {
        area = null;
        painted = null;
        drawOverlay();
      }
    },
    setGhosts(next) {
      ghosts = next;
      drawGhosts();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      sceneToken++;
      hostObserver?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      app.renderer.off('resize', onResize);
      app.ticker.remove(refreshModels);
      app.ticker.remove(stepMotions);
      app.ticker.remove(drawTraces);
      clearBackground();
      // Frees GPU resources and removes the canvas from the page.
      app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
    },
  };
}
