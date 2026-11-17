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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { profiles } from './core';

/**
 * Phase 2 part 1 (milestone M2) — DATABASE_SCHEMA.md §3.7, §4.1–§4.3, §4.5 and Contract
 * Amendment Set 2 (ADR-043 upload intents, ADR-044 simple scene_objects, ADR-045
 * game_sessions table). T2.24.
 *
 * Every campaign-scoped child is tied to its campaign with COMPOSITE foreign keys
 * (`(child_ref, campaign_id) → parent(id, campaign_id)`), so the database itself refuses
 * a scene whose background belongs to another campaign, an object on another scene's
 * layer, etc. Deletes are RESTRICT everywhere: scenes are archived and assets
 * soft-deleted, never cascaded away.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const ASSET_KIND_VALUES = ['map', 'token', 'portrait', 'handout', 'prop', 'other'] as const;

/** Tabletop game sessions — the TABLE only in Phase 2 (ADR-045); workflow is Phase 4. */
export const gameSessions = pgTable(
  'game_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    sessionNumber: integer('session_number'),
    title: text('title').notNull(),
    status: text('status').notNull().default('planned'),
    startedAt: ts('started_at'),
    endedAt: ts('ended_at'),
    summary: text('summary').notNull().default(''),
    dmPrivateNotes: jsonb('dm_private_notes')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdByProfileId: uuid('created_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('game_sessions_id_campaign_unique').on(t.id, t.campaignId),
    check('game_sessions_status', sql`${t.status} IN ('planned', 'live', 'ended')`),
    check(
      'game_sessions_number_positive',
      sql`${t.sessionNumber} IS NULL OR ${t.sessionNumber} > 0`,
    ),
    check('game_sessions_title_length', sql`length(${t.title}) BETWEEN 1 AND 200`),
    uniqueIndex('game_sessions_number_idx')
      .on(t.campaignId, t.sessionNumber)
      .where(sql`${t.sessionNumber} IS NOT NULL`),
    index('game_sessions_recent_idx').on(t.campaignId, t.startedAt.desc()),
  ],
);

/** Private uploaded files (map, token, portrait, handout, prop). Never a signed URL. */
export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    uploadedByProfileId: uuid('uploaded_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    bucket: text('bucket').notNull(),
    objectKey: text('object_key').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    checksumSha256: text('checksum_sha256'),
    imageWidth: integer('image_width'),
    imageHeight: integer('image_height'),
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: ts('created_at').notNull().defaultNow(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    unique('assets_id_campaign_unique').on(t.id, t.campaignId),
    check(
      'assets_kind',
      sql`${t.kind} IN ('map', 'token', 'portrait', 'handout', 'prop', 'other')`,
    ),
    check(
      'assets_mime',
      sql`${t.mimeType} IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')`,
    ),
    check('assets_byte_size', sql`${t.byteSize} > 0`),
    check(
      'assets_checksum_format',
      sql`${t.checksumSha256} IS NULL OR ${t.checksumSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'assets_dimensions',
      sql`(${t.imageWidth} IS NULL OR ${t.imageWidth} > 0) AND (${t.imageHeight} IS NULL OR ${t.imageHeight} > 0)`,
    ),
    // The opaque key always lives under this asset's OWN campaign (ASSET_STORAGE §6).
    check(
      'assets_key_in_campaign',
      sql`${t.objectKey} LIKE 'campaigns/' || ${t.campaignId}::text || '/%'`,
    ),
    index('assets_campaign_kind_idx').on(t.campaignId, t.kind),
  ],
);

/** Pending uploads (ADR-043, ASSET_STORAGE §7.3): intent → private upload → confirm. */
export const assetUploadIntents = pgTable(
  'asset_upload_intents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    createdByProfileId: uuid('created_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    /** e.g. { "type": "sceneBackground", "sceneId": "…" } — validated by the API. */
    intendedUse: jsonb('intended_use').notNull(),
    kind: text('kind').notNull(),
    objectKey: text('object_key').notNull().unique(),
    declaredMimeType: text('declared_mime_type').notNull(),
    declaredByteSize: bigint('declared_byte_size', { mode: 'number' }).notNull(),
    declaredSha256: text('declared_sha256'),
    status: text('status').notNull().default('pending'),
    idempotencyKey: uuid('idempotency_key').notNull(),
    expiresAt: ts('expires_at').notNull(),
    confirmedAssetId: uuid('confirmed_asset_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'asset_upload_intents_asset_same_campaign_fk',
      columns: [t.confirmedAssetId, t.campaignId],
      foreignColumns: [assets.id, assets.campaignId],
    }).onDelete('restrict'),
    unique('asset_upload_intents_idempotency_unique').on(t.createdByProfileId, t.idempotencyKey),
    check(
      'asset_upload_intents_kind',
      sql`${t.kind} IN ('map', 'token', 'portrait', 'handout', 'prop', 'other')`,
    ),
    check(
      'asset_upload_intents_mime',
      sql`${t.declaredMimeType} IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')`,
    ),
    check('asset_upload_intents_size', sql`${t.declaredByteSize} > 0`),
    check(
      'asset_upload_intents_sha_format',
      sql`${t.declaredSha256} IS NULL OR ${t.declaredSha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'asset_upload_intents_status',
      sql`${t.status} IN ('pending', 'confirmed', 'expired', 'failed', 'cancelled')`,
    ),
    // "confirmed" ⇔ points at exactly the asset it produced.
    check(
      'asset_upload_intents_confirmed_asset',
      sql`(${t.status} = 'confirmed') = (${t.confirmedAssetId} IS NOT NULL)`,
    ),
    check(
      'asset_upload_intents_key_in_campaign',
      sql`${t.objectKey} LIKE 'campaigns/' || ${t.campaignId}::text || '/%'`,
    ),
    check('asset_upload_intents_use_is_object', sql`jsonb_typeof(${t.intendedUse}) = 'object'`),
    index('asset_upload_intents_expiry_idx').on(t.status, t.expiresAt),
  ],
);

/** Maps/scenes (§4.2). Square grids in Phase 2; hex columns exist but the API rejects hex until Phase 5. */
export const scenes = pgTable(
  'scenes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    backgroundAssetId: uuid('background_asset_id'),
    gridType: text('grid_type').notNull().default('square'),
    hexOrientation: text('hex_orientation'),
    gridCellPx: numeric('grid_cell_px', { precision: 12, scale: 4 }).notNull().default('50'),
    gridOffsetX: numeric('grid_offset_x', { precision: 12, scale: 4 }).notNull().default('0'),
    gridOffsetY: numeric('grid_offset_y', { precision: 12, scale: 4 }).notNull().default('0'),
    widthPx: integer('width_px').notNull(),
    heightPx: integer('height_px').notNull(),
    gridUnitsPerCell: numeric('grid_units_per_cell', { precision: 12, scale: 4 })
      .notNull()
      .default('5'),
    gridUnitLabel: text('grid_unit_label').notNull().default('ft'),
    settings: jsonb('settings')
      .notNull()
      .default(sql`'{}'::jsonb`),
    sortOrder: integer('sort_order').notNull().default(0),
    isArchived: boolean('is_archived').notNull().default(false),
    /** Fog lite (MVP-4): when on, only `fog_reveals` rectangles (grid cells) are uncovered. */
    fogEnabled: boolean('fog_enabled').notNull().default(false),
    fogReveals: jsonb('fog_reveals')
      .notNull()
      .default(sql`'[]'::jsonb`),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('scenes_id_campaign_unique').on(t.id, t.campaignId),
    foreignKey({
      name: 'scenes_background_same_campaign_fk',
      columns: [t.backgroundAssetId, t.campaignId],
      foreignColumns: [assets.id, assets.campaignId],
    }).onDelete('restrict'),
    check('scenes_name_length', sql`length(${t.name}) BETWEEN 1 AND 120`),
    check('scenes_grid_type', sql`${t.gridType} IN ('square', 'hex')`),
    // Orientation exists exactly when the grid is hex.
    check(
      'scenes_hex_orientation',
      sql`(${t.gridType} = 'hex') = (${t.hexOrientation} IS NOT NULL) AND (${t.hexOrientation} IS NULL OR ${t.hexOrientation} IN ('pointy', 'flat'))`,
    ),
    check('scenes_grid_cell', sql`${t.gridCellPx} > 0`),
    check('scenes_size', sql`${t.widthPx} > 0 AND ${t.heightPx} > 0`),
    check('scenes_units_per_cell', sql`${t.gridUnitsPerCell} > 0`),
    check('scenes_unit_label', sql`length(${t.gridUnitLabel}) BETWEEN 1 AND 16`),
    check('scenes_version_nonnegative', sql`${t.version} >= 0`),
    index('scenes_campaign_idx').on(t.campaignId, t.sortOrder),
  ],
);

/** Scene layers (§4.3). `gm` is the DM-only layer; never sent to players. */
export const sceneLayers = pgTable(
  'scene_layers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Present so tokens/objects can be tied to the SAME campaign and scene by composite FK.
    campaignId: uuid('campaign_id').notNull(),
    sceneId: uuid('scene_id').notNull(),
    layerKey: text('layer_key').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    defaultVisibility: text('default_visibility').notNull().default('party'),
    isLocked: boolean('is_locked').notNull().default(false),
    settings: jsonb('settings')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [
    foreignKey({
      name: 'scene_layers_scene_same_campaign_fk',
      columns: [t.sceneId, t.campaignId],
      foreignColumns: [scenes.id, scenes.campaignId],
    }).onDelete('restrict'),
    unique('scene_layers_scene_key_unique').on(t.sceneId, t.layerKey),
    unique('scene_layers_id_scene_unique').on(t.id, t.sceneId),
    check('scene_layers_key_format', sql`${t.layerKey} ~ '^[a-z][a-z0-9_]{0,31}$'`),
    check('scene_layers_visibility', sql`${t.defaultVisibility} IN ('party', 'dm')`),
    // The DM-only layer can never default to party visibility.
    check('scene_layers_gm_is_dm', sql`${t.layerKey} <> 'gm' OR ${t.defaultVisibility} = 'dm'`),
  ],
);

/** Simple placed objects (ADR-044); walls/lights/etc. extend this in Phase 5. */
export const sceneObjects = pgTable(
  'scene_objects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id').notNull(),
    sceneId: uuid('scene_id').notNull(),
    layerId: uuid('layer_id').notNull(),
    assetId: uuid('asset_id'),
    kind: text('kind').notNull(),
    /** { x, y, width, height, rotationDegrees } in grid units (ADR-047 conventions). */
    transform: jsonb('transform').notNull(),
    properties: jsonb('properties')
      .notNull()
      .default(sql`'{}'::jsonb`),
    visibility: text('visibility').notNull().default('party'),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'scene_objects_scene_same_campaign_fk',
      columns: [t.sceneId, t.campaignId],
      foreignColumns: [scenes.id, scenes.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'scene_objects_layer_same_scene_fk',
      columns: [t.layerId, t.sceneId],
      foreignColumns: [sceneLayers.id, sceneLayers.sceneId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'scene_objects_asset_same_campaign_fk',
      columns: [t.assetId, t.campaignId],
      foreignColumns: [assets.id, assets.campaignId],
    }).onDelete('restrict'),
    check('scene_objects_kind', sql`${t.kind} IN ('prop', 'pin', 'shape', 'text', 'drawing')`),
    check('scene_objects_visibility', sql`${t.visibility} IN ('party', 'dm')`),
    check('scene_objects_transform_is_object', sql`jsonb_typeof(${t.transform}) = 'object'`),
    check('scene_objects_version_nonnegative', sql`${t.version} >= 0`),
    index('scene_objects_scene_idx').on(t.sceneId, t.layerId),
  ],
);
