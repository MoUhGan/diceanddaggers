import { z } from 'zod';
import { SceneFog } from './scenes';

/** Fog lite (MVP-4): DM-only changes to a scene's fog. Rectangles are whole grid cells. */

const Cell = z.number().int().min(-1000).max(10_000);
const Span = z.number().int().min(1).max(1000);
/** Rectangles in one brush message (a socket message is at most 16 KB); longer strokes split. */
export const FOG_PAINT_RECTS_MAX = 250;

export const FogOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('enable'), enabled: z.boolean() }).strict(),
  z.object({ op: z.literal('reveal'), x: Cell, y: Cell, w: Span, h: Span }).strict(),
  z.object({ op: z.literal('cover'), revealId: z.string().min(1).max(40) }).strict(),
  /** Cover a rectangle with fog again, wherever it was revealed (owner request 2026-11-26). */
  z.object({ op: z.literal('hide'), x: Cell, y: Cell, w: Span, h: Span }).strict(),
  /** A freehand brush stroke, as rectangles of cells (playtest 2026-12-20). */
  z
    .object({
      op: z.literal('paint'),
      mode: z.enum(['reveal', 'hide']),
      rects: z
        .array(z.object({ x: Cell, y: Cell, w: Span, h: Span }).strict())
        .min(1)
        .max(FOG_PAINT_RECTS_MAX),
    })
    .strict(),
  /** Reveal everything (`revealAll`) or nothing. */
  z.object({ op: z.literal('reset'), revealAll: z.boolean() }).strict(),
]);
export type FogOp = z.infer<typeof FogOp>;

export const FogUpdateCommand = z
  .object({
    protocolVersion: z.literal(1),
    commandId: z.uuid(),
    campaignId: z.uuid(),
    payload: z.object({ sceneId: z.uuid(), change: FogOp }).strict(),
  })
  .strict();
export type FogUpdateCommand = z.infer<typeof FogUpdateCommand>;

/** Server → managers viewing that scene. Players instead get a fresh filtered view. */
export const FogChangedEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    fog: SceneFog,
  })
  .strict();
export type FogChangedEvent = z.infer<typeof FogChangedEvent>;
export const FOG_EVENTS = { changed: 'fog.changed', refreshed: 'fog.refreshed' } as const;
export const FOG_REVEALS_MAX = 600;
