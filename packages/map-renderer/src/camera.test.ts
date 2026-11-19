import { cellAt, mapToScreen, pixelToGrid, screenToMap } from '@vtt/game-engine';
import { describe, expect, it } from 'vitest';
import {
  clampCamera,
  fitCamera,
  fitZoom,
  FIT_PADDING,
  MAX_ZOOM,
  panBy,
  worldTransform,
  zoomAt,
  zoomLimits,
} from './camera';
import { MAX_GRID_LINES, squareGridLines } from './grid-lines';

const scene = { widthPixels: 1000, heightPixels: 500 };
const view = { width: 800, height: 600 };

describe('fit and limits — T2.30', () => {
  it('fit shows the whole scene, centred, with padding', () => {
    const cam = fitCamera(scene, view);
    expect(cam).toEqual({ centerX: 500, centerY: 250, zoom: (800 - 2 * FIT_PADDING) / 1000 });
    const tl = mapToScreen({ x: 0, y: 0 }, cam, view);
    const br = mapToScreen({ x: 1000, y: 500 }, cam, view);
    expect(tl.x).toBeCloseTo(FIT_PADDING);
    expect(br.x).toBeCloseTo(800 - FIT_PADDING);
    expect(tl.y).toBeGreaterThanOrEqual(FIT_PADDING);
    expect(br.y).toBeLessThanOrEqual(600 - FIT_PADDING);
  });

  it('a tall scene fits by height; a tiny view never yields zero or negative zoom', () => {
    expect(fitZoom({ widthPixels: 100, heightPixels: 1000 }, view)).toBeCloseTo((600 - 32) / 1000);
    expect(fitZoom(scene, { width: 10, height: 10 })).toBeGreaterThan(0);
  });

  it('limits stop zooming out at fit (the whole map) and in at MAX_ZOOM', () => {
    const l = zoomLimits(scene, view);
    expect(l.min).toBeCloseTo(fitZoom(scene, view));
    expect(l.max).toBe(MAX_ZOOM);
    const tiny = { widthPixels: 10, heightPixels: 10 };
    expect(zoomLimits(tiny, view).min).toBeCloseTo(fitZoom(tiny, view));
  });

  it('with a viewport, clamping keeps the view inside the map, or centres a smaller map', () => {
    const big = { widthPixels: 4000, heightPixels: 4000 };
    const l = { min: 0.1, max: 8 };
    // zoom 1 on an 800×600 view: half-view is 400×300 map pixels.
    expect(clampCamera({ centerX: 0, centerY: 9999, zoom: 1 }, big, l, view)).toEqual({
      centerX: 400,
      centerY: 3700,
      zoom: 1,
    });
    const small = { widthPixels: 100, heightPixels: 100 };
    expect(clampCamera({ centerX: 0, centerY: 0, zoom: 1 }, small, l, view)).toEqual({
      centerX: 50,
      centerY: 50,
      zoom: 1,
    });
  });

  it('clamping keeps the centre over the map and the zoom within limits', () => {
    const l = { min: 0.5, max: 4 };
    expect(clampCamera({ centerX: -50, centerY: 9999, zoom: 100 }, scene, l)).toEqual({
      centerX: 0,
      centerY: 500,
      zoom: 4,
    });
    expect(clampCamera({ centerX: 10, centerY: 10, zoom: 0.01 }, scene, l).zoom).toBe(0.5);
  });
});

describe('pan and zoom — T2.30', () => {
  const limits = { min: 0.1, max: 8 };

  it('dragging moves the map with the pointer at any zoom', () => {
    for (const zoom of [0.5, 1, 2.5]) {
      const cam = { centerX: 300, centerY: 200, zoom };
      const grabbed = screenToMap({ x: 100, y: 120 }, cam, view);
      const moved = panBy(cam, 37, -12);
      const after = mapToScreen(grabbed, moved, view);
      expect(after.x).toBeCloseTo(137);
      expect(after.y).toBeCloseTo(108);
    }
  });

  it('wheel zoom keeps the map point under the pointer fixed', () => {
    const cam = { centerX: 400, centerY: 260, zoom: 1 };
    for (const anchor of [
      { x: 0, y: 0 },
      { x: 650, y: 420 },
      { x: 400, y: 300 },
    ]) {
      for (const factor of [1.25, 0.6, 3]) {
        const before = screenToMap(anchor, cam, view);
        const after = screenToMap(anchor, zoomAt(cam, factor, anchor, view, limits), view);
        expect(after.x).toBeCloseTo(before.x, 9);
        expect(after.y).toBeCloseTo(before.y, 9);
      }
    }
  });

  it('zoom is limited, and the anchor still stays put at the limit', () => {
    const cam = { centerX: 400, centerY: 260, zoom: 7 };
    const anchor = { x: 100, y: 100 };
    const z = zoomAt(cam, 10, anchor, view, limits);
    expect(z.zoom).toBe(8);
    const before = screenToMap(anchor, cam, view);
    const after = screenToMap(anchor, z, view);
    expect(after.x).toBeCloseTo(before.x, 9);
  });

  it('the Pixi world transform matches mapToScreen exactly', () => {
    const cam = { centerX: 123.5, centerY: 456.25, zoom: 1.7 };
    const t = worldTransform(cam, view);
    for (const p of [
      { x: 0, y: 0 },
      { x: 1000, y: 500 },
      { x: 333, y: 77 },
    ]) {
      const s = mapToScreen(p, cam, view);
      expect(t.x + p.x * t.scale).toBeCloseTo(s.x, 9);
      expect(t.y + p.y * t.scale).toBeCloseTo(s.y, 9);
    }
  });

  it('the same screen point picks the same cell after resizing around a fixed centre', () => {
    const grid = { cellPixels: 50, originX: 0, originY: 0 };
    const cam = { centerX: 500, centerY: 250, zoom: 2 };
    // Centre of any viewport size shows the camera centre → cell (10, 5).
    for (const v of [view, { width: 1920, height: 1080 }, { width: 390, height: 700 }]) {
      const m = screenToMap({ x: v.width / 2, y: v.height / 2 }, cam, v);
      expect(cellAt(pixelToGrid(m, grid))).toEqual({ col: 10, row: 5 });
    }
  });
});

describe('square grid lines — T2.30', () => {
  it('lines cover the scene, starting at the grid offset', () => {
    const lines = squareGridLines(
      { widthPixels: 200, heightPixels: 120 },
      { cellPixels: 50, originX: 20, originY: -10 },
    );
    expect(lines).toEqual({ vertical: [20, 70, 120, 170], horizontal: [40, 90] });
  });

  it('includes both scene edges when the grid aligns with them', () => {
    const lines = squareGridLines(
      { widthPixels: 100, heightPixels: 100 },
      { cellPixels: 50, originX: 0, originY: 0 },
    );
    expect(lines).toEqual({ vertical: [0, 50, 100], horizontal: [0, 50, 100] });
  });

  it('refuses an absurdly dense grid instead of drawing thousands of lines', () => {
    const dense = { cellPixels: 1, originX: 0, originY: 0 };
    expect(squareGridLines({ widthPixels: MAX_GRID_LINES, heightPixels: 10 }, dense)).toBeNull();
    expect(() => squareGridLines(scene, { cellPixels: 0, originX: 0, originY: 0 })).toThrow(
      RangeError,
    );
  });
});
