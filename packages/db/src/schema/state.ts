import { sql } from 'drizzle-orm';
import { bigint, check, foreignKey, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { campaigns } from './campaigns';
import { gameSessions, scenes } from './scenes';

/**
 * Per-campaign live state (DATABASE_SCHEMA.md §3.6). Lives in its own module because it
 * points at Phase 2 tables (scenes, game_sessions) that themselves reference campaigns.
 * Pointers are tied to the SAME campaign by composite foreign keys (T2.24); the
 * encounter pointer gains its FK when `encounters` exists (Phase 3).
 */
export const campaignState = pgTable(
  'campaign_state',
  {
    campaignId: uuid('campaign_id')
      .primaryKey()
      .references(() => campaigns.id, { onDelete: 'restrict' }),
    activeSceneId: uuid('active_scene_id'),
    activeGameSessionId: uuid('active_game_session_id'),
    activeEncounterId: uuid('active_encounter_id'),
    // Monotonic commit order (ADR-029) — never exposed raw to players.
    stateVersion: bigint('state_version', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('campaign_state_version_nonnegative', sql`${t.stateVersion} >= 0`),
    foreignKey({
      name: 'campaign_state_active_scene_same_campaign_fk',
      columns: [t.activeSceneId, t.campaignId],
      foreignColumns: [scenes.id, scenes.campaignId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'campaign_state_active_session_same_campaign_fk',
      columns: [t.activeGameSessionId, t.campaignId],
      foreignColumns: [gameSessions.id, gameSessions.campaignId],
    }).onDelete('restrict'),
  ],
);
