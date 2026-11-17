import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { profiles, rulesets } from './core';
import { assets } from './scenes';

/**
 * Actors (minimal) and character reviews — DATABASE_SCHEMA.md §4.4, Contract Amendment
 * Set 2 (ADR-041 lifecycle, ADR-042 server-only readiness). T2.29.
 *
 * `creation_status`, `creation_profile` and `submitted_revision` are written ONLY by the
 * submit/review services; they are never accepted from PATCH bodies or socket payloads.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const CREATION_STATUSES = [
  'draft',
  'ready',
  'pending_review',
  'approved',
  'changes_requested',
  'rejected',
  'retired',
] as const;

export const actors = pgTable(
  'actors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    ownerProfileId: uuid('owner_profile_id').references(() => profiles.id, {
      onDelete: 'restrict',
    }),
    rulesetId: uuid('ruleset_id').references(() => rulesets.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    parentActorId: uuid('parent_actor_id'),
    name: text('name').notNull(),
    portraitAssetId: uuid('portrait_asset_id'),
    /** An uploaded PDF of the player's existing character sheet (owner + full-sheet viewers only). */
    sheetPdfAssetId: uuid('sheet_pdf_asset_id'),
    visibility: text('visibility').notNull().default('party'),
    level: integer('level'),
    /** Milestone leveling: the DM lets this character level up to here (server-only). */
    levelUpTo: integer('level_up_to'),
    experiencePoints: bigint('experience_points', { mode: 'number' }).notNull().default(0),
    hpCurrent: integer('hp_current').notNull().default(1),
    hpMax: integer('hp_max').notNull().default(1),
    tempHp: integer('temp_hp').notNull().default(0),
    armorClass: integer('armor_class'),
    speed: jsonb('speed')
      .notNull()
      .default(sql`'{}'::jsonb`),
    abilityScores: jsonb('ability_scores')
      .notNull()
      .default(sql`'{}'::jsonb`),
    skills: jsonb('skills')
      .notNull()
      .default(sql`'{}'::jsonb`),
    sheetData: jsonb('sheet_data')
      .notNull()
      .default(sql`'{}'::jsonb`),
    resourceState: jsonb('resource_state')
      .notNull()
      .default(sql`'{}'::jsonb`),
    // Server-only readiness (ADR-042). NULL for non-PCs.
    creationStatus: text('creation_status'),
    creationProfile: text('creation_profile'),
    submittedRevision: bigint('submitted_revision', { mode: 'number' }),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('actors_id_campaign_unique').on(t.id, t.campaignId),
    foreignKey({
      name: 'actors_parent_same_campaign_fk',
      columns: [t.parentActorId, t.campaignId],
      foreignColumns: [t.id, t.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'actors_portrait_same_campaign_fk',
      columns: [t.portraitAssetId, t.campaignId],
      foreignColumns: [assets.id, assets.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'actors_sheet_pdf_same_campaign_fk',
      columns: [t.sheetPdfAssetId, t.campaignId],
      foreignColumns: [assets.id, assets.campaignId],
    }).onDelete('restrict'),
    check('actors_level_up_to', sql`${t.levelUpTo} IS NULL OR (${t.levelUpTo} BETWEEN 2 AND 20)`),
    check('actors_kind', sql`${t.kind} IN ('pc', 'npc', 'monster', 'companion')`),
    check('actors_visibility', sql`${t.visibility} IN ('dm', 'party', 'owner', 'custom')`),
    check('actors_name_length', sql`length(${t.name}) BETWEEN 1 AND 120`),
    check('actors_level', sql`${t.level} IS NULL OR ${t.level} BETWEEN 1 AND 30`),
    check('actors_xp', sql`${t.experiencePoints} >= 0`),
    check('actors_hp', sql`${t.hpMax} >= 1 AND ${t.tempHp} >= 0`),
    check('actors_version_nonnegative', sql`${t.version} >= 0`),
    check(
      'actors_not_own_parent',
      sql`${t.parentActorId} IS NULL OR ${t.parentActorId} <> ${t.id}`,
    ),
    // Every PC has an owner and a lifecycle status; non-PCs have no lifecycle at all.
    check('actors_pc_owner', sql`${t.kind} <> 'pc' OR ${t.ownerProfileId} IS NOT NULL`),
    check(
      'actors_creation_status',
      sql`(${t.kind} = 'pc') = (${t.creationStatus} IS NOT NULL) AND (${t.creationStatus} IS NULL OR ${t.creationStatus} IN ('draft', 'ready', 'pending_review', 'approved', 'changes_requested', 'rejected', 'retired'))`,
    ),
    check(
      'actors_creation_profile',
      sql`${t.creationProfile} IS NULL OR ${t.creationProfile} ~ '^[a-z][a-z0-9-]{0,40}$'`,
    ),
    check(
      'actors_submitted_revision',
      sql`${t.submittedRevision} IS NULL OR ${t.submittedRevision} >= 0`,
    ),
    check('actors_sheet_is_object', sql`jsonb_typeof(${t.sheetData}) = 'object'`),
    index('actors_campaign_kind_idx').on(t.campaignId, t.kind),
    index('actors_owner_idx').on(t.campaignId, t.ownerProfileId),
  ],
);

/** Append-only DM/co-DM review decisions on a specific actor revision (ADR-042). */
export const characterReviews = pgTable(
  'character_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    actorId: uuid('actor_id').notNull(),
    actorRevision: bigint('actor_revision', { mode: 'number' }).notNull(),
    decision: text('decision').notNull(),
    reviewerProfileId: uuid('reviewer_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    note: text('note').notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'character_reviews_actor_same_campaign_fk',
      columns: [t.actorId, t.campaignId],
      foreignColumns: [actors.id, actors.campaignId],
    }).onDelete('restrict'),
    check(
      'character_reviews_decision',
      sql`${t.decision} IN ('approve', 'request_changes', 'reject')`,
    ),
    check('character_reviews_revision', sql`${t.actorRevision} >= 0`),
    check('character_reviews_note_length', sql`length(${t.note}) <= 2000`),
    index('character_reviews_actor_idx').on(t.actorId, t.createdAt.desc()),
  ],
);
