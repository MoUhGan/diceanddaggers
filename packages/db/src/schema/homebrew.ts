import { sql } from 'drizzle-orm';
import { bigint, check, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { profiles } from './core';

/**
 * Campaign homebrew (owner request 2026-11-17): the DM's custom classes and species as one
 * validated JSON document per campaign (shape: `HomebrewDoc` in @vtt/shared). Readable by
 * campaign members; edited by the DM. `version` guards concurrent edits (If-Match).
 */
export const campaignHomebrew = pgTable(
  'campaign_homebrew',
  {
    campaignId: uuid('campaign_id')
      .primaryKey()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    content: jsonb('content').notNull(),
    version: bigint('version', { mode: 'number' }).notNull().default(1),
    updatedByProfileId: uuid('updated_by_profile_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('campaign_homebrew_content_is_object', sql`jsonb_typeof(${t.content}) = 'object'`),
    check('campaign_homebrew_version', sql`${t.version} >= 1`),
  ],
);
