import { z } from 'zod';
import { Snapshot } from './snapshot';

/**
 * Socket.IO contracts for campaign rooms (REALTIME_PROTOCOL.md §4.2, §6, §7, §8.1) — T2.32.
 *
 * Subscriptions (`campaign.join`, `campaign.leave`, `scene.view`) carry no commandId; the
 * durable `scene.activate` does (§6.1) and is answered with a `GameAck` (§6.2). Every
 * server → client live payload is already projected for its recipient.
 */

const ProtocolVersion = z.literal(1);
const DecimalVersion = z.string().regex(/^[0-9]{1,19}$/);

export const CampaignJoinRequest = z
  .object({
    protocolVersion: ProtocolVersion,
    campaignId: z.uuid(),
    /** Managers may open any scene; members only the active one. */
    sceneId: z.uuid().nullable().optional(),
    /** Last cursor the client holds; a hint only (full snapshot is always sent in Phase 2). */
    resumeCursor: z.string().max(512).nullable().optional(),
  })
  .strict();
export type CampaignJoinRequest = z.infer<typeof CampaignJoinRequest>;

export const CampaignLeaveRequest = z
  .object({ protocolVersion: ProtocolVersion, campaignId: z.uuid() })
  .strict();
export type CampaignLeaveRequest = z.infer<typeof CampaignLeaveRequest>;

export const SceneViewRequest = z
  .object({ protocolVersion: ProtocolVersion, campaignId: z.uuid(), sceneId: z.uuid() })
  .strict();
export type SceneViewRequest = z.infer<typeof SceneViewRequest>;

/** Durable: change the campaign's active scene (null = nothing in play). */
export const SceneActivateCommand = z
  .object({
    protocolVersion: ProtocolVersion,
    commandId: z.uuid(),
    campaignId: z.uuid(),
    /** Optional precondition on the campaign's commit order (REALTIME_PROTOCOL.md §6.1). */
    expectedVersion: DecimalVersion.optional(),
    payload: z.object({ sceneId: z.uuid().nullable() }).strict(),
  })
  .strict();
export type SceneActivateCommand = z.infer<typeof SceneActivateCommand>;

export const LIVE_ERROR_CODES = [
  'UNAUTHENTICATED',
  'SESSION_EXPIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INVALID_PAYLOAD',
  'VALIDATION_FAILED',
  'STALE_VERSION',
  'NOT_SUBSCRIBED',
  'RATE_LIMITED',
  'UNSUPPORTED_PROTOCOL',
  'READ_ONLY',
  /** A player without an eligible character (T2.15, §8.0 F): finish it in the lobby. */
  'CHARACTER_REQUIRED',
  'INTERNAL_ERROR',
] as const;
export type LiveErrorCode = (typeof LIVE_ERROR_CODES)[number];

export const LiveError = z
  .object({
    code: z.enum(LIVE_ERROR_CODES),
    message: z.string(),
    retryable: z.boolean(),
  })
  .strict();
export type LiveError = z.infer<typeof LiveError>;

const Fail = z.object({ ok: z.literal(false), error: LiveError }).strict();

/** ACK for `campaign.join` and `scene.view`: a fresh per-viewer snapshot. */
export const SnapshotAck = z.union([
  z.object({ ok: z.literal(true), snapshot: Snapshot }).strict(),
  Fail,
]);
export type SnapshotAck = z.infer<typeof SnapshotAck>;

export const LeaveAck = z.union([z.object({ ok: z.literal(true) }).strict(), Fail]);
export type LeaveAck = z.infer<typeof LeaveAck>;

/** ACK for durable commands (§6.2). Sent only after the transaction commits. */
export const GameAck = z.union([
  z
    .object({
      ok: z.literal(true),
      commandId: z.uuid(),
      committedVersion: DecimalVersion,
      /** New version of the command's main resource (e.g. the moved token), if any. */
      resourceVersion: DecimalVersion.optional(),
      wasDuplicate: z.boolean(),
    })
    .strict(),
  z.object({ ok: z.literal(false), commandId: z.uuid().optional(), error: LiveError }).strict(),
]);
export type GameAck = z.infer<typeof GameAck>;

/**
 * Server → client after the active scene changed: a FULL fresh snapshot for this viewer
 * (MAP_ENGINE.md §7.2 step 5). Replace, never merge, the previous view.
 */
export const SceneActivatedEvent = z
  .object({
    protocolVersion: ProtocolVersion,
    campaignId: z.uuid(),
    snapshot: Snapshot,
  })
  .strict();
export type SceneActivatedEvent = z.infer<typeof SceneActivatedEvent>;

/** Server → client: your access changed; re-join to get a fresh view (T1.17). */
export const AccessChangedEvent = z
  .object({
    campaignId: z.uuid(),
    /** `play_eligibility`: the player's character can no longer play (T2.15). */
    reason: z.enum([
      'membership_changed',
      'campaign_archived',
      'campaign_deleted',
      'play_eligibility',
    ]),
  })
  .strict();
export type AccessChangedEvent = z.infer<typeof AccessChangedEvent>;

/**
 * Presence (T2.37, REALTIME_PROTOCOL.md §10.4) — ephemeral, never stored as game state.
 * Client → server `presence.heartbeat` (no ACK) about every 15 s while the tab is in use.
 * Server → subscribers: `presence.state` (the full list, right after a successful join) and
 * `presence.updated` (one person changed). Only profile ids and a status: names come from
 * the roster every member may already read.
 */
export const PRESENCE_EVENTS = {
  heartbeat: 'presence.heartbeat',
  state: 'presence.state',
  updated: 'presence.updated',
  /** Online dots on every campaign page (owner request 2026-12-18): presence only, no game. */
  watch: 'presence.watch',
  unwatch: 'presence.unwatch',
} as const;

export const PresenceHeartbeat = z
  .object({ protocolVersion: ProtocolVersion, campaignId: z.uuid() })
  .strict();
export type PresenceHeartbeat = z.infer<typeof PresenceHeartbeat>;

/**
 * `presence.watch` (with ack): any current member (any role, no play gate) is counted as
 * present and receives `presence.updated` for that campaign. It never carries game state.
 * Heartbeats use `presence.heartbeat` as on the table. Access changes end the watch with
 * `campaign.access_changed`; the client may watch again.
 */
export const PresenceWatchRequest = PresenceHeartbeat;
export type PresenceWatchRequest = z.infer<typeof PresenceWatchRequest>;

export const PresenceStatus = z.enum(['online', 'away']);
export type PresenceStatus = z.infer<typeof PresenceStatus>;

export const PresenceStateEvent = z
  .object({
    protocolVersion: ProtocolVersion,
    campaignId: z.uuid(),
    /** Everyone present; anyone missing is offline. */
    members: z.array(z.object({ profileId: z.uuid(), status: PresenceStatus }).strict()),
  })
  .strict();
export type PresenceStateEvent = z.infer<typeof PresenceStateEvent>;

export const PresenceUpdatedEvent = z
  .object({
    protocolVersion: ProtocolVersion,
    campaignId: z.uuid(),
    profileId: z.uuid(),
    status: z.enum(['online', 'away', 'offline']),
  })
  .strict();
export type PresenceUpdatedEvent = z.infer<typeof PresenceUpdatedEvent>;

export const PresenceWatchAck = z.union([
  z
    .object({
      ok: z.literal(true),
      members: z.array(z.object({ profileId: z.uuid(), status: PresenceStatus }).strict()),
    })
    .strict(),
  z.object({ ok: z.literal(false), error: LiveError }).strict(),
]);
export type PresenceWatchAck = z.infer<typeof PresenceWatchAck>;
