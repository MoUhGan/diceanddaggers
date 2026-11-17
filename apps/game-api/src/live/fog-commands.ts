import { randomUUID } from 'node:crypto';
import { FOG_REVEALS_MAX, type FogRect, type FogUpdateCommand, type SceneFog } from '@vtt/shared';
import { can } from '../security/capabilities.js';
import { lockRows, type CommandSpec } from './command-pipeline.js';

/**
 * `fog.update` (MVP-4): DM / co-DM with scene.manage turns fog on or off, reveals a
 * rectangle, covers one again, or resets. Which tokens players then see is decided by the
 * token loaders (FOGGED_SQL) and `clearOfFog` — never by the client.
 */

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
