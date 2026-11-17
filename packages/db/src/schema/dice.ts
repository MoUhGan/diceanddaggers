import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { profiles } from './core';

/**
 * Server-generated dice rolls — DATABASE_SCHEMA.md §6.3, MVP-1. Faces are stored, not just
 * totals. `roll_mode` decides who may read the row: `public` (everyone in the campaign),
 * `dm_only` (the roller, the DM and co-DMs with `dm_notes.read`), `self_only` (the roller).
 * Whispered rolls and actor links arrive with chat/combat.
 */
export const diceRolls = pgTable(
  'dice_rolls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    rolledByProfileId: uuid('rolled_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    expression: text('expression').notNull(),
    diceTerms: jsonb('dice_terms').notNull(),
    modifierTotal: integer('modifier_total').notNull(),
    total: integer('total').notNull(),
    rollMode: text('roll_mode').notNull(),
    reason: text('reason').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('dice_rolls_mode', sql`${t.rollMode} IN ('public', 'dm_only', 'self_only')`),
    check('dice_rolls_expression_len', sql`char_length(${t.expression}) BETWEEN 1 AND 100`),
    check('dice_rolls_reason_len', sql`char_length(${t.reason}) <= 200`),
    check('dice_rolls_terms_is_array', sql`jsonb_typeof(${t.diceTerms}) = 'array'`),
    index('dice_rolls_recent_idx').on(t.campaignId, t.createdAt.desc()),
  ],
);
