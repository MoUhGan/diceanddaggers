import { z } from 'zod';

/**
 * Scene objects and layer locks (MAP_ENGINE.md §12 "Phase 2: simple placed objects and
 * named logical layers with DM-only visibility and lock"; DATABASE_SCHEMA.md §4.5) — T2.35.
 *
 * Phase 2 object kinds, each with a TYPED property whitelist (never free-form JSON):
 *   pin   — a labelled map marker
 *   shape — a labelled, coloured rectangle ("area")
 *   text  — a short text note on the map
 *   drawing — a freehand line the DM drew (owner request 2026-12-19): its points in grid units
 * `prop` (needs asset art permissions) is not accepted yet.
 *
 * Transforms are in GRID units: centre (x, y), width/height, rotation. The server checks the
 * whole rectangle lies inside the scene. Objects on the `gm` layer, or with
 * `visibility = 'dm'`, never reach players or spectators.
 */

const DecimalVersion = z.string().regex(/^[0-9]{1,19}$/);
const Coord = z.number().finite().min(-100_000).max(100_000);
const Extent = z.number().finite().min(0.25).max(200);
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #c0392b.');
const Label = z.string().trim().max(120);

export const ObjectTransform = z
  .object({
    x: Coord,
    y: Coord,
    width: Extent,
    height: Extent,
    rotation: z.number().finite().min(-3600).max(3600).default(0),
  })
  .strict();
export type ObjectTransform = z.output<typeof ObjectTransform>;

export const PinProperties = z
  .object({ label: Label.default(''), color: Color.default('#e0b040') })
  .strict();
export const ShapeProperties = z
  .object({ label: Label.default(''), color: Color.default('#3a7bd5') })
  .strict();
export const TextProperties = z
  .object({ text: z.string().trim().min(1).max(500), color: Color.default('#ffffff') })
  .strict();

/** A drawn line's points: [x, y] in grid units, on the map (checked against the scene). */
export const DRAWING_MAX_POINTS = 600;
const DrawPoint = z.tuple([Coord, Coord]);
export const DrawingProperties = z
  .object({
    color: Color.default('#ffd54a'),
    /** Line width in grid units (a square is 1). */
    width: z.number().finite().min(0.03).max(1).default(0.12),
    points: z.array(DrawPoint).min(2).max(DRAWING_MAX_POINTS),
  })
  .strict();
export type DrawingProperties = z.output<typeof DrawingProperties>;

export const SCENE_OBJECT_KINDS = ['pin', 'shape', 'text', 'drawing'] as const;
export type SceneObjectKind = (typeof SCENE_OBJECT_KINDS)[number];

/** kind + its properties, validated together. */
export const ObjectBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pin'), properties: PinProperties }).strict(),
  z.object({ kind: z.literal('shape'), properties: ShapeProperties }).strict(),
  z.object({ kind: z.literal('text'), properties: TextProperties }).strict(),
  z.object({ kind: z.literal('drawing'), properties: DrawingProperties }).strict(),
]);
export type ObjectBody = z.output<typeof ObjectBody>;

/** Properties schema per kind, for updates (kind never changes). */
export const PROPERTIES_BY_KIND = {
  pin: PinProperties,
  shape: ShapeProperties,
  text: TextProperties,
  drawing: DrawingProperties,
} as const;

export const ObjectLayerKey = z.enum(['objects', 'gm']);
export const ObjectVisibility = z.enum(['party', 'dm']);

const envelope = {
  protocolVersion: z.literal(1),
  commandId: z.uuid(),
  campaignId: z.uuid(),
};

export const ObjectCreateCommand = z
  .object({
    ...envelope,
    payload: z
      .object({
        sceneId: z.uuid(),
        layer: ObjectLayerKey.default('objects'),
        visibility: ObjectVisibility.default('party'),
        transform: ObjectTransform,
        object: ObjectBody,
      })
      .strict(),
  })
  .strict();
export type ObjectCreateCommand = z.output<typeof ObjectCreateCommand>;

export const ObjectUpdateCommand = z
  .object({
    ...envelope,
    expectedVersion: DecimalVersion,
    payload: z
      .object({
        objectId: z.uuid(),
        changes: z
          .object({
            transform: ObjectTransform.optional(),
            /** Validated against the object's own kind on the server. */
            properties: z.record(z.string(), z.unknown()).optional(),
            layer: ObjectLayerKey.optional(),
            visibility: ObjectVisibility.optional(),
          })
          .strict()
          .refine((c) => Object.values(c).some((v) => v !== undefined), {
            message: 'Nothing to change.',
          }),
      })
      .strict(),
  })
  .strict();
export type ObjectUpdateCommand = z.output<typeof ObjectUpdateCommand>;

export const ObjectDeleteCommand = z
  .object({
    ...envelope,
    expectedVersion: DecimalVersion.optional(),
    payload: z.object({ objectId: z.uuid() }).strict(),
  })
  .strict();
export type ObjectDeleteCommand = z.output<typeof ObjectDeleteCommand>;

/** Lock or unlock a layer: a locked layer refuses every token/object write, for everyone. */
export const LayerUpdateCommand = z
  .object({
    ...envelope,
    payload: z
      .object({
        sceneId: z.uuid(),
        layer: z.enum(['objects', 'tokens', 'gm']),
        isLocked: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type LayerUpdateCommand = z.output<typeof LayerUpdateCommand>;

const TransformOut = z
  .object({
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    rotation: z.number(),
  })
  .strict();

const LabelOut = z.object({ label: z.string(), color: z.string() }).strict();
const TextOut = z.object({ text: z.string(), color: z.string() }).strict();
const DrawingOut = z
  .object({
    color: z.string(),
    width: z.number(),
    points: z.array(z.tuple([z.number(), z.number()])),
  })
  .strict();

/** One strict schema per kind, sharing the base fields (strict objects cannot be intersected). */
function objectOut<B extends z.ZodRawShape>(base: B) {
  return z.discriminatedUnion('kind', [
    z.object({ ...base, kind: z.literal('pin'), properties: LabelOut }).strict(),
    z.object({ ...base, kind: z.literal('shape'), properties: LabelOut }).strict(),
    z.object({ ...base, kind: z.literal('text'), properties: TextOut }).strict(),
    z.object({ ...base, kind: z.literal('drawing'), properties: DrawingOut }).strict(),
  ]);
}

/** An object as a player/spectator sees it: only party-visible objects, no edit fields. */
export const MemberSceneObject = objectOut({
  id: z.uuid(),
  layerId: z.uuid(),
  transform: TransformOut,
});
export type MemberSceneObject = z.infer<typeof MemberSceneObject>;

export const ManagerSceneObject = objectOut({
  id: z.uuid(),
  layerId: z.uuid(),
  transform: TransformOut,
  visibility: z.enum(['party', 'dm']),
  version: z.number().int().nonnegative(),
});
export type ManagerSceneObject = z.infer<typeof ManagerSceneObject>;

export const SceneObjectEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    object: z.union([ManagerSceneObject, MemberSceneObject]),
  })
  .strict();
export type SceneObjectEvent = z.infer<typeof SceneObjectEvent>;

export const SceneObjectRemovedEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    objectId: z.uuid(),
  })
  .strict();
export type SceneObjectRemovedEvent = z.infer<typeof SceneObjectRemovedEvent>;

export const LayerUpdatedEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    layerId: z.uuid(),
    isLocked: z.boolean(),
  })
  .strict();
export type LayerUpdatedEvent = z.infer<typeof LayerUpdatedEvent>;

export const OBJECT_EVENTS = {
  created: 'object.created',
  updated: 'object.updated',
  deleted: 'object.deleted',
  layerUpdated: 'layer.updated',
} as const;
