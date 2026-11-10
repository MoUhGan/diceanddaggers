import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { profiles, rulesets } from './core.js';

/**
 * Phase 1 (milestone M1) tables — DATABASE_SCHEMA.md §3.3–§3.6, §3.8, §3.9 and
 * Contract Amendment Set 1 (ADR-034 idempotency, ADR-035 versions, ADR-036 audit).
 * Authorization is enforced by game-api on every request; these constraints are the
 * last line of defence against corrupt or cross-campaign state.
 */

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerProfileId: uuid('owner_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    // NULL = freeform / no edition chosen (ADR-015).
    rulesetId: uuid('ruleset_id').references(() => rulesets.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('draft'),
    settings: jsonb('settings')
      .notNull()
      .default(sql`'{}'::jsonb`),
    version: bigint('version', { mode: 'number' }).notNull().default(0),
    archivedAt: ts('archived_at'),
    deletedAt: ts('deleted_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('campaigns_name_length', sql`length(${t.name}) BETWEEN 1 AND 120`),
    check('campaigns_description_length', sql`length(${t.description}) <= 5000`),
    check('campaigns_status', sql`${t.status} IN ('draft', 'active', 'archived')`),
    check('campaigns_version_nonnegative', sql`${t.version} >= 0`),
    index('campaigns_owner_idx').on(t.ownerProfileId),
  ],
);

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
  },
  (t) => [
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

export const campaignInvites = pgTable(
  'campaign_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    createdByProfileId: uuid('created_by_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    // SHA-256 of a 256-bit random code; the code itself is never stored (AUTH §6.1).
    tokenHash: text('token_hash').notNull().unique(),
    invitedRole: text('invited_role').notNull().default('player'),
    expiresAt: ts('expires_at').notNull(),
    maxUses: integer('max_uses').notNull().default(1),
    usesCount: integer('uses_count').notNull().default(0),
    revokedAt: ts('revoked_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('campaign_invites_role', sql`${t.invitedRole} IN ('co_dm', 'player', 'spectator')`),
    check('campaign_invites_max_uses', sql`${t.maxUses} BETWEEN 1 AND 50`),
    check('campaign_invites_uses', sql`${t.usesCount} >= 0 AND ${t.usesCount} <= ${t.maxUses}`),
    check('campaign_invites_hash_format', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    index('campaign_invites_campaign_idx').on(t.campaignId, t.expiresAt),
  ],
);

export const campaignState = pgTable(
  'campaign_state',
  {
    campaignId: uuid('campaign_id')
      .primaryKey()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    // Pointers stay nullable without FKs until their tables exist (Phase 2/3/4).
    activeSceneId: uuid('active_scene_id'),
    activeGameSessionId: uuid('active_game_session_id'),
    activeEncounterId: uuid('active_encounter_id'),
    // Monotonic commit order (ADR-029) — never exposed raw to players.
    stateVersion: bigint('state_version', { mode: 'number' }).notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('campaign_state_version_nonnegative', sql`${t.stateVersion} >= 0`)],
);

export const httpIdempotencyKeys = pgTable(
  'http_idempotency_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    routeKey: text('route_key').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    status: text('status').notNull(),
    responseStatus: integer('response_status'),
    // Never secrets (e.g. no one-time invite codes) — ADR-034.
    responseJson: jsonb('response_json'),
    createdAt: ts('created_at').notNull().defaultNow(),
    expiresAt: ts('expires_at')
      .notNull()
      .default(sql`now() + interval '24 hours'`),
  },
  (t) => [
    unique('http_idempotency_keys_scope_unique').on(t.profileId, t.routeKey, t.idempotencyKey),
    check(
      'http_idempotency_keys_status',
      sql`${t.status} IN ('in_progress', 'completed', 'failed')`,
    ),
    check('http_idempotency_keys_hash_format', sql`${t.requestHash} ~ '^[0-9a-f]{64}$'`),
    index('http_idempotency_keys_expiry_idx').on(t.expiresAt),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    occurredAt: ts('occurred_at').notNull().defaultNow(),
    actorProfileId: uuid('actor_profile_id').references(() => profiles.id, {
      onDelete: 'restrict',
    }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'restrict' }),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    outcome: text('outcome').notNull(),
    requestId: uuid('request_id'),
    // Safe facts only — never codes, tokens or request bodies (ADR-036).
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [
    check('audit_log_outcome', sql`${t.outcome} IN ('success', 'denied', 'error')`),
    check('audit_log_action_format', sql`${t.action} ~ '^[a-z_]+(\\.[a-z_]+)+$'`),
    index('audit_log_campaign_idx').on(t.campaignId, t.occurredAt.desc()),
    index('audit_log_actor_idx').on(t.actorProfileId, t.occurredAt.desc()),
  ],
);
