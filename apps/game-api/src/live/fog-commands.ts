import { randomUUID } from 'node:crypto';
import { cellSet, cellsToRects } from '@vtt/game-engine';
import { FOG_REVEALS_MAX, type FogRect, type FogUpdateCommand, type SceneFog } from '@vtt/shared';
import { can } from '../security/capabilities.js';
import { lockRows, type CommandSpec } from './command-pipeline.js';

/**
 * `fog.update` (MVP-4): DM / co-DM with scene.manage turns fog on or off, reveals a
 * rectangle, covers one again, or resets. Which tokens players then see is decided by the
 * token loaders (FOGGED_SQL) and `clearOfFog` — never by the client.
 */

type Box = { x: number; y: number; w: number; h: number };

/**
 * What is left of a revealed rectangle once a hole is cut out of it: itself when they do
 * not overlap, else up to four pieces (a band above, one below, and the two sides).
 */
export function subtractRect(r: FogRect, hole: Box): FogRect[] {
  const x1 = Math.max(r.x, hole.x);
  const y1 = Math.max(r.y, hole.y);
  const x2 = Math.min(r.x + r.w, hole.x + hole.w);
  const y2 = Math.min(r.y + r.h, hole.y + hole.h);
  if (x1 >= x2 || y1 >= y2) return [r];
  const pieces: Box[] = [
    { x: r.x, y: r.y, w: r.w, h: y1 - r.y },
    { x: r.x, y: y2, w: r.w, h: r.y + r.h - y2 },
    { x: r.x, y: y1, w: x1 - r.x, h: y2 - y1 },
    { x: x2, y: y1, w: r.x + r.w - x2, h: y2 - y1 },
  ];
  return pieces
    .filter((b) => b.w > 0 && b.h > 0)
    .map((b) => ({ id: randomUUID().slice(0, 8), ...b }));
}

export type FogChanged = { sceneId: string; fog: SceneFog };

export const fogUpdate: CommandSpec<FogUpdateCommand, FogChanged> = {
  type: 'fog.update',
  eventType: 'fog.updated',
  allowed: (a) => can(a, 'scenes.manage'),
  denied: {
    message: 'Only the DM can change the fog.',
    targetType: 'scene',
    targetId: (cmd) => cmd.payload.sceneId,
  },
  async execute({ tx, cmd }) {
    const { sceneId, change } = cmd.payload;
    const found = await lockRows<{
      id: string;
      fog_enabled: boolean;
      fog_reveals: FogRect[];
      width_px: number;
      height_px: number;
      grid_cell_px: string;
    }>(
      tx,
      'scenes',
      cmd.campaignId,
      [sceneId],
      'id, fog_enabled, fog_reveals, width_px, height_px, grid_cell_px::text',
    );
    const s = found.get(sceneId.toLowerCase());
    if (!s) return { reject: 'NOT_FOUND', message: 'That scene was not found.' };

    let enabled = s.fog_enabled;
    let reveals = s.fog_reveals;
    switch (change.op) {
      case 'enable':
        enabled = change.enabled;
        break;
      case 'reveal':
        if (reveals.length >= FOG_REVEALS_MAX) {
          return {
            reject: 'VALIDATION_FAILED',
            message: 'Too many revealed areas; reset the fog.',
          };
        }
        reveals = [
          ...reveals,
          { id: randomUUID().slice(0, 8), x: change.x, y: change.y, w: change.w, h: change.h },
        ];
        break;
      case 'cover':
        reveals = reveals.filter((r) => r.id !== change.revealId);
        break;
      case 'hide': {
        const next = reveals.flatMap((r) => subtractRect(r, change));
        if (next.length > FOG_REVEALS_MAX) {
          return {
            reject: 'VALIDATION_FAILED',
            message: 'Too many revealed areas; reset the fog.',
          };
        }
        reveals = next;
        break;
      }
      case 'paint': {
        // Redrawn from cells, so overlapping strokes do not pile up as separate areas.
        const cell = Number(s.grid_cell_px) || 50;
        const bounds = {
          x: -1,
          y: -1,
          w: Math.ceil(s.width_px / cell) + 2,
          h: Math.ceil(s.height_px / cell) + 2,
        };
        const seen = cellSet(bounds, reveals);
        seen.set(change.rects, change.mode === 'reveal');
        const next = cellsToRects(bounds, seen.has);
        if (next.length > FOG_REVEALS_MAX) {
          return {
            reject: 'VALIDATION_FAILED',
            message: 'The fog has too many small holes. Use a bigger brush, or Cover all.',
          };
        }
        reveals = next.map((r) => ({ id: randomUUID().slice(0, 8), ...r }));
        break;
      }
      case 'reset': {
        const cell = Number(s.grid_cell_px) || 50;
        reveals = change.revealAll
          ? [
              {
                id: 'all',
                x: -1,
                y: -1,
                w: Math.ceil(s.width_px / cell) + 2,
                h: Math.ceil(s.height_px / cell) + 2,
              },
            ]
          : [];
        break;
      }
    }
    await tx.query(
      `UPDATE scenes SET fog_enabled = $2, fog_reveals = $3, version = version + 1, updated_at = now()
        WHERE id = $1`,
      [s.id, enabled, JSON.stringify(reveals)],
    );
    const data = { sceneId: s.id, fog: { enabled, reveals } };
    // Stored event carries no geometry players may not see — just what changed.
    return { event: { sceneId: s.id, audience: 'dm', payload: { op: change.op } }, data };
  },
};

/** Cells of fog left around an enemy on every side (owner request 2026-12-02). */
export const ENEMY_FOG_MARGIN = 2;

/**
 * The fog box around a token (centre and footprint in cells): its squares plus a margin, in
 * whole cells, so its centre is well inside and the area around it reads as unexplored.
 */
export function enemyFogBox(
  t: { x: number; y: number; w: number; h: number },
  margin = ENEMY_FOG_MARGIN,
): Box {
  const x = Math.floor(t.x - t.w / 2) - margin;
  const y = Math.floor(t.y - t.h / 2) - margin;
  return {
    x,
    y,
    w: Math.ceil(t.x + t.w / 2) + margin - x,
    h: Math.ceil(t.y + t.h / 2) + margin - y,
  };
}

/**
 * Fog with these boxes covered (owner request 2026-12-02: fog where the enemies are). Fog that
 * was off starts as "all revealed", so only the boxes are hidden. Boxes that would push the
 * revealed areas past the limit are skipped rather than failing the whole change.
 */
export function fogOverBoxes(
  fog: { enabled: boolean; reveals: FogRect[] },
  scene: { width_px: number; height_px: number; grid_cell_px: string | number },
  boxes: Box[],
): SceneFog {
  const cell = Number(scene.grid_cell_px) || 50;
  let reveals: FogRect[] = fog.enabled
    ? fog.reveals
    : [
        {
          id: 'all',
          x: -1,
          y: -1,
          w: Math.ceil(scene.width_px / cell) + 2,
          h: Math.ceil(scene.height_px / cell) + 2,
        },
      ];
  for (const b of boxes) {
    const next = reveals.flatMap((r) => subtractRect(r, b));
    if (next.length > FOG_REVEALS_MAX) break;
    reveals = next;
  }
  return { enabled: true, reveals };
}
