import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { actors } from './characters';
import { tokens } from './live';

/**
 * Combat lite — MVP-3. At most one running combat per campaign; ending it deletes it.
 * A combatant may link a token and an actor. A PC combatant's HP lives on its ACTOR (one
 * authority with the sheet); other combatants keep HP here. `notes` are DM-only.
 */
export const combatEncounters = pgTable(
  'combat_encounters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .unique('combat_encounters_one_per_campaign')
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    round: integer('round').notNull().default(1),
    activeCombatantId: uuid('active_combatant_id'),
    /** HP before the last resolved action, for the DM's Undo. */
    lastUndo: jsonb('last_undo'),
    /** Auto-balance target ('low' | 'moderate' | 'high'; null = off) and what it last did. */
    balance: text('balance'),
    balanceNote: text('balance_note'),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('combat_encounters_round', sql`${t.round} >= 1`)],
);

export const combatants = pgTable(
  'combatants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    encounterId: uuid('encounter_id')
      .notNull()
      .references(() => combatEncounters.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    tokenId: uuid('token_id').references(() => tokens.id, { onDelete: 'set null' }),
    actorId: uuid('actor_id').references(() => actors.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    initiative: integer('initiative'),
    hpCurrent: integer('hp_current'),
    hpMax: integer('hp_max'),
    /** Temporary HP of a non-character combatant (characters keep theirs on the sheet). */
    tempHp: integer('temp_hp').notNull().default(0),
    /** Death saving throws of a player character at 0 HP (owner request 2026-11-18). */
    deathSuccesses: integer('death_successes').notNull().default(0),
    deathFailures: integer('death_failures').notNull().default(0),
    deathLastRoll: integer('death_last_roll'),
    /** Feet moved on its current turn, and whether it took the Dash action (owner request 2026-11-18). */
    movementUsed: integer('movement_used').notNull().default(0),
    dashed: boolean('dashed').notNull().default(false),
    /** Action economy this turn (owner request 2026-11-18): action, attacks left, bonus, reaction. */
    actionUsed: boolean('action_used').notNull().default(false),
    attacksLeft: integer('attacks_left').notNull().default(0),
    bonusUsed: boolean('bonus_used').notNull().default(false),
    reactionUsed: boolean('reaction_used').notNull().default(false),
    /** The SRD stat block it uses (kept when the DM renames it). */
    statBlock: text('stat_block'),
    /** Max HP before auto-balance scaled it. */
    hpBase: integer('hp_base'),
    /** Rolls its player may make off-turn (a DM request, or a reaction's attack + damage). */
    freeRolls: integer('free_rolls').notNull().default(0),
    /** The DM asked its player for a roll: { label }. */
    rollRequest: jsonb('roll_request').$type<{ label: string }>(),
    /** What it spent this turn and on what, e.g. [{ kind: 'bonus', note: 'spell:1:Healing Word' }]. */
    turnLog: jsonb('turn_log')
      .$type<{ kind: string; note: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    conditions: jsonb('conditions')
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Rounds left per condition (owner request 2026-11-18): counts down at the start of the creature's turn. */
    conditionRounds: jsonb('condition_rounds')
      .notNull()
      .default(sql`'{}'::jsonb`),
    isHidden: boolean('is_hidden').notNull().default(false),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('combatants_name_len', sql`char_length(${t.name}) BETWEEN 1 AND 120`),
    check('combatants_conditions_array', sql`jsonb_typeof(${t.conditions}) = 'array'`),
    check('combatants_condition_rounds_object', sql`jsonb_typeof(${t.conditionRounds}) = 'object'`),
    check(
      'combatants_hp',
      sql`(${t.hpMax} IS NULL OR ${t.hpMax} >= 1) AND (${t.hpCurrent} IS NULL OR ${t.hpCurrent} >= 0)`,
    ),
    index('combatants_encounter_idx').on(t.encounterId),
  ],
);

/**
 * The battle log (owner request 2026-11-18, combat Phase D): one plain sentence per thing that
 * happened. `text` is what the table may read; `dm_text` adds numbers only the DM sees;
 * `dm_only` hides the whole line (a hidden creature). Ending the combat deletes it.
 */
export const combatLog = pgTable(
  'combat_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    encounterId: uuid('encounter_id')
      .notNull()
      .references(() => combatEncounters.id, { onDelete: 'cascade' }),
    round: integer('round').notNull(),
    text: text('text').notNull(),
    dmText: text('dm_text'),
    dmOnly: boolean('dm_only').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('combat_log_encounter_idx').on(t.encounterId, t.createdAt)],
);
