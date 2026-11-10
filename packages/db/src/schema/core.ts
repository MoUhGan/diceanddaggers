import { sql } from 'drizzle-orm';
import { check, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.js';

/**
 * Foundational game-domain tables (DATABASE_SCHEMA.md §3.1, §3.2, §9 — milestone M0).
 * Domain IDs are UUIDs; timestamps are timestamptz (UTC).
 */

/** VTT profile. Global per account; campaign roles live in campaign_members (Phase 1). */
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Better Auth generates text user IDs (verified from its 1.7.16 schema), so this is
    // text with a real FK. RESTRICT: deleting an account must go through a reviewed
    // data-lifecycle flow, never silently orphan or cascade game data.
    authUserId: text('auth_user_id')
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    displayName: text('display_name').notNull(),
    // avatar_asset_id is added with the `assets` table in Phase 2 (FK needs its target).
    preferences: jsonb('preferences')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('profiles_display_name_length', sql`length(${t.displayName}) BETWEEN 1 AND 80`)],
);

/** Versioned rules packs. Campaigns may use NULL (freeform) until an edition is chosen. */
export const rulesets = pgTable('rulesets', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  editionTag: text('edition_tag').notNull(),
  version: text('version').notNull(),
  attribution: text('attribution'),
  licenseUri: text('license_uri'),
  settingsSchema: jsonb('settings_schema')
    .notNull()
    .default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
