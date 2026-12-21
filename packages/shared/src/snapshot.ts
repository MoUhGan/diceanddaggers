import { z } from 'zod';
import { ManagerSceneObject, MemberSceneObject } from './objects';
import { Scene } from './scenes';

/**
 * Per-viewer snapshot (API_CONTRACTS.md §6.1, REALTIME_PROTOCOL.md §8.1/§10.2,
 * AUTH_AND_PERMISSIONS.md §8 "projection") — T2.31.
 *
 * Two STRICT shapes, chosen by the server from the caller's current standing:
 *
 * - `manager` (owner DM, or co-DM with `scene.manage`): every token on the scene, with
 *   visibility/lock/actor link and the raw commit order `stateVersion` (decimal string).
 * - `member` (players, spectators, co-DMs without the grant): only the active scene, no
 *   DM-only layers, only party-visible tokens, no `stateVersion`. A token's `version`
 *   (needed to move it) appears only on tokens this viewer controls.
 *
 * Strict parsing on the way OUT is a leak guard: a stray field on a member payload fails
 * validation instead of reaching the browser. Both carry an opaque `viewCursor`.
 */

export const SNAPSHOT_SCHEMA_VERSION = 1 as const;

const Position = z.object({ x: z.number(), y: z.number() }).strict();
const Size = z.object({ width: z.number(), height: z.number() }).strict();

/** A token as a non-manager sees it. Hidden tokens are absent, never flagged. */
export const MemberToken = z
  .object({
    id: z.uuid(),
    layerId: z.uuid(),
    label: z.string(),
    /** Center in grid units (ADR-047). */
    position: Position,
    size: Size,
    rotation: z.number(),
    imageAssetId: z.uuid().nullable(),
    /** Its 3D figure from the model library, if one was chosen (shown to all who see it). */
    modelId: z.string().nullable().optional(),
    /** A defeated creature lying on the map after its fight ended (playtest 2026-12-20). */
    down: z.boolean().optional(),
    /** True when this viewer may move it (their own PC, not locked). */
    controlledByViewer: z.boolean(),
    /** Present only when `controlledByViewer` — the `expectedVersion` for a move. */
    version: z.number().int().nonnegative().optional(),
    /** Present only when `controlledByViewer`: which of MY characters it is (T2.17). */
    actorId: z.uuid().nullable().optional(),
  })
  .strict();
export type MemberToken = z.infer<typeof MemberToken>;

export const ManagerToken = z
  .object({
    id: z.uuid(),
    layerId: z.uuid(),
    label: z.string(),
    position: Position,
    size: Size,
    rotation: z.number(),
    imageAssetId: z.uuid().nullable(),
    modelId: z.string().nullable().optional(),
    /** A defeated creature lying on the map after its fight ended (playtest 2026-12-20). */
    down: z.boolean().optional(),
    controlledByViewer: z.boolean(),
    version: z.number().int().nonnegative(),
    actorId: z.uuid().nullable(),
    visibility: z.enum(['party', 'dm', 'conditional']),
    isLocked: z.boolean(),
  })
  .strict();
export type ManagerToken = z.infer<typeof ManagerToken>;

const ViewerRole = z.enum(['dm', 'co_dm', 'player', 'spectator']);

const Viewer = z
  .object({
    role: ViewerRole,
    canManageScenes: z.boolean(),
    canMoveOwnedTokens: z.boolean(),
    /** This viewer's own chosen, playable character, if any (T2.17). Never anyone else's. */
    character: z.object({ id: z.uuid(), name: z.string() }).strict().nullable(),
  })
  .strict();

const common = {
  campaignId: z.uuid(),
  snapshotSchemaVersion: z.literal(SNAPSHOT_SCHEMA_VERSION),
  /** Opaque, viewer-scoped; clients store and return it, never interpret it. */
  viewCursor: z.string().min(16).max(512),
  viewer: Viewer,
};

export const MemberSnapshot = z
  .object({
    view: z.literal('member'),
    ...common,
    /** The active scene, or null when none is in play. */
    scene: Scene.nullable(),
    tokens: z.array(MemberToken),
    /** Party-visible objects on party layers of the active scene (T2.35). */
    objects: z.array(MemberSceneObject),
  })
  .strict();
export type MemberSnapshot = z.infer<typeof MemberSnapshot>;

export const ManagerSnapshot = z
  .object({
    view: z.literal('manager'),
    ...common,
    /** `campaign_state.state_version` as a decimal string (bigint-safe). Managers only. */
    stateVersion: z.string().regex(/^[0-9]{1,19}$/),
    activeSceneId: z.uuid().nullable(),
    /** The requested scene (default: the active one), or null. */
    scene: Scene.nullable(),
    tokens: z.array(ManagerToken),
    objects: z.array(ManagerSceneObject),
  })
  .strict();
export type ManagerSnapshot = z.infer<typeof ManagerSnapshot>;

export const Snapshot = z.discriminatedUnion('view', [MemberSnapshot, ManagerSnapshot]);
export type Snapshot = z.infer<typeof Snapshot>;

export const SnapshotResponse = z
  .object({ data: Snapshot, meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type SnapshotResponse = z.infer<typeof SnapshotResponse>;
