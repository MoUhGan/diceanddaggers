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
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { profiles, rulesets } from './core';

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
    /**
     * A player's private character library (owner request 2026-11-23): characters made before
     * joining any table live here. Never listed as a campaign; one per owner.
     */
    isLibrary: boolean('is_library').notNull().default(false),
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
    uniqueIndex('campaigns_one_library_per_owner')
      .on(t.ownerProfileId)
      .where(sql`${t.isLibrary} AND ${t.deletedAt} IS NULL`),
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
    /** The code itself, AES-256-GCM encrypted with a server-only key (null for older invites). */
    codeCiphertext: text('code_ciphertext'),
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
