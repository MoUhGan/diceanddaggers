import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { profiles } from './core';

/**
 * Campaign chat — MVP-2 (simplified from DATABASE_SCHEMA.md §7.1: one campaign channel).
 * `recipient_profile_id` NULL = everyone in the campaign; otherwise a whisper readable only
 * by the sender and that recipient.
 */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    senderProfileId: uuid('sender_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    recipientProfileId: uuid('recipient_profile_id').references(() => profiles.id, {
      onDelete: 'restrict',
    }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('chat_messages_body_len', sql`char_length(${t.body}) BETWEEN 1 AND 2000`),
    check(
      'chat_messages_not_self',
      sql`${t.recipientProfileId} IS NULL OR ${t.recipientProfileId} <> ${t.senderProfileId}`,
    ),
    index('chat_messages_recent_idx').on(t.campaignId, t.createdAt.desc()),
  ],
);
