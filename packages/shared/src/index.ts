/**
 * @vtt/shared — runtime-validated contracts shared by web and game-api.
 * Contracts are added only as their work packages activate (see TASKS.md).
 */

/** Realtime/REST protocol version (REALTIME_PROTOCOL.md §6). */
export const PROTOCOL_VERSION = 1 as const;

/** Campaign-scoped membership roles (DATABASE_SCHEMA.md §2). */
export const CAMPAIGN_ROLES = ['dm', 'co_dm', 'player', 'spectator'] as const;
export type CampaignRole = (typeof CAMPAIGN_ROLES)[number];

export function isCampaignRole(value: unknown): value is CampaignRole {
  return typeof value === 'string' && (CAMPAIGN_ROLES as readonly string[]).includes(value);
}

export * from './http';
export * from './me';
