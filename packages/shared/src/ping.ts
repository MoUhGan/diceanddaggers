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
