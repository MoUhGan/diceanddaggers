'use client';

import {
  Scene,
  freeSpotNear,
  startSpot,
  type PlacedToken,
  type SceneStarts,
  type StartSide,
} from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * Hero and enemy start spots on the scene in play (owner request 2026-12-16). The DM sets
 * them with the Hero start / Enemy start map tools; they are saved on the scene and shown
 * to the DM as a shield and a skull badge (each gone once its side is on the map). Players never get them.
 */
export function useSceneStarts(base: string, scene: Scene | null, canManage: boolean) {
  const [starts, setStarts] = useState<SceneStarts | null>(scene?.starts ?? null);
  const sceneId = scene?.id ?? null;
  const fromSnapshot = scene?.starts ?? null;
  useEffect(() => {
    setStarts(fromSnapshot);
    // A new scene (or a fresh snapshot of it) replaces what this browser saved.
  }, [sceneId, fromSnapshot]);

  const save = useCallback(
    async (side: StartSide, at: { x: number; y: number } | null): Promise<string | null> => {
      if (!sceneId || !canManage) return null;
      try {
        // The scene's version changes with other edits (fog, grid), so read it just before.
        const cur = await callGameApi(`${base}/scenes/${sceneId}`);
        const version = Scene.parse((cur.json as { data: unknown }).data).version;
        const r = await callGameApi(`${base}/scenes/${sceneId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', 'if-match': `"${version}"` },
          body: JSON.stringify({ starts: { [side]: at } }),
        });
        setStarts(Scene.parse((r.json as { data: unknown }).data).starts ?? null);
        return null;
      } catch (err) {
        return describeFailure(err);
      }
    },
    [base, sceneId, canManage],
  );
  return { starts, save };
}

/** Grid size of a scene in whole cells. */
export function sceneCells(scene: Scene): { cols: number; rows: number } {
  const cell = scene.grid.cellPixels;
  return {
    cols: Math.max(1, Math.floor((scene.dimensions.widthPixels - scene.grid.originX) / cell)),
    rows: Math.max(1, Math.floor((scene.dimensions.heightPixels - scene.grid.originY) / cell)),
  };
}

/** Where a new `cells`-square token for `side` goes: free squares by that side's start. */
export function startFor(
  scene: Scene,
  starts: SceneStarts | null,
  side: StartSide,
  cells: number,
  taken: readonly PlacedToken[],
): { x: number; y: number } {
  const { cols, rows } = sceneCells(scene);
  const spot = startSpot(starts ?? { heroes: null, enemies: null }, side, cols, rows);
  return freeSpotNear(spot, cells, taken, cols, rows) ?? spot;
}
