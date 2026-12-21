import type { Snapshot } from '@vtt/shared';
import type pg from 'pg';
import { loadCampaignAccess } from '../security/campaign-access.js';
import type { CampaignAccess } from '../security/capabilities.js';
import { SCENE_COLUMNS, SCENE_FROM, type LayerRow, type SceneRow } from '../scenes/scene-store.js';
import {
  FOGGED_SQL,
  isManagerView,
  projectSnapshot,
  type ObjectRow,
  type TokenRow,
} from './projection.js';
import type { ViewCursorCodec } from './view-cursor.js';

/**
 * Loads canonical rows for one viewer and projects them (T2.31; API_CONTRACTS.md §6.1).
 *
 * Everything — access, `state_version`, scene, layers, tokens — is read inside ONE
 * `REPEATABLE READ, READ ONLY` transaction, so the snapshot and the version in its cursor
 * describe the same instant even while moves are committing. Never reads
 * `game_snapshots` or `game_events` (internal, may hold secrets).
 *
 * A non-manager asking for any scene other than the active one gets `not_found`, exactly
 * like a scene that does not exist.
 */

export type SnapshotResult =
  | {
      kind: 'ok';
      snapshot: Snapshot;
      /** Internal commit order the snapshot reflects — for server-side dedupe only. */
      stateVersion: number;
      manager: boolean;
      /** The viewer's access as resolved inside the snapshot transaction. */
      access: CampaignAccess;
    }
  | { kind: 'not_found' };

export interface SnapshotStore {
  load(campaignId: string, profileId: string, sceneId: string | null): Promise<SnapshotResult>;
}

const TOKEN_SQL = `
  SELECT t.id, t.layer_id, t.actor_id, t.image_asset_id, t.label,
         t.position_x::text, t.position_y::text, t.width_cells::text, t.height_cells::text,
         t.rotation_degrees::text, t.visibility, t.is_locked, t.version::text AS version,
         t.render_settings->>'modelId' AS model_id,
         COALESCE((t.render_settings->>'down')::boolean, false) AS down,
         a.owner_profile_id AS actor_owner_profile_id, a.kind AS actor_kind,
         a.sheet_data #>> '{identity,classLabel}' AS actor_class,
         ${FOGGED_SQL} AS fogged
    FROM tokens t
    JOIN scenes s ON s.id = t.scene_id
    LEFT JOIN actors a ON a.id = t.actor_id AND a.campaign_id = t.campaign_id
   WHERE t.scene_id = $1 AND t.campaign_id = $2
   ORDER BY t.created_at, t.id`;

export function createSnapshotStore(pool: pg.Pool, cursors: ViewCursorCodec): SnapshotStore {
  return {
    async load(campaignId, profileId, requestedSceneId) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const access = await loadCampaignAccess(c, campaignId, profileId);
        if (!access) {
          await c.query('ROLLBACK');
          return { kind: 'not_found' };
        }
        const st = (
          await c.query<{ state_version: string; active_scene_id: string | null }>(
            `SELECT state_version::text, active_scene_id FROM campaign_state WHERE campaign_id = $1`,
            [campaignId],
          )
        ).rows[0];
        const stateVersion = Number(st?.state_version ?? 0);
        const activeSceneId = st?.active_scene_id ?? null;
        const manager = isManagerView(access);

        // Members may only ever name the active scene; anything else is "not found".
        if (requestedSceneId && !manager && requestedSceneId !== activeSceneId) {
          await c.query('ROLLBACK');
          return { kind: 'not_found' };
        }
        const targetId = requestedSceneId ?? activeSceneId;

        let scene: SceneRow | null = null;
        let layers: LayerRow[] = [];
        let tokens: TokenRow[] = [];
        let objects: ObjectRow[] = [];
        if (targetId) {
          scene =
            (
              await c.query<SceneRow>(
                `SELECT ${SCENE_COLUMNS} ${SCENE_FROM} WHERE s.id = $1 AND s.campaign_id = $2`,
                [targetId, campaignId],
              )
            ).rows[0] ?? null;
          if (!scene && requestedSceneId) {
            await c.query('ROLLBACK');
            return { kind: 'not_found' };
          }
          if (scene) {
            layers = (
              await c.query<LayerRow>(
                `SELECT id, scene_id, layer_key, sort_order, default_visibility, is_locked
                   FROM scene_layers WHERE scene_id = $1 ORDER BY sort_order, layer_key`,
                [scene.id],
              )
            ).rows;
            tokens = (await c.query<TokenRow>(TOKEN_SQL, [scene.id, campaignId])).rows;
            objects = (
              await c.query<ObjectRow>(
                `SELECT id, layer_id, kind, transform, properties, visibility, version::text AS version
                   FROM scene_objects WHERE scene_id = $1 AND campaign_id = $2
                  ORDER BY created_at, id`,
                [scene.id, campaignId],
              )
            ).rows;
          }
        }
        // The viewer's own chosen character, if it can be played (T2.17).
        const character =
          (
            await c.query<{ id: string; name: string }>(
              `SELECT a.id, a.name FROM campaign_members m
                 JOIN actors a ON a.id = m.selected_actor_id AND a.campaign_id = m.campaign_id
                WHERE m.campaign_id = $1 AND m.profile_id = $2 AND m.is_active
                  AND a.owner_profile_id = $2 AND a.kind = 'pc'
                  AND a.creation_status NOT IN ('rejected', 'retired')`,
              [campaignId, access.profileId],
            )
          ).rows[0] ?? null;
        await c.query('COMMIT');

        // A member naming an archived active scene: the projection drops it; answer the
        // same way as for any other scene they cannot see.
        if (requestedSceneId && !manager && scene?.is_archived) return { kind: 'not_found' };

        const cursor = cursors.issue(access, { stateVersion, sceneId: scene?.id ?? null });
        return {
          kind: 'ok',
          stateVersion,
          manager,
          access,
          snapshot: projectSnapshot(
            access,
            { campaignId, stateVersion, activeSceneId, scene, layers, tokens, objects },
            cursor,
            character,
          ),
        };
      } catch (err) {
        await c.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        c.release();
      }
    },
  };
}
