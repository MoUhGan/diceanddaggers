import { z } from 'zod';

/**
 * Minimal actor listing for token assignment (T2.34). Scene managers only for now; the
 * player-facing character endpoints arrive with Milestone 2C (T2.05). Carries no sheet
 * data, HP or notes — only what is needed to pick "whose token is this".
 */
export const ActorSummary = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(['pc', 'npc', 'monster', 'companion']),
    ownerProfileId: z.uuid().nullable(),
    ownerDisplayName: z.string().nullable(),
  })
  .strict();
export type ActorSummary = z.infer<typeof ActorSummary>;

export const ActorListResponse = z
  .object({ data: z.array(ActorSummary), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type ActorListResponse = z.infer<typeof ActorListResponse>;
