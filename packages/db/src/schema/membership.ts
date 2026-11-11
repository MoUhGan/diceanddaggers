import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { actors } from './characters';
import { campaigns } from './campaigns';
import { profiles } from './core';

/**
 * Campaign membership (DATABASE_SCHEMA.md §3.4) and character waivers (ADR-042).
 * In its own module because `selected_actor_id` points at `actors` (T2.29); the
 * table itself is unchanged apart from that column.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const campaignMembers = pgTable(
  'campaign_members',
  {
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    // Typed, allowlisted capability grants (AUTH_AND_PERMISSIONS.md §5.3) — validated by
    // game-api; never interpreted as an unconditional allow.
    permissions: jsonb('permissions')
      .notNull()
      .default(sql`'{}'::jsonb`),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    joinedAt: ts('joined_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at'),
    // The player's one selected playable PC in this campaign (ADR-042); same-campaign FK.
    selectedActorId: uuid('selected_actor_id'),
  },
  (t) => [
    foreignKey({
      name: 'campaign_members_selected_actor_same_campaign_fk',
      columns: [t.selectedActorId, t.campaignId],
      foreignColumns: [actors.id, actors.campaignId],
    }).onDelete('restrict'),
    primaryKey({ columns: [t.campaignId, t.profileId] }),
    check('campaign_members_role', sql`${t.role} IN ('dm', 'co_dm', 'player', 'spectator')`),
    // Exactly one protected owner DM per campaign (AUTH §5.1); co-DMs use 'co_dm'.
    uniqueIndex('campaign_members_one_dm_idx')
      .on(t.campaignId)
      .where(sql`${t.role} = 'dm'`),
    index('campaign_members_profile_idx').on(t.profileId, t.isActive),
    index('campaign_members_role_idx').on(t.campaignId, t.role),
  ],
);

/**
 * A DM's scoped, expiring, revocable permission for one MEMBER to play with an unfinished
 * character (ADR-042). Tied to a real membership row, so it cannot target outsiders.
 */
export const characterWaivers = pgTable(
  'character_waivers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id').notNull(),
    profileId: uuid('profile_id').notNull(),
    actorId: uuid('actor_id'),
    reason: text('reason').notNull(),
    issuedByProfileId: uuid('issued_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    revokedByProfileId: uuid('revoked_by_profile_id').references(() => profiles.id, {
      onDelete: 'restrict',
    }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'character_waivers_member_fk',
      columns: [t.campaignId, t.profileId],
      foreignColumns: [campaignMembers.campaignId, campaignMembers.profileId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'character_waivers_actor_same_campaign_fk',
      columns: [t.actorId, t.campaignId],
      foreignColumns: [actors.id, actors.campaignId],
    }).onDelete('restrict'),
    check('character_waivers_reason_length', sql`length(${t.reason}) BETWEEN 1 AND 500`),
    check('character_waivers_expiry', sql`${t.expiresAt} > ${t.createdAt}`),
    // Revoked ⇔ who revoked it is recorded.
    check(
      'character_waivers_revocation',
      sql`(${t.revokedAt} IS NULL) = (${t.revokedByProfileId} IS NULL)`,
    ),
    index('character_waivers_member_idx').on(t.campaignId, t.profileId),
  ],
);
