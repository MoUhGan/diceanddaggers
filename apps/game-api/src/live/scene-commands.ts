import type { SceneActivateCommand } from '@vtt/shared';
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
    }
    await tx.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
      cmd.campaignId,
      target,
    ]);
    const data = { sceneId: target, previousSceneId: state.activeSceneId };
    return { event: { sceneId: target, payload: data }, data };
  },
};
