import { z } from 'zod';
import { TokenPosition } from './tokens';

/**
 * Map ping (MVP-5): an ephemeral "look here". Never stored, no ACK; delivered only to
 * people looking at that scene (players: only the scene in play). Rate-limited per person.
 */
export const MapPingRequest = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    position: TokenPosition,
  })
  .strict();
export type MapPingRequest = z.infer<typeof MapPingRequest>;

export const MapPingEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    position: TokenPosition,
    fromProfileId: z.uuid(),
  })
  .strict();
export type MapPingEvent = z.infer<typeof MapPingEvent>;
export const PING_EVENTS = { ping: 'map.ping' } as const;

/**
 * Map tracer (owner request 2026-12-19): the DM presses and drags, and a glowing line follows
 * for everyone looking at that scene, fading after a couple of seconds. Like a ping: never
 * stored, no ACK, rate-limited. `traceId` ties the pieces of one press-and-drag together.
 */
export const TRACE_MAX_POINTS = 40;
export const MapTraceRequest = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    traceId: z.string().regex(/^[a-z0-9-]{1,40}$/),
    points: z.array(TokenPosition).min(1).max(TRACE_MAX_POINTS),
  })
  .strict();
export type MapTraceRequest = z.infer<typeof MapTraceRequest>;

export const MapTraceEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    sceneId: z.uuid(),
    traceId: z.string(),
    points: z.array(TokenPosition),
    fromProfileId: z.uuid(),
  })
  .strict();
export type MapTraceEvent = z.infer<typeof MapTraceEvent>;
export const TRACE_EVENTS = { trace: 'map.trace' } as const;
