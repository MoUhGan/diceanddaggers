import { createHash } from 'node:crypto';
import {
  DEFAULT_LAYERS,
  sanitizeCampaignSettings,
  savedStarts,
  type CreateSceneBody,
  type FogRect,
  type Scene,
  type UpdateSceneBody,
} from '@vtt/shared';
import type pg from 'pg';
import { canonicalJson } from '../campaigns/campaign-routes.js';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { loadCampaignAccess, type Queryable } from '../security/campaign-access.js';

/**
 * Scene persistence (T2.26; API_CONTRACTS.md §6.2–§6.3). Managers (`scenes.manage`) see
 * every scene; players and spectators see ONLY the campaign's active, unarchived scene —
 * prepared maps are absent, not hidden. The `gm` layer is stripped for non-managers.
 * Every mutation re-resolves access inside its transaction and locks the scene row.
 */

type Field = { field: string; message: string };

export type SceneFail =
  | { kind: 'not_found' }
  | { kind: 'invalid_state'; message: string }
  | { kind: 'invalid'; details: Field[] }
  | { kind: 'stale' }
  | { kind: 'precondition_required' };

export type SceneResult = { kind: 'ok'; scene: Scene; created?: boolean } | SceneFail;
export type CreateResult =
  | { kind: 'ok'; scene: Scene; replay: boolean }
  | { kind: 'key_reused' }
  | { kind: 'in_progress' }
  | SceneFail;
export type ArchiveResult = { kind: 'ok' } | SceneFail;

export interface SceneStore {
  list(campaignId: string, access: CampaignAccess, includeArchived: boolean): Promise<Scene[]>;
  get(campaignId: string, access: CampaignAccess, sceneId: string): Promise<Scene | null>;
  create(
    campaignId: string,
    profileId: string,
    body: CreateSceneBody,
    idemKey: string,
  ): Promise<CreateResult>;
  update(
    campaignId: string,
    profileId: string,
    sceneId: string,
    expectedVersion: number | null,
    body: UpdateSceneBody,
  ): Promise<SceneResult>;
  archive(campaignId: string, profileId: string, sceneId: string): Promise<ArchiveResult>;
}

export type SceneRow = {
  id: string;
  name: string;
  background_asset_id: string | null;
  grid_type: 'square' | 'hex';
  hex_orientation: 'pointy' | 'flat' | null;
  grid_cell_px: string;
  grid_offset_x: string;
  grid_offset_y: string;
  grid_units_per_cell: string;
  grid_unit_label: string;
  width_px: number;
  height_px: number;
  sort_order: number;
  is_archived: boolean;
  is_active: boolean;
  fog_enabled: boolean;
  fog_reveals: FogRect[];
  /** Scene settings jsonb (start spots live here). */
  settings?: unknown;
  version: string;
  updated_at: Date;
};

export type LayerRow = {
  id: string;
  scene_id: string;
  layer_key: string;
  sort_order: number;
  default_visibility: 'party' | 'dm';
  is_locked: boolean;
};

export const SCENE_COLUMNS = `s.id, s.name, s.background_asset_id, s.grid_type, s.hex_orientation,
  s.grid_cell_px::text, s.grid_offset_x::text, s.grid_offset_y::text, s.grid_units_per_cell::text,
  s.grid_unit_label, s.width_px, s.height_px, s.sort_order, s.is_archived,
  (cs.active_scene_id IS NOT DISTINCT FROM s.id) AS is_active, s.fog_enabled, s.fog_reveals,
  s.settings,
  s.version::text AS version, s.updated_at`;

export const SCENE_FROM = `FROM scenes s LEFT JOIN campaign_state cs ON cs.campaign_id = s.campaign_id`;

async function inTransaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

async function layersFor(
  db: Queryable,
  sceneIds: string[],
  includeGm: boolean,
): Promise<Map<string, LayerRow[]>> {
  const out = new Map<string, LayerRow[]>();
  if (sceneIds.length === 0) return out;
  const r = await db.query<LayerRow>(
    `SELECT id, scene_id, layer_key, sort_order, default_visibility, is_locked FROM scene_layers
      WHERE scene_id = ANY($1) AND ($2::boolean OR default_visibility = 'party')
      ORDER BY sort_order, layer_key`,
    [sceneIds, includeGm],
  );
  for (const l of r.rows) out.set(l.scene_id, [...(out.get(l.scene_id) ?? []), l]);
  return out;
}

/** `manager`: the DM side, who also gets the start spots. */
export function toScene(r: SceneRow, layers: LayerRow[], manager = false): Scene {
  return {
    id: r.id,
    name: r.name,
    backgroundAssetId: r.background_asset_id,
    grid: {
      type: r.grid_type,
      hexOrientation: r.hex_orientation,
      cellPixels: Number(r.grid_cell_px),
      originX: Number(r.grid_offset_x),
      originY: Number(r.grid_offset_y),
      unitsPerCell: Number(r.grid_units_per_cell),
      unitLabel: r.grid_unit_label,
    },
    dimensions: { widthPixels: r.width_px, heightPixels: r.height_px },
    sortOrder: r.sort_order,
    isArchived: r.is_archived,
    isActive: r.is_active,
    layers: layers.map((l) => ({
      id: l.id,
      key: l.layer_key,
      sortOrder: l.sort_order,
      defaultVisibility: l.default_visibility,
      isLocked: l.is_locked,
    })),
    fog: { enabled: r.fog_enabled, reveals: r.fog_reveals },
    ...(manager ? { starts: savedStarts(r.settings) } : {}),
    version: Number(r.version),
    updatedAt: r.updated_at.toISOString(),
  };
}

async function readScene(
  db: Queryable,
  campaignId: string,
  sceneId: string,
  manager: boolean,
): Promise<Scene | null> {
  const r = await db.query<SceneRow>(
    `SELECT ${SCENE_COLUMNS} ${SCENE_FROM} WHERE s.id = $1 AND s.campaign_id = $2
       AND ($3::boolean OR (cs.active_scene_id = s.id AND NOT s.is_archived))`,
    [sceneId, campaignId, manager],
  );
  const row = r.rows[0];
  if (!row) return null;
  return toScene(row, (await layersFor(db, [row.id], manager)).get(row.id) ?? [], manager);
}

/** The background must be a live MAP image of the same campaign; returns its size. */
async function checkBackground(
  db: Queryable,
  campaignId: string,
  assetId: string,
): Promise<{ w: number | null; h: number | null } | null> {
  const r = await db.query<{ image_width: number | null; image_height: number | null }>(
    `SELECT image_width, image_height FROM assets
      WHERE id = $1 AND campaign_id = $2 AND kind = 'map' AND deleted_at IS NULL`,
    [assetId, campaignId],
  );
  const row = r.rows[0];
  return row ? { w: row.image_width, h: row.image_height } : null;
}

const badBackground: SceneFail = {
  kind: 'invalid',
  details: [
    { field: 'backgroundAssetId', message: 'Choose a map image uploaded to this campaign.' },
  ],
};

/** Write-side access: live campaign, `scenes.manage`, not archived. */
async function writer(
  c: pg.PoolClient,
  campaignId: string,
  profileId: string,
): Promise<CampaignAccess | SceneFail> {
  const a = await loadCampaignAccess(c, campaignId, profileId, 'share');
  if (!a || !can(a, 'scenes.manage')) return { kind: 'not_found' };
  if (a.status === 'archived')
    return { kind: 'invalid_state', message: 'Unarchive the campaign before changing scenes.' };
  return a;
}

const ROUTE_KEY = 'POST /api/campaigns/:campaignId/scenes';

export function createSceneStore(pool: pg.Pool): SceneStore {
  return {
    async list(campaignId, access, includeArchived) {
      const manager = can(access, 'scenes.manage');
      const r = await pool.query<SceneRow>(
        `SELECT ${SCENE_COLUMNS} ${SCENE_FROM}
          WHERE s.campaign_id = $1
            AND ($2::boolean OR (cs.active_scene_id = s.id AND NOT s.is_archived))
            AND ($3::boolean OR NOT s.is_archived)
          ORDER BY s.sort_order, s.name, s.id
          LIMIT 500`,
        [campaignId, manager, manager && includeArchived],
      );
      const layers = await layersFor(
        pool,
        r.rows.map((x) => x.id),
        manager,
      );
      return r.rows.map((row) => toScene(row, layers.get(row.id) ?? [], manager));
    },

    get(campaignId, access, sceneId) {
      return readScene(pool, campaignId, sceneId, can(access, 'scenes.manage'));
    },

    async create(campaignId, profileId, body, idemKey) {
      return inTransaction(pool, async (c): Promise<CreateResult> => {
        const w = await writer(c, campaignId, profileId);
        if ('kind' in w) return w;

        // Idempotency (ADR-034): same key + same body → the same scene.
        const requestHash = createHash('sha256')
          .update(canonicalJson({ campaignId, ...body }))
          .digest('hex');
        await c.query(
          `DELETE FROM http_idempotency_keys WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3 AND expires_at < now()`,
          [profileId, ROUTE_KEY, idemKey],
        );
        const claim = await c.query<{ id: string }>(
          `INSERT INTO http_idempotency_keys (profile_id, route_key, idempotency_key, request_hash, status)
           VALUES ($1, $2, $3, $4, 'in_progress')
           ON CONFLICT ON CONSTRAINT http_idempotency_keys_scope_unique DO NOTHING RETURNING id`,
          [profileId, ROUTE_KEY, idemKey, requestHash],
        );
        const keyId = claim.rows[0]?.id;
        if (!keyId) {
          const p = (
            await c.query<{
              request_hash: string;
              status: string;
              response_json: { sceneId?: string } | null;
            }>(
              `SELECT request_hash, status, response_json FROM http_idempotency_keys
                WHERE profile_id = $1 AND route_key = $2 AND idempotency_key = $3`,
              [profileId, ROUTE_KEY, idemKey],
            )
          ).rows[0];
          if (!p) return { kind: 'in_progress' };
          if (p.request_hash !== requestHash) return { kind: 'key_reused' };
          const sceneId = p.response_json?.sceneId;
          if (p.status !== 'completed' || !sceneId) return { kind: 'in_progress' };
          const scene = await readScene(c, campaignId, sceneId, true);
          return scene ? { kind: 'ok', scene, replay: true } : { kind: 'not_found' };
        }

        let width = body.dimensions?.widthPixels ?? null;
        let height = body.dimensions?.heightPixels ?? null;
        if (body.backgroundAssetId) {
          const bg = await checkBackground(c, campaignId, body.backgroundAssetId);
          if (!bg) throw new Reject(badBackground);
          width ??= bg.w;
          height ??= bg.h;
        }
        if (!width || !height) {
          throw new Reject({
            kind: 'invalid',
            details: [
              { field: 'dimensions', message: 'Give the map size, or choose a background image.' },
            ],
          });
        }
        // Distance unit defaults to the campaign's own setting.
        const settings = await c.query<{ settings: unknown }>(
          `SELECT settings FROM campaigns WHERE id = $1`,
          [campaignId],
        );
        const unit =
          body.grid.unitLabel ??
          sanitizeCampaignSettings(settings.rows[0]?.settings).gridDistanceUnit;
        const order =
          body.sortOrder ??
          Number(
            (
              await c.query<{ n: string }>(
                `SELECT COALESCE(max(sort_order) + 10, 0)::text AS n FROM scenes WHERE campaign_id = $1`,
                [campaignId],
              )
            ).rows[0]?.n ?? 0,
          );
        const ins = await c.query<{ id: string }>(
          `INSERT INTO scenes (campaign_id, name, background_asset_id, grid_type, grid_cell_px, grid_offset_x,
                               grid_offset_y, width_px, height_px, grid_units_per_cell, grid_unit_label, sort_order)
           VALUES ($1, $2, $3, 'square', $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [
            campaignId,
            body.name,
            body.backgroundAssetId,
            body.grid.cellPixels,
            body.grid.originX,
            body.grid.originY,
            width,
            height,
            body.grid.unitsPerCell,
            unit,
            order,
          ],
        );
        const id = ins.rows[0]?.id ?? '';
        for (const l of DEFAULT_LAYERS) {
          await c.query(
            `INSERT INTO scene_layers (campaign_id, scene_id, layer_key, sort_order, default_visibility, is_locked)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [campaignId, id, l.key, l.sortOrder, l.defaultVisibility, l.isLocked],
          );
        }
        await c.query(
          `UPDATE http_idempotency_keys SET status = 'completed', response_status = 201, response_json = $2 WHERE id = $1`,
          [keyId, JSON.stringify({ sceneId: id })],
        );
        const scene = await readScene(c, campaignId, id, true);
        if (!scene) throw new Error('created scene not readable');
        return { kind: 'ok', scene, replay: false };
      }).catch((err: unknown) => {
        // A rejected request rolls back everything, including the idempotency claim.
        if (err instanceof Reject) return err.fail;
        throw err;
      });
    },

    async update(campaignId, profileId, sceneId, expectedVersion, body) {
      return inTransaction(pool, async (c): Promise<SceneResult> => {
        const w = await writer(c, campaignId, profileId);
        if ('kind' in w) return w;
        const cur = (
          await c.query<{ version: string; is_archived: boolean; is_active: boolean }>(
            `SELECT s.version::text AS version, s.is_archived, (cs.active_scene_id IS NOT DISTINCT FROM s.id) AS is_active
               ${SCENE_FROM} WHERE s.id = $1 AND s.campaign_id = $2 FOR UPDATE OF s`,
            [sceneId, campaignId],
          )
        ).rows[0];
        if (!cur) return { kind: 'not_found' };
        if (expectedVersion === null) return { kind: 'precondition_required' };
        if (Number(cur.version) !== expectedVersion) return { kind: 'stale' };
        if (cur.is_archived && body.archived !== false) {
          return { kind: 'invalid_state', message: 'Unarchive the scene before changing it.' };
        }
        if (body.archived === true && cur.is_active) {
          return {
            kind: 'invalid_state',
            message: 'Switch to another scene before archiving this one.',
          };
        }
        if (
          body.backgroundAssetId &&
          !(await checkBackground(c, campaignId, body.backgroundAssetId))
        )
          return badBackground;
        const g = body.grid ?? {};
        await c.query(
          `UPDATE scenes SET
              name = COALESCE($3, name),
              background_asset_id = CASE WHEN $4::boolean THEN $5::uuid ELSE background_asset_id END,
              grid_cell_px = COALESCE($6, grid_cell_px),
              grid_offset_x = COALESCE($7, grid_offset_x),
              grid_offset_y = COALESCE($8, grid_offset_y),
              grid_units_per_cell = COALESCE($9, grid_units_per_cell),
              grid_unit_label = COALESCE($10, grid_unit_label),
              width_px = COALESCE($11, width_px),
              height_px = COALESCE($12, height_px),
              sort_order = COALESCE($13, sort_order),
              is_archived = COALESCE($14, is_archived),
              settings = CASE WHEN $15::jsonb IS NULL THEN settings
                ELSE jsonb_set(settings, '{starts}', COALESCE(settings->'starts', '{}'::jsonb) || $15::jsonb) END,
              version = version + 1, updated_at = now()
            WHERE id = $1 AND campaign_id = $2`,
          [
            sceneId,
            campaignId,
            body.name ?? null,
            body.backgroundAssetId !== undefined,
            body.backgroundAssetId ?? null,
            g.cellPixels ?? null,
            g.originX ?? null,
            g.originY ?? null,
            g.unitsPerCell ?? null,
            g.unitLabel ?? null,
            body.dimensions?.widthPixels ?? null,
            body.dimensions?.heightPixels ?? null,
            body.sortOrder ?? null,
            body.archived ?? null,
            body.starts ? JSON.stringify(body.starts) : null,
          ],
        );
        const scene = await readScene(c, campaignId, sceneId, true);
        if (!scene) throw new Error('updated scene not readable');
        return { kind: 'ok', scene };
      });
    },

    async archive(campaignId, profileId, sceneId) {
      return inTransaction(pool, async (c): Promise<ArchiveResult> => {
        const w = await writer(c, campaignId, profileId);
        if ('kind' in w) return w;
        const cur = (
          await c.query<{ is_archived: boolean; is_active: boolean }>(
            `SELECT s.is_archived, (cs.active_scene_id IS NOT DISTINCT FROM s.id) AS is_active
               ${SCENE_FROM} WHERE s.id = $1 AND s.campaign_id = $2 FOR UPDATE OF s`,
            [sceneId, campaignId],
          )
        ).rows[0];
        if (!cur) return { kind: 'not_found' };
        if (cur.is_archived) return { kind: 'ok' }; // idempotent
        if (cur.is_active)
          return {
            kind: 'invalid_state',
            message: 'Switch to another scene before archiving this one.',
          };
        // Archive, never delete: tokens, events and history keep pointing at it.
        await c.query(
          `UPDATE scenes SET is_archived = true, version = version + 1, updated_at = now() WHERE id = $1`,
          [sceneId],
        );
        return { kind: 'ok' };
      });
    },
  };
}

/** Thrown inside a transaction to roll it back and answer with a refusal. */
class Reject extends Error {
  constructor(public readonly fail: SceneFail) {
    super(fail.kind);
  }
}
