import { createHash } from 'node:crypto';
import type { LiveErrorCode, SceneActivateCommand } from '@vtt/shared';
import type pg from 'pg';
import { canonicalJson } from '../campaigns/campaign-routes.js';
import { loadCampaignAccess } from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';

/**
 * `scene.activate` — the first durable live command (REALTIME_PROTOCOL.md §6.1–§6.5,
 * MAP_ENGINE.md §7.2) — T2.32. One transaction:
 *
 *   access (FOR SHARE on the campaign) → capability → lock campaign_state FOR UPDATE
 *   → receipt dedupe → expectedVersion → target scene → update pointer + state_version++
 *   → ONE game_events row → ONE applied command_receipts row → COMMIT
 *
 * Locking `campaign_state` first serializes every durable command of a campaign, so two
 * copies of the same commandId can never both apply. A retry with the same id gets the
 * stored result (`wasDuplicate`); the same id with a different body is refused.
 * Rejections are not stored: a retry is simply evaluated again. Refusals for lack of
 * permission are recorded in `audit_log` (ADR-036). Fan-out happens AFTER commit, in the
 * caller.
 */

export type CommandResult =
  | {
      kind: 'applied';
      committedVersion: number;
      wasDuplicate: boolean;
      sceneId: string | null;
    }
  | { kind: 'rejected'; code: LiveErrorCode; message: string };

export interface SceneCommands {
  activate(profileId: string, cmd: SceneActivateCommand): Promise<CommandResult>;
}

const TYPE = 'scene.activate';
const reject = (code: LiveErrorCode, message: string): CommandResult => ({
  kind: 'rejected',
  code,
  message,
});

export function createSceneCommands(pool: pg.Pool): SceneCommands {
  return {
    async activate(profileId, cmd) {
      const requestHash = createHash('sha256')
        .update(canonicalJson({ type: TYPE, payload: cmd.payload }))
        .digest('hex');
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const access = await loadCampaignAccess(c, cmd.campaignId, profileId, 'share');
        if (!access) {
          await c.query('ROLLBACK');
          return reject('NOT_FOUND', 'Not found.');
        }
        if (!can(access, 'scenes.manage')) {
          await c.query(
            `INSERT INTO audit_log (actor_profile_id, campaign_id, action, target_type, target_id, outcome, request_id, metadata)
             VALUES ($1, $2, 'scene.activate', 'scene', $3, 'denied', $4, '{}')`,
            [profileId, cmd.campaignId, cmd.payload.sceneId, cmd.commandId],
          );
          await c.query('COMMIT');
          return reject('FORBIDDEN', 'Only the DM can change the scene in play.');
        }
        if (access.status === 'archived') {
          await c.query('ROLLBACK');
          return reject('READ_ONLY', 'Unarchive the campaign before changing scenes.');
        }

        const st = (
          await c.query<{ state_version: string; active_scene_id: string | null }>(
            `SELECT state_version::text, active_scene_id FROM campaign_state
              WHERE campaign_id = $1 FOR UPDATE`,
            [cmd.campaignId],
          )
        ).rows[0];
        if (!st) {
          await c.query('ROLLBACK');
          return reject('NOT_FOUND', 'Not found.');
        }

        const prior = (
          await c.query<{
            command_type: string;
            result_status: string;
            result_payload: { requestHash?: string; sceneId?: string | null };
            committed_state_version: string | null;
          }>(
            `SELECT command_type, result_status, result_payload, committed_state_version::text
               FROM command_receipts
              WHERE campaign_id = $1 AND submitted_by_profile_id = $2 AND command_id = $3`,
            [cmd.campaignId, profileId, cmd.commandId],
          )
        ).rows[0];
        if (prior) {
          await c.query('ROLLBACK');
          if (prior.command_type !== TYPE || prior.result_payload.requestHash !== requestHash) {
            return reject(
              'INVALID_PAYLOAD',
              'This command id was already used for something else.',
            );
          }
          return {
            kind: 'applied',
            committedVersion: Number(prior.committed_state_version),
            wasDuplicate: true,
            sceneId: prior.result_payload.sceneId ?? null,
          };
        }

        if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== st.state_version) {
          await c.query('ROLLBACK');
          return reject('STALE_VERSION', 'The game changed meanwhile. Try again.');
        }

        const target = cmd.payload.sceneId;
        if (target) {
          const s = await c.query(
            `SELECT 1 FROM scenes WHERE id = $1 AND campaign_id = $2 AND NOT is_archived FOR SHARE`,
            [target, cmd.campaignId],
          );
          if (s.rowCount === 0) {
            await c.query('ROLLBACK');
            return reject('NOT_FOUND', 'That scene was not found.');
          }
        }

        const version = Number(
          (
            await c.query<{ v: string }>(
              `UPDATE campaign_state
                  SET active_scene_id = $2, state_version = state_version + 1, updated_at = now()
                WHERE campaign_id = $1 RETURNING state_version::text AS v`,
              [cmd.campaignId, target],
            )
          ).rows[0]?.v,
        );
        await c.query(
          `INSERT INTO game_events (campaign_id, state_version, scene_id, actor_profile_id, event_type, audience, payload)
           VALUES ($1, $2, $3, $4, 'scene.activated', 'party', $5)`,
          [
            cmd.campaignId,
            version,
            target,
            profileId,
            JSON.stringify({
              schemaVersion: 1,
              sceneId: target,
              previousSceneId: st.active_scene_id,
            }),
          ],
        );
        await c.query(
          `INSERT INTO command_receipts (campaign_id, submitted_by_profile_id, command_id, command_type, result_status, result_payload, committed_state_version)
           VALUES ($1, $2, $3, $4, 'applied', $5, $6)`,
          [
            cmd.campaignId,
            profileId,
            cmd.commandId,
            TYPE,
            JSON.stringify({ requestHash, sceneId: target }),
            version,
          ],
        );
        await c.query('COMMIT');
        return { kind: 'applied', committedVersion: version, wasDuplicate: false, sceneId: target };
      } catch (err) {
        await c.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        c.release();
      }
    },
  };
}
