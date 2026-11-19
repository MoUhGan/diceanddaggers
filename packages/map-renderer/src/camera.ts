/**
 * Client-local camera math for the map view (MAP_ENGINE §5.2) — T2.30. Pure functions, no
 * PixiJS: the renderer applies the result as the world container's transform.
 *
 * The camera is LOCAL and TRANSIENT: panning or zooming never changes shared game state.
 * Its convention is the one in `@vtt/game-engine` (`screenToMap` / `mapToScreen`): the
 * viewport centre shows map pixel (centerX, centerY), and one map pixel spans `zoom`
 * CSS pixels.
 */
import type { Camera, Point, SceneBounds, Viewport } from '@vtt/game-engine';

export type ZoomLimits = { min: number; max: number };

/** Hard ceiling: 8 screen pixels per map pixel is plenty for any battle map. */
export const MAX_ZOOM = 8;
/** Space left around the map when fitting it to the viewport. */
export const FIT_PADDING = 16;

/** Zoom at which the whole scene fits inside the viewport (with padding). */
export function fitZoom(scene: SceneBounds, view: Viewport, padding = FIT_PADDING): number {
  const w = Math.max(view.width - 2 * padding, 1);
  const h = Math.max(view.height - 2 * padding, 1);
  return Math.min(w / scene.widthPixels, h / scene.heightPixels);
}

/**
 * You can zoom out only until the whole map is in view ("fit"; owner request 2026-11-19:
 * never further out than the map itself) and in to MAX_ZOOM.
 */
export function zoomLimits(scene: SceneBounds, view: Viewport): ZoomLimits {
  const min = fitZoom(scene, view);
  return { min, max: Math.max(MAX_ZOOM, min) };
}

/** The camera that shows the whole scene, centred. */
export function fitCamera(scene: SceneBounds, view: Viewport): Camera {
  return {
    centerX: scene.widthPixels / 2,
    centerY: scene.heightPixels / 2,
    zoom: fitZoom(scene, view),
  };
}

/**
 * Keep the map in sight. Without a viewport the centre just stays over the map. With one,
 * the view's edges stay inside the map on any axis where the map is bigger than the view,
 * and the map is centred on any axis where it is smaller, so you can never pan out into
 * empty space past the map's edge.
 */
export function clampCamera(
  cam: Camera,
  scene: SceneBounds,
  limits: ZoomLimits,
  view?: Viewport,
): Camera {
  const zoom = Math.min(Math.max(cam.zoom, limits.min), limits.max);
  const axis = (c: number, size: number, viewSize: number | undefined): number => {
    if (viewSize === undefined) return Math.min(Math.max(c, 0), size);
    const half = viewSize / 2 / zoom;
    if (half * 2 >= size) return size / 2;
    return Math.min(Math.max(c, half), size - half);
  };
  return {
    centerX: axis(cam.centerX, scene.widthPixels, view?.width),
    centerY: axis(cam.centerY, scene.heightPixels, view?.height),
    zoom,
  };
}

/** Drag the map by a screen-pixel delta (content follows the pointer). */
export function panBy(cam: Camera, dx: number, dy: number): Camera {
  return { ...cam, centerX: cam.centerX - dx / cam.zoom, centerY: cam.centerY - dy / cam.zoom };
}

/**
 * Zoom by `factor`, keeping the map point under `anchor` (screen pixels) fixed — so a
 * wheel zoom zooms "into" the pointer. The zoom is limited; the anchor stays put even
 * when the limit is hit.
 */
export function zoomAt(
  cam: Camera,
  factor: number,
  anchor: Point,
  view: Viewport,
  limits: ZoomLimits,
): Camera {
  const zoom = Math.min(Math.max(cam.zoom * factor, limits.min), limits.max);
  const dx = anchor.x - view.width / 2;
  const dy = anchor.y - view.height / 2;
  // Map point under the anchor before zooming…
  const mx = cam.centerX + dx / cam.zoom;
  const my = cam.centerY + dy / cam.zoom;
  // …is still under it afterwards.
  return { centerX: mx - dx / zoom, centerY: my - dy / zoom, zoom };
}

/** The world container's transform: screen = position + map × scale. */
export function worldTransform(
  cam: Camera,
  view: Viewport,
): { x: number; y: number; scale: number } {
  return {
    x: view.width / 2 - cam.centerX * cam.zoom,
    y: view.height / 2 - cam.centerY * cam.zoom,
    scale: cam.zoom,
  };
}
