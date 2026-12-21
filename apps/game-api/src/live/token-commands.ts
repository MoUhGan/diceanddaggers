import {
  canonicalTokenPosition,
  monsterForCombatant,
  creatureSpeedFt,
  type Footprint,
  type Point,
} from '@vtt/game-engine';
import {
  NO_FIGURE,
  TOKEN_MODEL_CATALOG,
  type TokenChanges,
  type TokenCreateCommand,
  type TokenDeleteCommand,
  type TokenMoveCommand,
  type TokenPlaceOwnCommand,
  type TokenUpdateCommand,
} from '@vtt/shared';
import type pg from 'pg';
import { can, type CampaignAccess } from '../security/capabilities.js';
import { lockRows, versionMatches, type CommandSpec, type Rejection } from './command-pipeline.js';
import { loadCombat, type CanonicalCombat } from './combat-commands.js';
import { FOGGED_SQL, controls, isManagerView, memberMaySee, type TokenRow } from './projection.js';
import { startPosition, tokensOnScene } from './start-spots.js';

/**
 * Token commands on the durable pipeline (REALTIME_PROTOCOL.md §7, §8.2; MAP_ENGINE.md §8;
 * AUTH_AND_PERMISSIONS.md §5.2 rows "place/move any token", "move owned token") — T2.34.
 *
 * - `token.create` / `token.delete` / privileged `token.update` fields: scene managers.
 * - `token.move`: managers, or the player who owns the token's PC actor, unlocked.
 * - `token.update` by that player: `rotation` only.
 * - A member can only ever address a party-visible token on the ACTIVE scene; any other
 *   token answers NOT_FOUND, exactly like one that does not exist (no existence leaks).
 *   A visible token that is not theirs answers FORBIDDEN (audited).
 * - Positions are snapped and bounds-checked here with the shared engine; a position off
 *   the map is refused, never clamped.
 *
 * Each command returns the token's state BEFORE and AFTER, so fan-out can tell every
 * viewer exactly what changed for them: appeared, changed, or disappeared.
 */

export type TokenState = TokenRow & {
  scene_id: string;
  layer_key: string;
  layer_party: boolean;
  layer_locked: boolean;
};

export type TokenChange = {
  sceneId: string;
  before: TokenState | null;
  after: TokenState | null;
  /** A move that spent combat movement: the combat to send out with it. */
  combat?: CanonicalCombat | null;
};

const TOKEN_STATE_SQL = `
  SELECT t.id, t.scene_id, t.layer_id, t.actor_id, t.image_asset_id, t.label,
         t.position_x::text, t.position_y::text, t.width_cells::text, t.height_cells::text,
         t.rotation_degrees::text, t.visibility, t.is_locked, t.version::text AS version,
         t.render_settings->>'modelId' AS model_id,
         COALESCE((t.render_settings->>'down')::boolean, false) AS down,
         a.owner_profile_id AS actor_owner_profile_id, a.kind AS actor_kind,
         a.sheet_data #>> '{identity,classLabel}' AS actor_class,
         l.layer_key, (l.default_visibility = 'party') AS layer_party, l.is_locked AS layer_locked,
         ${FOGGED_SQL} AS fogged
    FROM tokens t
    JOIN scene_layers l ON l.id = t.layer_id
    JOIN scenes s ON s.id = t.scene_id
    LEFT JOIN actors a ON a.id = t.actor_id AND a.campaign_id = t.campaign_id
   WHERE t.id = $1 AND t.campaign_id = $2`;

async function readToken(
  tx: pg.PoolClient,
  campaignId: string,
  id: string,
): Promise<TokenState | null> {
  return (await tx.query<TokenState>(TOKEN_STATE_SQL, [id, campaignId])).rows[0] ?? null;
}

type SceneGeo = {
  id: string;
  is_archived: boolean;
  grid_type: string;
  width_px: number;
  height_px: number;
  grid_cell_px: string;
  grid_offset_x: string;
  grid_offset_y: string;
  grid_units_per_cell: string;
  /** Scene settings (start spots). */
  settings: unknown;
};

async function readScene(
  tx: pg.PoolClient,
  campaignId: string,
  sceneId: string,
): Promise<SceneGeo | null> {
  return (
    (
      await tx.query<SceneGeo>(
        `SELECT id, is_archived, grid_type, width_px, height_px, grid_cell_px::text,
                grid_offset_x::text, grid_offset_y::text, grid_units_per_cell::text, settings
           FROM scenes WHERE id = $1 AND campaign_id = $2`,
        [sceneId, campaignId],
      )
    ).rows[0] ?? null
  );
}

const NOT_FOUND: Rejection = { reject: 'NOT_FOUND', message: 'That token was not found.' };
const OFF_MAP: Rejection = {
  reject: 'VALIDATION_FAILED',
  message: 'That spot is off the map for a token of this size.',
};
const STALE: Rejection = {
  reject: 'STALE_VERSION',
  message: 'This token changed meanwhile. Your view has been refreshed; try again.',
};

/** Snap + bounds on the scene's square grid, or a rejection. */
function place(scene: SceneGeo, requested: Point, f: Footprint): Point | Rejection {
  if (scene.grid_type !== 'square') {
    return { reject: 'VALIDATION_FAILED', message: 'Hex grids arrive in a later update.' };
  }
  const p = canonicalTokenPosition(
    requested,
    f,
    { widthPixels: scene.width_px, heightPixels: scene.height_px },
    {
      cellPixels: Number(scene.grid_cell_px),
      originX: Number(scene.grid_offset_x),
      originY: Number(scene.grid_offset_y),
    },
  );
  return p ?? OFF_MAP;
}
const rejected = (x: unknown): x is Rejection =>
  typeof x === 'object' && x !== null && 'reject' in x;

const footprint = (t: Pick<TokenRow, 'width_cells' | 'height_cells'>): Footprint => ({
  width: Number(t.width_cells),
  height: Number(t.height_cells),
});
const normRotation = (r: number) => ((r % 360) + 360) % 360;

/**
 * Lock the token and decide what this caller may do with it.
 * Managers: any token. Members: only party-visible tokens on the active scene.
 */
async function lockForCaller(
  tx: pg.PoolClient,
  access: CampaignAccess,
  campaignId: string,
  tokenId: string,
  activeSceneId: string | null,
): Promise<TokenState | Rejection> {
  const locked = await lockRows(tx, 'tokens', campaignId, [tokenId], 'id');
  if (!locked.has(tokenId.toLowerCase())) return NOT_FOUND;
  const t = await readToken(tx, campaignId, tokenId);
  if (!t) return NOT_FOUND;
  if (isManagerView(access)) return t;
  if (t.scene_id !== activeSceneId || !memberMaySee(t, t.layer_party)) return NOT_FOUND;
  return t;
}

/** Locked layers refuse every write, for everyone (MAP_ENGINE.md §12). */
export const LAYER_LOCKED: Rejection = {
  reject: 'READ_ONLY',
  message: 'That layer is locked. Unlock it to make changes.',
};
function unlocked(t: TokenState): Rejection | null {
  return t.layer_locked ? LAYER_LOCKED : null;
}

async function layerFor(
  tx: pg.PoolClient,
  sceneId: string,
  key: string,
): Promise<{ id: string; is_locked: boolean } | null> {
  return (
    (
      await tx.query<{ id: string; is_locked: boolean }>(
        `SELECT id, is_locked FROM scene_layers WHERE scene_id = $1 AND layer_key = $2`,
        [sceneId, key],
      )
    ).rows[0] ?? null
  );
}

async function actorOk(tx: pg.PoolClient, campaignId: string, actorId: string): Promise<boolean> {
  const r = await tx.query(`SELECT 1 FROM actors WHERE id = $1 AND campaign_id = $2`, [
    actorId,
    campaignId,
  ]);
  return (r.rowCount ?? 0) > 0;
}

const managersOnly = (a: CampaignAccess) => can(a, 'scenes.manage');
const moversAndManagers = (a: CampaignAccess) => can(a, 'scenes.manage') || a.role === 'player';

export const tokenCreate: CommandSpec<TokenCreateCommand, TokenChange> = {
  type: 'token.create',
  eventType: 'token.created',
  allowed: managersOnly,
  denied: {
    message: 'Only the DM can place tokens.',
    targetType: 'scene',
    targetId: (c) => c.payload.sceneId,
  },
  async execute({ tx, cmd }) {
    const p = cmd.payload;
    const scenes = await lockRows<{ id: string }>(tx, 'scenes', cmd.campaignId, [p.sceneId], 'id');
    const scene = scenes.has(p.sceneId.toLowerCase())
      ? await readScene(tx, cmd.campaignId, p.sceneId)
      : null;
    if (!scene || scene.is_archived) {
      return { reject: 'NOT_FOUND', message: 'That scene was not found.' };
    }
    const layer = await layerFor(tx, scene.id, p.layer);
    if (!layer) return { reject: 'VALIDATION_FAILED', message: 'That layer does not exist.' };
    if (layer.is_locked) return LAYER_LOCKED;
    if (p.actorId && !(await actorOk(tx, cmd.campaignId, p.actorId))) {
      return { reject: 'VALIDATION_FAILED', message: 'Choose a character from this campaign.' };
    }
    const pos = place(scene, p.position, p.size);
    if (rejected(pos)) return pos;
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y,
                             width_cells, height_cells, rotation_degrees, visibility, is_locked)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          cmd.campaignId,
          scene.id,
          layer.id,
          p.actorId,
          p.label,
          pos.x,
          pos.y,
          p.size.width,
          p.size.height,
          normRotation(p.rotation),
          p.visibility,
          p.isLocked,
        ],
      )
    ).rows[0]?.id;
    const after = id ? await readToken(tx, cmd.campaignId, id) : null;
    if (!after) throw new Error('token insert not readable');
    const data = { sceneId: scene.id, before: null, after };
    return {
      event: {
        sceneId: scene.id,
        audience: after.layer_party && after.visibility === 'party' ? 'party' : 'dm',
        payload: { tokenId: after.id, after },
      },
      data,
      resourceVersion: Number(after.version),
    };
  },
};

/** Footprint from the sheet's size (T2.17): large 2, huge 3, gargantuan 4, otherwise 1. */
const SIZE_CELLS: Record<string, 1 | 2 | 3 | 4> = { large: 2, huge: 3, gargantuan: 4 };

/**
 * `token.place_own` (T2.17): a player puts their CHOSEN character on the scene in play. The
 * actor, label and size come from the server; at most one token per character per scene —
 * the pipeline holds the campaign_state row lock, so check-then-insert cannot race, and a
 * retry or reconnect is refused rather than duplicated. Eligibility is the pipeline's gate.
 */
export const tokenPlaceOwn: CommandSpec<TokenPlaceOwnCommand, TokenChange> = {
  type: 'token.place_own',
  eventType: 'token.created',
  allowed: (a) => a.role === 'player',
  denied: {
    message: 'Only players place their own character.',
    targetType: 'campaign',
    targetId: (c) => c.campaignId,
  },
  async execute({ tx, cmd, access, state }) {
    if (!state.activeSceneId) {
      return { reject: 'NOT_FOUND', message: 'No scene is in play yet.' };
    }
    const actor = (
      await tx.query<{ id: string; name: string; size: string | null }>(
        `SELECT a.id, a.name, a.sheet_data->'combat'->>'size' AS size
           FROM campaign_members m
           JOIN actors a ON a.id = m.selected_actor_id AND a.campaign_id = m.campaign_id
          WHERE m.campaign_id = $1 AND m.profile_id = $2 AND m.is_active
            AND a.owner_profile_id = $2 AND a.kind = 'pc'
            AND a.creation_status NOT IN ('rejected', 'retired')
          FOR UPDATE OF a`,
        [cmd.campaignId, access.profileId],
      )
    ).rows[0];
    if (!actor) {
      return {
        reject: 'VALIDATION_FAILED',
        message: 'Choose which character you will play first.',
      };
    }
    const sceneId = state.activeSceneId;
    await lockRows<{ id: string }>(tx, 'scenes', cmd.campaignId, [sceneId], 'id');
    const scene = await readScene(tx, cmd.campaignId, sceneId);
    if (!scene || scene.is_archived)
      return { reject: 'NOT_FOUND', message: 'No scene is in play yet.' };
    const already = await tx.query(
      `SELECT 1 FROM tokens WHERE campaign_id = $1 AND scene_id = $2 AND actor_id = $3 LIMIT 1`,
      [cmd.campaignId, scene.id, actor.id],
    );
    if (already.rowCount) {
      return { reject: 'VALIDATION_FAILED', message: `${actor.name} is already on the map.` };
    }
    const layer = await layerFor(tx, scene.id, 'tokens');
    if (!layer) return { reject: 'VALIDATION_FAILED', message: 'That layer does not exist.' };
    if (layer.is_locked) return LAYER_LOCKED;
    const cells = SIZE_CELLS[actor.size ?? ''] ?? 1;
    const f = { width: cells, height: cells };
    // Unless the player chose a square: the free squares nearest the hero start spot.
    const start =
      cmd.payload.position ??
      startPosition(scene, 'heroes', cells, await tokensOnScene(tx, cmd.campaignId, scene.id));
    const pos = place(scene, start, f);
    if (rejected(pos)) return pos;
    const id = (
      await tx.query<{ id: string }>(
        // The figure chosen for this character's latest token comes along to the new scene.
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y,
                             width_cells, height_cells, visibility, render_settings)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'party',
                 COALESCE((SELECT jsonb_build_object('modelId', p.render_settings->'modelId')
                             FROM tokens p
                            WHERE p.campaign_id = $1 AND p.actor_id = $4
                              AND p.render_settings ? 'modelId'
                            ORDER BY p.updated_at DESC LIMIT 1), '{}'::jsonb))
         RETURNING id`,
        [cmd.campaignId, scene.id, layer.id, actor.id, actor.name, pos.x, pos.y, cells, cells],
      )
    ).rows[0]?.id;
    const after = id ? await readToken(tx, cmd.campaignId, id) : null;
    if (!after) throw new Error('token insert not readable');
    return {
      event: {
        sceneId: scene.id,
        audience: after.layer_party && after.visibility === 'party' ? 'party' : 'dm',
        payload: { tokenId: after.id, after },
      },
      data: { sceneId: scene.id, before: null, after },
      resourceVersion: Number(after.version),
    };
  },
};

export const tokenMove: CommandSpec<TokenMoveCommand, TokenChange> = {
  type: 'token.move',
  eventType: 'token.moved',
  allowed: moversAndManagers,
  denied: {
    message: 'You cannot move tokens in this campaign.',
    targetType: 'token',
    targetId: (c) => c.payload.tokenId,
  },
  async execute({ tx, cmd, access, state }) {
    const t = await lockForCaller(
      tx,
      access,
      cmd.campaignId,
      cmd.payload.tokenId,
      state.activeSceneId,
    );
    if (rejected(t)) return t;
    const locked = unlocked(t);
    if (locked) return locked;
    if (!controls(access, t)) {
      return { reject: 'FORBIDDEN', message: 'You can only move your own unlocked token.' };
    }
    if (!versionMatches(t.version, cmd.expectedVersion)) return STALE;
    const scene = await readScene(tx, cmd.campaignId, t.scene_id);
    if (!scene) return NOT_FOUND;
    const pos = place(scene, cmd.payload.position, footprint(t));
    if (rejected(pos)) return pos;
    const spent = await spendMovement(
      tx,
      cmd.campaignId,
      t,
      pos,
      Number(scene.grid_units_per_cell) || 5,
      isManagerView(access),
    );
    if (spent && 'reject' in spent) return spent;
    await tx.query(
      `UPDATE tokens SET position_x = $2, position_y = $3, version = version + 1, updated_at = now()
        WHERE id = $1`,
      [t.id, pos.x, pos.y],
    );
    const after = await readToken(tx, cmd.campaignId, t.id);
    return {
      event: {
        sceneId: t.scene_id,
        audience: memberMaySee(t, t.layer_party) ? 'party' : 'dm',
        payload: {
          tokenId: t.id,
          from: { x: Number(t.position_x), y: Number(t.position_y) },
          to: pos,
        },
      },
      data: {
        sceneId: t.scene_id,
        before: t,
        after,
        combat: spent ? await loadCombat(tx, cmd.campaignId) : null,
      },
      resourceVersion: Number(t.version) + 1,
    };
  },
};

/**
 * Movement in combat (owner requests 2026-11-18 / 2026-11-20): a creature moves no further
 * than its speed (doubled by Dash) on its turn. Each square counts as one grid unit (5 ft),
 * diagonals too (SRD 5.2.1).
 * - A player's character: only on its own turn, within its speed. The DM moves it freely.
 * - The DM's creature: on its own turn, within its SRD walking speed; at any other time the
 *   DM places it freely (forced movement, setting up). Creatures without a known walking
 *   speed move freely.
 * Outside combat, movement is free. Returns null when no combat rules apply.
 */
async function spendMovement(
  tx: pg.PoolClient,
  campaignId: string,
  t: { id: string; actor_id: string | null; position_x: string; position_y: string },
  to: Point,
  unitsPerCell: number,
  manager: boolean,
): Promise<Rejection | { ok: true } | null> {
  const c = (
    await tx.query<{
      id: string;
      active: boolean;
      movement_used: number;
      dashed: boolean;
      speed: string | null;
      kind: string | null;
      name: string;
      stat_block: string | null;
    }>(
      `SELECT c.id, e.active_combatant_id = c.id AS active, c.movement_used, c.dashed,
              a.speed->>'walk' AS speed, a.kind, c.name, c.stat_block
         FROM combat_encounters e
         JOIN combatants c ON c.encounter_id = e.id
         LEFT JOIN actors a ON a.id = c.actor_id
        WHERE e.campaign_id = $1 AND (c.token_id = $2 OR ($3::uuid IS NOT NULL AND c.actor_id = $3))
        ORDER BY (c.token_id = $2) DESC
        LIMIT 1
          FOR UPDATE OF c`,
      [campaignId, t.id, t.actor_id],
    )
  ).rows[0];
  if (!c) return null;
  let speedFt: number;
  if (c.kind === 'pc') {
    if (manager) return null;
    if (!c.active) {
      return {
        reject: 'FORBIDDEN',
        message: 'It is not your turn yet: you can move on your turn.',
      };
    }
    speedFt = Number(c.speed) || 30;
  } else {
    if (!c.active) return null;
    speedFt = creatureSpeedFt(monsterForCombatant(c.stat_block ?? c.name));
  }
  const cells = Math.max(
    Math.abs(Math.round(to.x - Number(t.position_x))),
    Math.abs(Math.round(to.y - Number(t.position_y))),
  );
  const feet = Math.round(cells * unitsPerCell);
  const budget = speedFt * (c.dashed ? 2 : 1);
  const left = budget - c.movement_used;
  if (feet > left) {
    return {
      reject: 'VALIDATION_FAILED',
      message: `That is ${feet} ft, and ${c.kind === 'pc' ? 'you have' : `${c.name} has`} ${Math.max(0, left)} ft of movement left this turn${c.dashed ? '' : ' (Dash doubles it)'}.`,
    };
  }
  await tx.query(`UPDATE combatants SET movement_used = movement_used + $2 WHERE id = $1`, [
    c.id,
    feet,
  ]);
  return { ok: true };
}

const OWNER_FIELDS = new Set<keyof TokenChanges>(['rotation', 'modelId']);

/**
 * May this caller give a token this 3D figure? Any library model for the DM side; players
 * only hero figures (monsters and bosses are the DM's). Unknown ids are refused.
 */
function modelProblem(modelId: string | null | undefined, manager: boolean): Rejection | null {
  if (modelId === undefined || modelId === null || modelId === NO_FIGURE) return null;
  const category = TOKEN_MODEL_CATALOG[modelId];
  if (!category)
    return { reject: 'VALIDATION_FAILED', message: 'That figure is not in the library.' };
  if (!manager && category !== 'hero') {
    return { reject: 'FORBIDDEN', message: 'Players can choose hero figures only.' };
  }
  return null;
}

export const tokenUpdate: CommandSpec<TokenUpdateCommand, TokenChange> = {
  type: 'token.update',
  eventType: 'token.updated',
  allowed: moversAndManagers,
  denied: {
    message: 'You cannot change tokens in this campaign.',
    targetType: 'token',
    targetId: (c) => c.payload.tokenId,
  },
  async execute({ tx, cmd, access, state }) {
    const t = await lockForCaller(
      tx,
      access,
      cmd.campaignId,
      cmd.payload.tokenId,
      state.activeSceneId,
    );
    if (rejected(t)) return t;
    const locked = unlocked(t);
    if (locked) return locked;
    const ch = cmd.payload.changes;
    const fields = (Object.keys(ch) as (keyof TokenChanges)[]).filter((k) => ch[k] !== undefined);
    const manager = isManagerView(access);
    if (!manager && (!controls(access, t) || fields.some((f) => !OWNER_FIELDS.has(f)))) {
      return {
        reject: 'FORBIDDEN',
        message: 'You can only turn your own unlocked token or change its figure.',
      };
    }
    const badModel = modelProblem(ch.modelId, manager);
    if (badModel) return badModel;
    if (!versionMatches(t.version, cmd.expectedVersion)) return STALE;

    let layerId = t.layer_id;
    if (ch.layer !== undefined && ch.layer !== t.layer_key) {
      const layer = await layerFor(tx, t.scene_id, ch.layer);
      if (!layer) return { reject: 'VALIDATION_FAILED', message: 'That layer cannot hold tokens.' };
      if (layer.is_locked) return LAYER_LOCKED;
      layerId = layer.id;
    }
    if (ch.actorId && !(await actorOk(tx, cmd.campaignId, ch.actorId))) {
      return { reject: 'VALIDATION_FAILED', message: 'Choose a character from this campaign.' };
    }
    // A new size re-snaps the centre (odd/even footprints snap differently) and re-checks bounds.
    let pos: Point = { x: Number(t.position_x), y: Number(t.position_y) };
    const size = ch.size ?? footprint(t);
    if (ch.size) {
      const scene = await readScene(tx, cmd.campaignId, t.scene_id);
      if (!scene) return NOT_FOUND;
      const placed = place(scene, pos, size);
      if (rejected(placed)) return placed;
      pos = placed;
    }
    await tx.query(
      `UPDATE tokens
          SET label = $2, rotation_degrees = $3, width_cells = $4, height_cells = $5,
              position_x = $6, position_y = $7, visibility = $8, layer_id = $9,
              actor_id = $10, is_locked = $11, version = version + 1, updated_at = now(),
              render_settings = (CASE
                WHEN NOT $12::boolean THEN render_settings
                WHEN $13::text IS NULL THEN render_settings - 'modelId'
                ELSE jsonb_set(render_settings, '{modelId}', to_jsonb($13::text)) END)
                || CASE WHEN $14::boolean IS NULL THEN '{}'::jsonb
                        ELSE jsonb_build_object('down', $14::boolean) END
        WHERE id = $1`,
      [
        t.id,
        ch.label ?? t.label,
        ch.rotation !== undefined ? normRotation(ch.rotation) : Number(t.rotation_degrees),
        size.width,
        size.height,
        pos.x,
        pos.y,
        ch.visibility ?? t.visibility,
        layerId,
        ch.actorId !== undefined ? ch.actorId : t.actor_id,
        ch.isLocked ?? t.is_locked,
        ch.modelId !== undefined,
        ch.modelId ?? null,
        ch.down ?? null,
      ],
    );
    const after = await readToken(tx, cmd.campaignId, t.id);
    const publicBefore = memberMaySee(t, t.layer_party);
    const publicAfter = after ? memberMaySee(after, after.layer_party) : false;
    return {
      event: {
        sceneId: t.scene_id,
        audience: publicBefore || publicAfter ? 'party' : 'dm',
        payload: { tokenId: t.id, fields },
      },
      data: { sceneId: t.scene_id, before: t, after },
      resourceVersion: Number(t.version) + 1,
    };
  },
};

export const tokenDelete: CommandSpec<TokenDeleteCommand, TokenChange> = {
  type: 'token.delete',
  eventType: 'token.deleted',
  allowed: managersOnly,
  denied: {
    message: 'Only the DM can remove tokens.',
    targetType: 'token',
    targetId: (c) => c.payload.tokenId,
  },
  async execute({ tx, cmd, access, state }) {
    const t = await lockForCaller(
      tx,
      access,
      cmd.campaignId,
      cmd.payload.tokenId,
      state.activeSceneId,
    );
    if (rejected(t)) return t;
    const locked = unlocked(t);
    if (locked) return locked;
    if (!versionMatches(t.version, cmd.expectedVersion)) return STALE;
    await tx.query(`DELETE FROM tokens WHERE id = $1`, [t.id]);
    return {
      event: {
        sceneId: t.scene_id,
        audience: memberMaySee(t, t.layer_party) ? 'party' : 'dm',
        payload: { tokenId: t.id, label: t.label },
      },
      data: { sceneId: t.scene_id, before: t, after: null },
    };
  },
};

/** For the ephemeral drag preview: may this person preview this token, and who may see it? */
export type PreviewTarget = { sceneId: string; memberVisible: boolean };

export async function previewTarget(
  pool: pg.Pool,
  access: CampaignAccess,
  campaignId: string,
  tokenId: string,
): Promise<PreviewTarget | null> {
  const c = await pool.connect();
  try {
    const t = (await c.query<TokenState>(TOKEN_STATE_SQL, [tokenId, campaignId])).rows[0];
    if (!t || !controls(access, t)) return null;
    const active = (
      await c.query<{ active_scene_id: string | null }>(
        `SELECT active_scene_id FROM campaign_state WHERE campaign_id = $1`,
        [campaignId],
      )
    ).rows[0]?.active_scene_id;
    // Previews of a token under fog never reach players (MVP-4).
    const memberVisible = memberMaySee(t, t.layer_party) && !t.fogged && t.scene_id === active;
    if (!isManagerView(access) && !memberVisible) return null;
    return { sceneId: t.scene_id, memberVisible };
  } finally {
    c.release();
  }
}
