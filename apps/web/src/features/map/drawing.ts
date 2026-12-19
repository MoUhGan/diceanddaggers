'use client';

import { sceneGridBounds, type Point } from '@vtt/game-engine';
import type { DrawingProperties, Scene } from '@vtt/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnyObject, CommandResult } from '../live/use-campaign-live';

/**
 * Drawing on the map (owner request 2026-12-19): the DM draws freehand lines everyone at the
 * table sees, rubs them out, and can undo. Each line is a `drawing` map object, so it is
 * saved with the scene and reaches players through the normal object events.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;
type Drawing = Extract<AnyObject, { kind: 'drawing' }>;
type Body = {
  transform: { x: number; y: number; width: number; height: number };
  properties: DrawingProperties;
};

export const PEN_COLORS = [
  { color: '#ffd54a', name: 'Gold' },
  { color: '#ef5350', name: 'Red' },
  { color: '#ffffff', name: 'White' },
  { color: '#42a5f5', name: 'Blue' },
  { color: '#66bb6a', name: 'Green' },
] as const;
export const PEN_WIDTHS = [
  { width: 0.08, name: 'Thin' },
  { width: 0.2, name: 'Thick' },
] as const;

/** The smallest rectangle the server accepts round the points, kept on the map. */
export function drawingTransform(points: readonly Point[], scene: Scene): Body['transform'] {
  const b = sceneGridBounds(
    { widthPixels: scene.dimensions.widthPixels, heightPixels: scene.dimensions.heightPixels },
    scene.grid,
  );
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const span = (lo: number, hi: number, min: number, max: number) => {
    const size = Math.min(max - min, Math.max(0.25, hi - lo + 0.02));
    const mid = Math.min(max - size / 2, Math.max(min + size / 2, (lo + hi) / 2));
    return { mid, size };
  };
  const x = span(Math.min(...xs), Math.max(...xs), b.minX, b.maxX);
  const y = span(Math.min(...ys), Math.max(...ys), b.minY, b.maxY);
  return { x: x.mid, y: y.mid, width: x.size, height: y.size };
}

/** Distance from p to the segment a–b (grid units). */
function toSegment(p: Point, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / len)) : 0;
  return Math.hypot(p.x - (a[0] + t * dx), p.y - (a[1] + t * dy));
}

/** Does the eraser at p touch this line? */
export function eraserHits(p: Point, d: Pick<DrawingProperties, 'points' | 'width'>): boolean {
  const reach = Math.max(0.3, d.width / 2 + 0.2);
  for (let i = 1; i < d.points.length; i++) {
    if (
      toSegment(p, d.points[i - 1] as [number, number], d.points[i] as [number, number]) <= reach
    ) {
      return true;
    }
  }
  return false;
}

const sameLine = (a: DrawingProperties, b: DrawingProperties) =>
  a.color === b.color && JSON.stringify(a.points) === JSON.stringify(b.points);

type Step = { kind: 'drew'; body: Body } | { kind: 'erased'; bodies: Body[] };

export function useMapDrawing(
  scene: Scene | null,
  objects: readonly AnyObject[],
  command: Command,
  onProblem: (message: string | null) => void,
) {
  const [color, setColor] = useState<string>(PEN_COLORS[0].color);
  const [width, setWidth] = useState<number>(PEN_WIDTHS[0].width);
  const [steps, setSteps] = useState<Step[]>([]);
  const erasing = useRef(new Set<string>());
  const drawings = objects.filter((o): o is Drawing => o.kind === 'drawing');
  // Undo belongs to one map: a new scene starts clean.
  const sceneId = scene?.id ?? null;
  useEffect(() => setSteps([]), [sceneId]);
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;

  const create = useCallback(
    async (body: Body): Promise<boolean> => {
      if (!scene) return false;
      const r = await command('object.create', {
        sceneId: scene.id,
        layer: 'objects',
        visibility: 'party',
        transform: body.transform,
        object: { kind: 'drawing', properties: body.properties },
      });
      onProblem(r.ok ? null : r.message);
      return r.ok;
    },
    [scene, command, onProblem],
  );

  const remove = useCallback(
    async (d: Drawing): Promise<boolean> => {
      if (erasing.current.has(d.id)) return false;
      erasing.current.add(d.id);
      const r = await command(
        'object.delete',
        { objectId: d.id },
        'version' in d ? d.version : undefined,
      );
      erasing.current.delete(d.id);
      if (!r.ok) onProblem(r.message);
      return r.ok;
    },
    [command, onProblem],
  );

  const onStroke = useCallback(
    (points: Point[]) => {
      if (!scene || points.length < 2) return;
      const body: Body = {
        transform: drawingTransform(points, scene),
        properties: { color, width, points: points.map((p) => [p.x, p.y] as [number, number]) },
      };
      void create(body).then((ok) => {
        if (ok) setSteps((s) => [...s.slice(-49), { kind: 'drew', body }]);
      });
    },
    [scene, color, width, create],
  );

  const onErase = useCallback(
    (at: Point) => {
      for (const d of drawingsRef.current) {
        if (!eraserHits(at, d.properties)) continue;
        const body: Body = { transform: { ...d.transform }, properties: { ...d.properties } };
        void remove(d).then((ok) => {
          if (ok) setSteps((s) => [...s.slice(-49), { kind: 'erased', bodies: [body] }]);
        });
      }
    },
    [remove],
  );

  const clearAll = useCallback(async () => {
    const all = drawingsRef.current;
    const bodies: Body[] = [];
    for (const d of all) {
      if (await remove(d))
        bodies.push({ transform: { ...d.transform }, properties: { ...d.properties } });
    }
    if (bodies.length) setSteps((s) => [...s.slice(-49), { kind: 'erased', bodies }]);
  }, [remove]);

  /** Take back the last line drawn, or bring back what was last rubbed out. */
  const undo = useCallback(async () => {
    const last = steps[steps.length - 1];
    if (!last) return;
    setSteps((s) => s.slice(0, -1));
    if (last.kind === 'drew') {
      const d = drawingsRef.current.find((x) => sameLine(x.properties, last.body.properties));
      if (d) await remove(d);
    } else {
      for (const b of last.bodies) await create(b);
    }
  }, [steps, remove, create]);

  return {
    color,
    setColor,
    width,
    setWidth,
    onStroke,
    onErase,
    undo,
    canUndo: steps.length > 0,
    clearAll,
    count: drawings.length,
  };
}
