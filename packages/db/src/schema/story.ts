import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { profiles } from './core';

/**
 * The DM's campaign story (owner request 2026-11-17): one validated JSON document per
 * campaign (shape: `StoryDoc` in @vtt/shared). DM-only — never sent to players.
 * `version` guards concurrent edits (If-Match).
 */
export const campaignStories = pgTable(
  'campaign_stories',
  {
    campaignId: uuid('campaign_id')
      .primaryKey()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    story: jsonb('story').notNull(),
    version: bigint('version', { mode: 'number' }).notNull().default(1),
    updatedByProfileId: uuid('updated_by_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('campaign_stories_story_is_object', sql`jsonb_typeof(${t.story}) = 'object'`),
    check('campaign_stories_version', sql`${t.version} >= 1`),
  ],
);

/**
 * Story cards (owner request 2026-12-02): a chapter title or a piece of narration the DM sends
 * to every screen at the table. Only what the DM typed or reviewed is stored here.
 */
export const storyCards = pgTable(
  'story_cards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    /** chapter | narration */
    kind: text('kind').notNull(),
    title: text('title').notNull().default(''),
    text: text('text').notNull().default(''),
    createdByProfileId: uuid('created_by_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('story_cards_kind', sql`${t.kind} IN ('chapter', 'narration')`),
    check('story_cards_title_length', sql`length(${t.title}) <= 160`),
    check('story_cards_text_length', sql`length(${t.text}) <= 4000`),
    index('story_cards_campaign_idx').on(t.campaignId, t.createdAt),
  ],
);

/** Who has closed which story card (so it shows once per person, on any device). */
export const storyCardSeen = pgTable(
  'story_card_seen',
  {
    cardId: uuid('card_id')
      .notNull()
      .references(() => storyCards.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.profileId] })],
);
