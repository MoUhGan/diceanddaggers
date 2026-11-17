import { sql } from 'drizzle-orm';
import { bigint, check, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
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
