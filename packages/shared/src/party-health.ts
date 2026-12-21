import { z } from 'zod';

/**
 * The party's health at the table (playtest 2026-12-20: players wanted to see it easily):
 * `GET /api/campaigns/:id/party-health`. The characters the players chose to play, with exact
 * hit points, for every member of the campaign. Nothing else from the sheet, and never the
 * DM's creatures.
 */
export const PartyHealthEntry = z
  .object({
    actorId: z.uuid(),
    name: z.string(),
    classLabel: z.string().nullable(),
    portraitAssetId: z.uuid().nullable(),
    isMine: z.boolean(),
    hp: z
      .object({ current: z.number().int(), max: z.number().int(), temp: z.number().int() })
      .strict(),
  })
  .strict();
export type PartyHealthEntry = z.infer<typeof PartyHealthEntry>;
export const PartyHealthResponse = z
  .object({
    data: z.array(PartyHealthEntry),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type PartyHealthResponse = z.infer<typeof PartyHealthResponse>;
