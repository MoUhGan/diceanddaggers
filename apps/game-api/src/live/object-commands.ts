import { sceneGridBounds } from '@vtt/game-engine';
import {
  PROPERTIES_BY_KIND,
  type LayerUpdateCommand,
  type ObjectCreateCommand,
  type ObjectDeleteCommand,
  type ObjectTransform,
  type ObjectUpdateCommand,
} from '@vtt/shared';
import type pg from 'pg';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { lockRows, versionMatches, type CommandSpec, type Rejection } from './command-pipeline.js';
import { memberMaySeeObject, type ObjectRow } from './projection.js';
import { LAYER_LOCKED } from './token-commands.js';

/**
 * Scene objects and layer locks on the durable pipeline (MAP_ENGINE.md §12) — T2.35.
 *
 * - Only scene managers create, change or remove objects, and lock/unlock layers.
 * - Objects live on the `objects` layer or the DM-only `gm` layer.
 * - A LOCKED layer refuses every write — the object's current layer and any target layer —
 *   for everyone, including the DM, until it is unlocked.
 * - The whole rectangle must lie inside the scene (grid units); never clamped.
 * - Properties are validated against the object's own kind's whitelist.
 * - A drawing's points must all lie inside its own rectangle (owner request 2026-12-19), so the
 *   scene check on the rectangle covers the whole line.
 *
 * Like tokens, each command returns BEFORE/AFTER states so fan-out can tell each viewer
 * whether the object appeared, changed or disappeared for them.
 */

export type ObjectState = ObjectRow & {
  scene_id: string;
  layer_key: string;
  layer_party: boolean;
  layer_locked: boolean;
};
export type ObjectChange = {
  sceneId: string;
  before: ObjectState | null;
  after: ObjectState | null;
};

const OBJECT_STATE_SQL = `
  SELECT o.id, o.scene_id, o.layer_id, o.kind, o.transform, o.properties, o.visibility,
         o.version::text AS version, l.layer_key,
         (l.default_visibility = 'party') AS layer_party, l.is_locked AS layer_locked
    FROM scene_objects o JOIN scene_layers l ON l.id = o.layer_id
   WHERE o.id = $1 AND o.campaign_id = $2`;

const readObject = async (tx: pg.PoolClient, campaignId: string, id: string) =>
  (await tx.query<ObjectState>(OBJECT_STATE_SQL, [id, campaignId])).rows[0] ?? null;

const NOT_FOUND: Rejection = { reject: 'NOT_FOUND', message: 'That map object was not found.' };
const OFF_MAP: Rejection = {
  reject: 'VALIDATION_FAILED',
  message: 'That does not fit on the map there.',
};
const managersOnly = (a: CampaignAccess) => can(a, 'scenes.manage');

type SceneGeo = {
  id: string;
  is_archived: boolean;
  width_px: number;
  height_px: number;
  grid_cell_px: string;
  grid_offset_x: string;
  grid_offset_y: string;
};

async function sceneGeo(tx: pg.PoolClient, campaignId: string, sceneId: string) {
  return (
    (
      await tx.query<SceneGeo>(
        `SELECT id, is_archived, width_px, height_px, grid_cell_px::text, grid_offset_x::text,
                grid_offset_y::text FROM scenes WHERE id = $1 AND campaign_id = $2`,
        [sceneId, campaignId],
      )
    ).rows[0] ?? null
  );
}

/** The whole rectangle inside the scene (rotation is visual only in Phase 2). */
function fits(scene: SceneGeo, t: ObjectTransform): boolean {
  const b = sceneGridBounds(
    { widthPixels: scene.width_px, heightPixels: scene.height_px },
    {
      cellPixels: Number(scene.grid_cell_px),
      originX: Number(scene.grid_offset_x),
      originY: Number(scene.grid_offset_y),
    },
  );
  const eps = 1e-9;
  return (
    t.x - t.width / 2 >= b.minX - eps &&
    t.y - t.height / 2 >= b.minY - eps &&
    t.x + t.width / 2 <= b.maxX + eps &&
    t.y + t.height / 2 <= b.maxY + eps
  );
}
const normalized = (t: ObjectTransform): ObjectTransform => ({
  ...t,
  rotation: ((t.rotation % 360) + 360) % 360,
});

/** Every point inside the (unrotated) rectangle, with a little room for rounding. */
export function pointsInside(points: readonly [number, number][], t: ObjectTransform): boolean {
  if (t.rotation !== 0) return false;
  const pad = 0.01;
  const x0 = t.x - t.width / 2 - pad;
  const x1 = t.x + t.width / 2 + pad;
  const y0 = t.y - t.height / 2 - pad;
  const y1 = t.y + t.height / 2 + pad;
  return points.every(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
}

async function layer(tx: pg.PoolClient, sceneId: string, key: string) {
  return (
    (
      await tx.query<{ id: string; is_locked: boolean }>(
        `SELECT id, is_locked FROM scene_layers WHERE scene_id = $1 AND layer_key = $2`,
        [sceneId, key],
      )
    ).rows[0] ?? null
  );
}

const publicOf = (o: ObjectState | null) => (o ? memberMaySeeObject(o, o.layer_party) : false);

async function lockObject(tx: pg.PoolClient, campaignId: string, id: string) {
  const locked = await lockRows(tx, 'scene_objects', campaignId, [id], 'id');
  if (!locked.has(id.toLowerCase())) return null;
  return readObject(tx, campaignId, id);
}

export const objectCreate: CommandSpec<ObjectCreateCommand, ObjectChange> = {
  type: 'object.create',
  eventType: 'object.created',
  allowed: managersOnly,
  denied: {
    message: 'Only the DM can place map objects.',
    targetType: 'scene',
    targetId: (c) => c.payload.sceneId,
  },
  async execute({ tx, cmd }) {
    const p = cmd.payload;
    const scenes = await lockRows(tx, 'scenes', cmd.campaignId, [p.sceneId], 'id');
    const scene = scenes.size ? await sceneGeo(tx, cmd.campaignId, p.sceneId) : null;
    if (!scene || scene.is_archived) {
      return { reject: 'NOT_FOUND', message: 'That scene was not found.' };
    }
    const l = await layer(tx, scene.id, p.layer);
    if (!l) return { reject: 'VALIDATION_FAILED', message: 'That layer does not exist.' };
    if (l.is_locked) return LAYER_LOCKED;
    const transform = normalized(p.transform);
    if (!fits(scene, transform)) return OFF_MAP;
    if (p.object.kind === 'drawing' && !pointsInside(p.object.properties.points, transform)) {
      return OFF_MAP;
    }
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO scene_objects (campaign_id, scene_id, layer_id, kind, transform, properties, visibility)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          cmd.campaignId,
          scene.id,
          l.id,
          p.object.kind,
          JSON.stringify(transform),
          JSON.stringify(p.object.properties),
          p.visibility,
        ],
      )
    ).rows[0]?.id;
    const after = id ? await readObject(tx, cmd.campaignId, id) : null;
    if (!after) throw new Error('object insert not readable');
    return {
      event: {
        sceneId: scene.id,
        audience: publicOf(after) ? 'party' : 'dm',
        payload: { objectId: after.id, kind: after.kind },
      },
      data: { sceneId: scene.id, before: null, after },
      resourceVersion: 0,
    };
  },
};

export const objectUpdate: CommandSpec<ObjectUpdateCommand, ObjectChange> = {
  type: 'object.update',
  eventType: 'object.updated',
  allowed: managersOnly,
  denied: {
    message: 'Only the DM can change map objects.',
    targetType: 'scene_object',
    targetId: (c) => c.payload.objectId,
  },
  async execute({ tx, cmd }) {
    const o = await lockObject(tx, cmd.campaignId, cmd.payload.objectId);
    if (!o) return NOT_FOUND;
    if (o.layer_locked) return LAYER_LOCKED;
    if (!versionMatches(o.version, cmd.expectedVersion)) {
      return { reject: 'STALE_VERSION', message: 'This object changed meanwhile. Try again.' };
    }
    const ch = cmd.payload.changes;
    let layerId = o.layer_id;
    if (ch.layer !== undefined && ch.layer !== o.layer_key) {
      const l = await layer(tx, o.scene_id, ch.layer);
      if (!l) return { reject: 'VALIDATION_FAILED', message: 'That layer does not exist.' };
      if (l.is_locked) return LAYER_LOCKED;
      layerId = l.id;
    }
    let properties = o.properties;
    if (ch.properties !== undefined) {
      if (o.kind !== 'pin' && o.kind !== 'shape' && o.kind !== 'text' && o.kind !== 'drawing') {
        return { reject: 'VALIDATION_FAILED', message: 'This object cannot be edited yet.' };
      }
      const parsed = PROPERTIES_BY_KIND[o.kind].safeParse(ch.properties);
      if (!parsed.success) {
        return { reject: 'VALIDATION_FAILED', message: 'Some object fields are not valid.' };
      }
      properties = parsed.data;
    }
    // A drawing never moves away from its own points.
    if (o.kind === 'drawing' && ch.transform) {
      const pts = (properties as { points?: [number, number][] }).points ?? [];
      if (!pointsInside(pts, normalized(ch.transform))) return OFF_MAP;
    }
    let transform = o.transform;
    if (ch.transform) {
      const scene = await sceneGeo(tx, cmd.campaignId, o.scene_id);
      if (!scene) return NOT_FOUND;
      const t = normalized(ch.transform);
      if (!fits(scene, t)) return OFF_MAP;
      transform = t;
    }
    await tx.query(
      `UPDATE scene_objects SET layer_id = $2, properties = $3, transform = $4, visibility = $5,
              version = version + 1, updated_at = now() WHERE id = $1`,
      [
        o.id,
        layerId,
        JSON.stringify(properties),
        JSON.stringify(transform),
        ch.visibility ?? o.visibility,
      ],
    );
    const after = await readObject(tx, cmd.campaignId, o.id);
    return {
      event: {
        sceneId: o.scene_id,
        audience: publicOf(o) || publicOf(after) ? 'party' : 'dm',
        payload: { objectId: o.id, fields: Object.keys(ch) },
      },
      data: { sceneId: o.scene_id, before: o, after },
      resourceVersion: Number(o.version) + 1,
    };
  },
};

export const objectDelete: CommandSpec<ObjectDeleteCommand, ObjectChange> = {
  type: 'object.delete',
  eventType: 'object.deleted',
  allowed: managersOnly,
  denied: {
    message: 'Only the DM can remove map objects.',
    targetType: 'scene_object',
    targetId: (c) => c.payload.objectId,
  },
  async execute({ tx, cmd }) {
    const o = await lockObject(tx, cmd.campaignId, cmd.payload.objectId);
    if (!o) return NOT_FOUND;
    if (o.layer_locked) return LAYER_LOCKED;
    if (!versionMatches(o.version, cmd.expectedVersion)) {
      return { reject: 'STALE_VERSION', message: 'This object changed meanwhile. Try again.' };
    }
    await tx.query(`DELETE FROM scene_objects WHERE id = $1`, [o.id]);
    return {
      event: {
        sceneId: o.scene_id,
        audience: publicOf(o) ? 'party' : 'dm',
        payload: { objectId: o.id },
      },
      data: { sceneId: o.scene_id, before: o, after: null },
    };
  },
};

export type LayerChange = {
  sceneId: string;
  layerId: string;
  layerParty: boolean;
  isLocked: boolean;
};

export const layerUpdate: CommandSpec<LayerUpdateCommand, LayerChange> = {
  type: 'layer.update',
  eventType: 'layer.updated',
  allowed: managersOnly,
  denied: {
    message: 'Only the DM can lock or unlock layers.',
    targetType: 'scene',
    targetId: (c) => c.payload.sceneId,
  },
  async execute({ tx, cmd }) {
    const scene = await sceneGeo(tx, cmd.campaignId, cmd.payload.sceneId);
    if (!scene) return { reject: 'NOT_FOUND', message: 'That scene was not found.' };
    const l = await tx.query<{ id: string; default_visibility: string }>(
      `SELECT id, default_visibility FROM scene_layers WHERE scene_id = $1 AND layer_key = $2`,
      [scene.id, cmd.payload.layer],
    );
    const row = l.rows[0];
    if (!row) return { reject: 'NOT_FOUND', message: 'That layer was not found.' };
    await lockRows(tx, 'scene_layers', cmd.campaignId, [row.id], 'id');
    await tx.query(`UPDATE scene_layers SET is_locked = $2 WHERE id = $1`, [
      row.id,
      cmd.payload.isLocked,
    ]);
    const data = {
      sceneId: scene.id,
      layerId: row.id,
      layerParty: row.default_visibility === 'party',
      isLocked: cmd.payload.isLocked,
    };
    return {
      event: {
        sceneId: scene.id,
        audience: data.layerParty ? 'party' : 'dm',
        payload: { layer: cmd.payload.layer, isLocked: cmd.payload.isLocked },
      },
      data,
    };
  },
};
