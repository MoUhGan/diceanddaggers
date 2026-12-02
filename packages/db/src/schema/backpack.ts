import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { actors } from './characters';
import { profiles } from './core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * The backpack (owner request 2026-11-22; DATABASE_SCHEMA.md §5.1 `actor_items`, T3.05).
 * One row per item stack a character carries: armour, weapons, magic items, gear, treasure.
 * Owned by the actor (deleting the character deletes its backpack). The owner and the DM
 * side may change it; nobody else reads it.
 */
export const actorItems = pgTable(
  'actor_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => actors.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** weapon | armor | shield | magic | potion | gear | tool | ammo | treasure | other */
    kind: text('kind').notNull().default('gear'),
    quantity: integer('quantity').notNull().default(1),
    /** Pounds per item (optional). */
    weightLb: numeric('weight_lb', { precision: 8, scale: 2 }),
    /** Value per item in copper pieces (optional). */
    valueCp: bigint('value_cp', { mode: 'number' }),
    equipped: boolean('equipped').notNull().default(false),
    /** A magic item bonded to the character (at most 3, enforced by the API). */
    attuned: boolean('attuned').notNull().default(false),
    notes: text('notes').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('actor_items_name_length', sql`length(${t.name}) BETWEEN 1 AND 120`),
    check(
      'actor_items_kind',
      sql`${t.kind} IN ('weapon','armor','shield','magic','potion','gear','tool','ammo','treasure','other')`,
    ),
    check('actor_items_quantity', sql`${t.quantity} BETWEEN 0 AND 9999`),
    check('actor_items_weight', sql`${t.weightLb} IS NULL OR ${t.weightLb} >= 0`),
    check('actor_items_value', sql`${t.valueCp} IS NULL OR ${t.valueCp} >= 0`),
    check('actor_items_notes_length', sql`length(${t.notes}) <= 2000`),
    index('actor_items_actor_idx').on(t.actorId, t.sortOrder),
  ],
);

/**
 * A character's coins by denomination (CP / SP / EP / GP / PP), never negative.
 * `seeded_at`: the builder's starting gear and gold were copied into the backpack once.
 */
export const actorPurses = pgTable(
  'actor_purses',
  {
    actorId: uuid('actor_id')
      .primaryKey()
      .references(() => actors.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    cp: bigint('cp', { mode: 'number' }).notNull().default(0),
    sp: bigint('sp', { mode: 'number' }).notNull().default(0),
    ep: bigint('ep', { mode: 'number' }).notNull().default(0),
    gp: bigint('gp', { mode: 'number' }).notNull().default(0),
    pp: bigint('pp', { mode: 'number' }).notNull().default(0),
    seededAt: ts('seeded_at'),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'actor_purses_not_negative',
      sql`${t.cp} >= 0 AND ${t.sp} >= 0 AND ${t.ep} >= 0 AND ${t.gp} >= 0 AND ${t.pp} >= 0`,
    ),
  ],
);

/**
 * A player's magic item wishes for their character (owner request 2026-11-22): up to three,
 * each an SRD magic item (by id) or the player's own idea, with why the character wants it.
 * Owner and DM side only; the DM marks each one planned or not this campaign. With the DM's
 * say-so the AI story builder uses them for each hero's magic item.
 */
export const characterWishes = pgTable(
  'character_wishes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => actors.id, { onDelete: 'cascade' }),
    /** An SRD magic item id, or null for the player's own idea. */
    srdItemId: text('srd_item_id'),
    /** The item's name, or the player's idea ("something to help me sneak"). */
    wish: text('wish').notNull(),
    reason: text('reason').notNull().default(''),
    /** new | planned | declined (the DM's call). */
    status: text('status').notNull().default('new'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('character_wishes_wish_length', sql`length(${t.wish}) BETWEEN 1 AND 200`),
    check('character_wishes_reason_length', sql`length(${t.reason}) <= 500`),
    check('character_wishes_status', sql`${t.status} IN ('new', 'planned', 'declined')`),
    check(
      'character_wishes_srd_id',
      sql`${t.srdItemId} IS NULL OR ${t.srdItemId} ~ '^[a-z0-9-]{1,80}$'`,
    ),
    index('character_wishes_actor_idx').on(t.actorId, t.sortOrder),
    index('character_wishes_campaign_idx').on(t.campaignId),
  ],
);

/**
 * "The DM gave you …" (owner request 2026-12-02): one row per gift to a player's character,
 * for the pop-up on that player's screen. Only the profile it is for reads it; it stays until
 * they close the pop-up, so a player who was away still sees it when they come back.
 */
export const lootNotices = pgTable(
  'loot_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => actors.id, { onDelete: 'cascade' }),
    /** The player who owns the character (at the time of the gift). */
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    /** What was given, e.g. "+1 Longsword and 50 GP". */
    text: text('text').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    seenAt: ts('seen_at'),
  },
  (t) => [
    check('loot_notices_text_length', sql`length(${t.text}) BETWEEN 1 AND 500`),
    index('loot_notices_unseen_idx').on(t.profileId, t.campaignId, t.createdAt),
  ],
);
