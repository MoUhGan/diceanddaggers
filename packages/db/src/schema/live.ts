import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { actors } from './characters';
import { profiles } from './core';
import { assets, gameSessions, sceneLayers, scenes } from './scenes';

/**
 * Live play tables — DATABASE_SCHEMA.md §4.4 (tokens) and §6.4 (events, receipts,
 * snapshots). T2.29.
 *
 * Token positions are grid-unit CENTERS (ADR-047). A token's scene, layer, actor and image
 * all belong to its campaign — and its layer to its scene — by composite foreign keys.
 *
 * Invariant (§6.4): a successful live command changes its domain rows, increments
 * `campaign_state.state_version`, appends ONE `game_events` row and ONE `command_receipts`
 * row in a single transaction. Events and snapshots may contain secrets and are never sent
 * raw to players; they are projected per viewer first.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const tokens = pgTable(
  'tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    sceneId: uuid('scene_id').notNull(),
    layerId: uuid('layer_id').notNull(),
    actorId: uuid('actor_id'),
    imageAssetId: uuid('image_asset_id'),
    label: text('label').notNull().default(''),
    positionX: numeric('position_x', { precision: 12, scale: 4 }).notNull().default('0.5'),
    positionY: numeric('position_y', { precision: 12, scale: 4 }).notNull().default('0.5'),
    gridQ: integer('grid_q'),
    gridR: integer('grid_r'),
    widthCells: numeric('width_cells', { precision: 10, scale: 3 }).notNull().default('1'),
    heightCells: numeric('height_cells', { precision: 10, scale: 3 }).notNull().default('1'),
    rotationDegrees: numeric('rotation_degrees', { precision: 10, scale: 3 })
      .notNull()
      .default('0'),
    visibility: text('visibility').notNull().default('party'),
    visionSettings: jsonb('vision_settings')
      .notNull()
      .default(sql`'{}'::jsonb`),
    statusMarkers: jsonb('status_markers')
      .notNull()
      .default(sql`'[]'::jsonb`),
    renderSettings: jsonb('render_settings')
      .notNull()
      .default(sql`'{}'::jsonb`),
    isLocked: boolean('is_locked').notNull().default(false),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'tokens_scene_same_campaign_fk',
      columns: [t.sceneId, t.campaignId],
      foreignColumns: [scenes.id, scenes.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'tokens_layer_same_scene_fk',
      columns: [t.layerId, t.sceneId],
      foreignColumns: [sceneLayers.id, sceneLayers.sceneId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'tokens_actor_same_campaign_fk',
      columns: [t.actorId, t.campaignId],
      foreignColumns: [actors.id, actors.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'tokens_image_same_campaign_fk',
      columns: [t.imageAssetId, t.campaignId],
      foreignColumns: [assets.id, assets.campaignId],
    }).onDelete('restrict'),
    check('tokens_label_length', sql`length(${t.label}) <= 120`),
    // Sizes match @vtt/game-engine TOKEN_SIZES (½, 1, 2, 3, 4 cells).
    check(
      'tokens_size',
      sql`${t.widthCells} IN (0.5, 1, 2, 3, 4) AND ${t.heightCells} IN (0.5, 1, 2, 3, 4)`,
    ),
    check('tokens_rotation', sql`${t.rotationDegrees} >= 0 AND ${t.rotationDegrees} < 360`),
    check('tokens_visibility', sql`${t.visibility} IN ('party', 'dm', 'conditional')`),
    check('tokens_version_nonnegative', sql`${t.version} >= 0`),
    check('tokens_markers_is_array', sql`jsonb_typeof(${t.statusMarkers}) = 'array'`),
    index('tokens_scene_idx').on(t.sceneId),
    index('tokens_actor_idx').on(t.campaignId, t.actorId),
  ],
);

/** Ordered history of committed live changes (one row per state version). */
export const gameEvents = pgTable(
  'game_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    stateVersion: bigint('state_version', { mode: 'number' }).notNull(),
    gameSessionId: uuid('game_session_id'),
    sceneId: uuid('scene_id'),
    actorProfileId: uuid('actor_profile_id').references(() => profiles.id, {
      onDelete: 'restrict',
    }),
    eventType: text('event_type').notNull(),
    audience: text('audience').notNull().default('party'),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('game_events_campaign_version_unique').on(t.campaignId, t.stateVersion),
    foreignKey({
      name: 'game_events_session_same_campaign_fk',
      columns: [t.gameSessionId, t.campaignId],
      foreignColumns: [gameSessions.id, gameSessions.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'game_events_scene_same_campaign_fk',
      columns: [t.sceneId, t.campaignId],
      foreignColumns: [scenes.id, scenes.campaignId],
    }).onDelete('restrict'),
    check('game_events_version_positive', sql`${t.stateVersion} > 0`),
    check('game_events_type_format', sql`${t.eventType} ~ '^[a-z_]+(\\.[a-z_]+)+$'`),
    check('game_events_audience', sql`${t.audience} IN ('party', 'dm', 'owner', 'custom')`),
    check('game_events_payload_is_object', sql`jsonb_typeof(${t.payload}) = 'object'`),
    index('game_events_recent_idx').on(t.campaignId, t.createdAt.desc()),
  ],
);

/**
 * Exactly-once results for live commands: one row per (campaign, person, command id).
 * A retried command with the same id gets the stored result instead of running again.
 */
export const commandReceipts = pgTable(
  'command_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    submittedByProfileId: uuid('submitted_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    commandId: uuid('command_id').notNull(),
    commandType: text('command_type').notNull(),
    resultStatus: text('result_status').notNull(),
    resultPayload: jsonb('result_payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    committedStateVersion: bigint('committed_state_version', { mode: 'number' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('command_receipts_command_unique').on(t.campaignId, t.submittedByProfileId, t.commandId),
    check('command_receipts_type_format', sql`${t.commandType} ~ '^[a-z_]+(\\.[a-z_]+)+$'`),
    check('command_receipts_status', sql`${t.resultStatus} IN ('applied', 'rejected')`),
    // Applied ⇔ it committed a state version.
    check(
      'command_receipts_applied_version',
      sql`(${t.resultStatus} = 'applied') = (${t.committedStateVersion} IS NOT NULL)`,
    ),
    check(
      'command_receipts_version_positive',
      sql`${t.committedStateVersion} IS NULL OR ${t.committedStateVersion} > 0`,
    ),
    index('command_receipts_recent_idx').on(t.campaignId, t.createdAt.desc()),
  ],
);

/** Internal canonical snapshots for fast resume. Never sent raw to any client. */
export const gameSnapshots = pgTable(
  'game_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    stateVersion: bigint('state_version', { mode: 'number' }).notNull(),
    snapshotSchemaVersion: integer('snapshot_schema_version').notNull(),
    snapshotData: jsonb('snapshot_data').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('game_snapshots_campaign_version_unique').on(t.campaignId, t.stateVersion),
    check(
      'game_snapshots_version',
      sql`${t.stateVersion} >= 0 AND ${t.snapshotSchemaVersion} >= 1`,
    ),
    check('game_snapshots_data_is_object', sql`jsonb_typeof(${t.snapshotData}) = 'object'`),
    index('game_snapshots_latest_idx').on(t.campaignId, t.stateVersion.desc()),
  ],
);
