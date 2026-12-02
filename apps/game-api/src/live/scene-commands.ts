import type { FogRect, SceneActivateCommand } from '@vtt/shared';
import type pg from 'pg';
import { enemyFogBox, fogOverBoxes } from './fog-commands.js';
import { can } from '../security/capabilities.js';
import { lockRows, versionMatches, type CommandSpec } from './command-pipeline.js';

/**
 * `scene.activate` on the durable pipeline (MAP_ENGINE.md §7.2; REALTIME_PROTOCOL.md §6.1)
 * — T2.32, moved onto the shared pipeline in T2.33.
 *
 * Its precondition is the campaign's commit order (`expectedVersion` = state_version,
 * §6.1). The target must be an unarchived scene of the same campaign; `null` clears the
 * table. Owner DM, or co-DM with `scene.manage`.
 */

export type SceneActivated = { sceneId: string | null; previousSceneId: string | null };

export const sceneActivate: CommandSpec<SceneActivateCommand, SceneActivated> = {
  type: 'scene.activate',
  eventType: 'scene.activated',
  allowed: (a) => can(a, 'scenes.manage'),
  denied: {
    message: 'Only the DM can change the scene in play.',
    targetType: 'scene',
    targetId: (cmd) => cmd.payload.sceneId,
  },
  async execute({ tx, cmd, state }) {
    if (!versionMatches(state.stateVersion, cmd.expectedVersion)) {
      return { reject: 'STALE_VERSION', message: 'The game changed meanwhile. Try again.' };
    }
    const target = cmd.payload.sceneId;
    if (target) {
      const scenes = await lockRows<{ id: string; is_archived: boolean }>(
        tx,
        'scenes',
        cmd.campaignId,
        [target],
        'id, is_archived',
      );
      const s = scenes.get(target.toLowerCase());
      if (!s || s.is_archived) return { reject: 'NOT_FOUND', message: 'That scene was not found.' };
      await fogEnemies(tx, cmd.campaignId, s.id);
    }
    await tx.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
      cmd.campaignId,
      target,
    ]);
    const data = { sceneId: target, previousSceneId: state.activeSceneId };
    return { event: { sceneId: target, payload: data }, data };
  },
};

/**
 * A scene put in play with its fog off gets fog over its enemies (owner request 2026-12-02):
 * the map is revealed except a box around every token that is not a player character, so the
 * party finds them by exploring. A scene whose fog the DM already uses is left as it is.
 */
async function fogEnemies(tx: pg.PoolClient, campaignId: string, sceneId: string): Promise<void> {
  const s = (
    await tx.query<{
      fog_enabled: boolean;
      fog_reveals: FogRect[];
      width_px: number;
      height_px: number;
      grid_cell_px: string;
      grid_type: string;
    }>(
      `SELECT fog_enabled, fog_reveals, width_px, height_px, grid_cell_px::text, grid_type
         FROM scenes WHERE id = $1 AND campaign_id = $2`,
      [sceneId, campaignId],
    )
  ).rows[0];
  if (!s || s.fog_enabled || s.grid_type !== 'square') return;
  const enemies = (
    await tx.query<{ x: string; y: string; w: string; h: string }>(
      `SELECT t.position_x::text AS x, t.position_y::text AS y,
              t.width_cells::text AS w, t.height_cells::text AS h
         FROM tokens t LEFT JOIN actors a ON a.id = t.actor_id AND a.campaign_id = t.campaign_id
        WHERE t.campaign_id = $1 AND t.scene_id = $2 AND (a.id IS NULL OR a.kind <> 'pc')`,
      [campaignId, sceneId],
    )
  ).rows;
  if (enemies.length === 0) return;
  const fog = fogOverBoxes(
    { enabled: false, reveals: [] },
    s,
    enemies.map((e) =>
      enemyFogBox({ x: Number(e.x), y: Number(e.y), w: Number(e.w), h: Number(e.h) }),
    ),
  );
  await tx.query(
    `UPDATE scenes SET fog_enabled = true, fog_reveals = $2, version = version + 1, updated_at = now()
      WHERE id = $1`,
    [sceneId, JSON.stringify(fog.reveals)],
  );
}
