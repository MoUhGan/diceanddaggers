/**
 * PixiJS 8 map renderer — T2.30 (MAP_ENGINE §4). Browser-only: import it dynamically from
 * a client component, never from a server component.
 *
 * It draws ONLY what it is given (an already-authorized scene view) and owns nothing
 * durable: the camera is local and transient, and pointer input produces previews and
 * cell readouts, never game commands. Tokens, objects and fog arrive in later tasks as
 * additional layers under `world`.
 */
import {
  cellAt,
  pixelToGrid,
  screenToMap,
  type Camera,
  type Cell,
  type GridSpec,
  type Point,
  type Viewport,
} from '@vtt/game-engine';
import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js';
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

/** What the renderer is allowed to show for one scene. */
export type MapSceneView = {
  widthPixels: number;
  heightPixels: number;
  /** Square grid to overlay, or null (e.g. hex grids, which arrive in a later phase). */
  grid: GridSpec | null;
  /** Short-lived authorized URL for the background, or null for a plain board. */
  backgroundUrl: string | null;
};

export type MapRendererCallbacks = {
  /** Fired after every camera change (pan, zoom, fit, resize). */
  onCamera?: (camera: Camera, limits: ZoomLimits) => void;
  /** The grid cell under the pointer, or null when the pointer is off the map. */
  onPointerCell?: (cell: Cell | null) => void;
  /** Background failed to load, or the GPU context was lost. */
  onProblem?: (problem: 'background' | 'context-lost') => void;
};

export type MapRenderer = {
  /** Show a scene; resolves once its background is loaded (or failed). Refits the camera. */
  setScene(view: MapSceneView): Promise<void>;
  fit(): void;
  /** Zoom about the viewport centre. */
  zoomBy(factor: number): void;
  /** Pan by a screen-pixel delta. */
  panBy(dx: number, dy: number): void;
  getCamera(): Camera;
  /** Grid cell at a viewport point (CSS pixels from the canvas top-left), or null. */
  cellAtViewportPoint(p: Point): Cell | null;
  destroy(): void;
};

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
  canvas.style.touchAction = 'none'; // the canvas owns its own gestures
  host.appendChild(canvas);

  // Visual stack (§4.2). Only the layers that exist so far are created.
  const world = new Container({ label: 'world' });
  const backgroundLayer = new Container({ label: 'background' });
  const gridLayer = new Graphics({ label: 'grid' });
  world.addChild(backgroundLayer, gridLayer);
  app.stage.addChild(world);

  let scene: MapSceneView | null = null;
  let camera: Camera = { centerX: 0, centerY: 0, zoom: 1 };
  let limits: ZoomLimits = { min: 1, max: 8 };
  let backgroundTexture: Texture | null = null;
  let sceneToken = 0; // guards against an older scene's image arriving late
  let destroyed = false;

  const view = (): Viewport => ({ width: app.screen.width, height: app.screen.height });

  function apply(next: Camera): void {
    if (!scene) return;
    limits = zoomLimits(scene, view());
    camera = clampCamera(next, scene, limits);
    const t = worldTransform(camera, view());
    world.position.set(t.x, t.y);
    world.scale.set(t.scale);
    // Keep grid lines about one screen pixel wide at any zoom.
    drawGrid();
    callbacks.onCamera?.(camera, limits);
  }

  function drawGrid(): void {
    gridLayer.clear();
    if (!scene?.grid) return;
    const lines = squareGridLines(scene, scene.grid);
    if (!lines) return;
    const width = 1 / camera.zoom;
    for (const x of lines.vertical) gridLayer.moveTo(x, 0).lineTo(x, scene.heightPixels);
    for (const y of lines.horizontal) gridLayer.moveTo(0, y).lineTo(scene.widthPixels, y);
    gridLayer.stroke({ width, color: 0xffffff, alpha: 0.45 });
  }

  function clearBackground(): void {
    backgroundLayer.removeChildren().forEach((c) => c.destroy());
    backgroundTexture?.destroy(true);
    backgroundTexture = null;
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

  // ---- input: pan by dragging, zoom by wheel, cell readout on hover --------------------
  let drag: { id: number; x: number; y: number } | null = null;
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag) return;
    drag = { id: e.pointerId, ...local(e) };
    canvas.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = local(e);
    if (drag && drag.id === e.pointerId) {
      apply(panBy(camera, p.x - drag.x, p.y - drag.y));
      drag = { id: drag.id, ...p };
    }
    callbacks.onPointerCell?.(cellAtViewportPoint(p));
  };
  const onPointerUp = (e: PointerEvent) => {
    if (drag?.id === e.pointerId) drag = null;
  };
  const onPointerLeave = () => callbacks.onPointerCell?.(null);
  const onWheel = (e: WheelEvent) => {
    e.preventDefault(); // zoom the map, not the page — only while over the canvas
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
      } catch {
        if (!destroyed && token === sceneToken) callbacks.onProblem?.('background');
      }
    },
    fit() {
      if (scene) apply(fitCamera(scene, view()));
    },
    zoomBy(factor) {
      const v = view();
      apply(zoomAt(camera, factor, { x: v.width / 2, y: v.height / 2 }, v, limits));
    },
    panBy(dx, dy) {
      apply(panBy(camera, dx, dy));
    },
    getCamera: () => camera,
    cellAtViewportPoint,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      sceneToken++;
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      app.renderer.off('resize', onResize);
      clearBackground();
      // Frees GPU resources and removes the canvas from the page.
      app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
    },
  };
}
