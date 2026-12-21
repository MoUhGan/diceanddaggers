import { z } from 'zod';
import { ManagerToken, MemberToken } from './snapshot';

/**
 * Token commands and events (REALTIME_PROTOCOL.md §7, §8.2; MAP_ENGINE.md §6, §8) — T2.34.
 *
 * Positions are token CENTERS in grid units (ADR-047); the server snaps and bounds-checks
 * every requested position (`canonicalTokenPosition`) and never trusts the client's.
 * `expectedVersion` is the TOKEN's version (ADR-029) and is required for move/update, so a
 * stale browser copy can never overwrite a newer change.
 */

export const TOKEN_SIZE_VALUES = [0.5, 1, 2, 3, 4] as const;
const DecimalVersion = z.string().regex(/^[0-9]{1,19}$/);
const Coord = z.number().finite().min(-100_000).max(100_000);
export const TokenPosition = z.object({ x: Coord, y: Coord }).strict();
const Size = z.union(TOKEN_SIZE_VALUES.map((v) => z.literal(v)));
export const TokenSize = z.object({ width: Size, height: Size }).strict();
const Label = z.string().trim().max(120);
const Rotation = z.number().finite().min(-3600).max(3600);
export const TokenVisibility = z.enum(['party', 'dm']);
/** Layers a token may sit on. `gm` is DM-only. */
export const TokenLayerKey = z.enum(['tokens', 'objects', 'gm']);

const envelope = {
  protocolVersion: z.literal(1),
  commandId: z.uuid(),
  campaignId: z.uuid(),
};

export const TokenCreateCommand = z
  .object({
    ...envelope,
    payload: z
      .object({
        sceneId: z.uuid(),
        layer: TokenLayerKey.default('tokens'),
        label: Label.default(''),
        position: TokenPosition,
        size: TokenSize.default({ width: 1, height: 1 }),
        rotation: Rotation.default(0),
        visibility: TokenVisibility.default('party'),
        actorId: z.uuid().nullable().default(null),
        isLocked: z.boolean().default(false),
      })
      .strict(),
  })
  .strict();
export type TokenCreateCommand = z.infer<typeof TokenCreateCommand>;
export type TokenCreateInput = z.input<typeof TokenCreateCommand>;

/**
 * A player puts THEIR chosen character on the scene in play (T2.17). The server picks the
 * actor (the member's selected PC), label and size; at most one such token per scene, so a
 * retry or reconnect never duplicates it. Optional position (default: the scene centre).
 */
export const TokenPlaceOwnCommand = z
  .object({
    ...envelope,
    payload: z.object({ position: TokenPosition.optional() }).strict(),
  })
  .strict();
export type TokenPlaceOwnCommand = z.infer<typeof TokenPlaceOwnCommand>;

export const TokenMoveCommand = z
  .object({
    ...envelope,
    expectedVersion: DecimalVersion,
    payload: z.object({ tokenId: z.uuid(), position: TokenPosition }).strict(),
  })
  .strict();
export type TokenMoveCommand = z.infer<typeof TokenMoveCommand>;

/** A 3D token model id from the library (token-models.ts); null takes the model off. */
export const TokenModelId = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/**
 * Owners may change `rotation` and their token's 3D figure (`modelId`, hero figures only);
 * everything else needs scene management.
 */
export const TokenChanges = z
  .object({
    modelId: TokenModelId.nullable().optional(),
    label: Label.optional(),
    rotation: Rotation.optional(),
    size: TokenSize.optional(),
    visibility: TokenVisibility.optional(),
    layer: TokenLayerKey.optional(),
    actorId: z.uuid().nullable().optional(),
    isLocked: z.boolean().optional(),
    /** DM: lying defeated, or back on its feet. */
    down: z.boolean().optional(),
  })
  .strict()
  .refine((c) => Object.values(c).some((v) => v !== undefined), { message: 'Nothing to change.' });
export type TokenChanges = z.infer<typeof TokenChanges>;

export const TokenUpdateCommand = z
  .object({
    ...envelope,
    expectedVersion: DecimalVersion,
    payload: z.object({ tokenId: z.uuid(), changes: TokenChanges }).strict(),
  })
  .strict();
export type TokenUpdateCommand = z.infer<typeof TokenUpdateCommand>;

export const TokenDeleteCommand = z
  .object({
    ...envelope,
    expectedVersion: DecimalVersion.optional(),
    payload: z.object({ tokenId: z.uuid() }).strict(),
  })
  .strict();
export type TokenDeleteCommand = z.infer<typeof TokenDeleteCommand>;

/** Ephemeral (no commandId, never stored): where a token is being dragged right now. */
export const TokenDragPreview = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    tokenId: z.uuid(),
    /** null = the drag ended or was cancelled. */
    position: TokenPosition.nullable(),
  })
  .strict();
export type TokenDragPreview = z.infer<typeof TokenDragPreview>;

/** Server → viewer: a token this viewer can see, already projected for them. */
export const TokenEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    token: z.union([ManagerToken, MemberToken]),
  })
  .strict();
export type TokenEvent = z.infer<typeof TokenEvent>;

/** Server → viewer: a token this viewer could see is gone (deleted or now hidden). */
export const TokenRemovedEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    tokenId: z.uuid(),
  })
  .strict();
export type TokenRemovedEvent = z.infer<typeof TokenRemovedEvent>;

export const TokenPreviewEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    tokenId: z.uuid(),
    position: TokenPosition.nullable(),
  })
  .strict();
export type TokenPreviewEvent = z.infer<typeof TokenPreviewEvent>;

/**
 * Event names. `token.created` also means "appeared for you" (e.g. a hidden token was
 * revealed) and `token.deleted` also means "no longer visible to you".
 */
export const TOKEN_EVENTS = {
  created: 'token.created',
  moved: 'token.moved',
  updated: 'token.updated',
  deleted: 'token.deleted',
  preview: 'token.dragPreviewed',
} as const;
