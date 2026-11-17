import { z } from 'zod';

/**
 * Dice contracts (REALTIME_PROTOCOL.md §8.3) — MVP-1. The client sends only an expression
 * and a mode; every face and total comes from the server.
 */

export const ROLL_MODES = ['public', 'dm_only', 'self_only'] as const;
export type RollMode = (typeof ROLL_MODES)[number];
export const ROLL_REASON_MAX = 200;

export const RollRequestCommand = z
  .object({
    protocolVersion: z.literal(1),
    commandId: z.uuid(),
    campaignId: z.uuid(),
    payload: z
      .object({
        expression: z.string().min(1).max(100),
        reason: z.string().trim().max(ROLL_REASON_MAX).default(''),
        rollMode: z.enum(ROLL_MODES).default('public'),
      })
      .strict(),
  })
  .strict();
export type RollRequestCommand = z.infer<typeof RollRequestCommand>;
export type RollRequestInput = z.input<typeof RollRequestCommand>;

const RolledTerm = z.union([
  z
    .object({
      kind: z.literal('dice'),
      sign: z.union([z.literal(1), z.literal(-1)]),
      count: z.number().int(),
      sides: z.number().int(),
      keep: z
        .object({ mode: z.enum(['kh', 'kl']), n: z.number().int() })
        .strict()
        .optional(),
      faces: z.array(z.number().int()),
      kept: z.array(z.number().int()),
      subtotal: z.number().int(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('constant'),
      sign: z.union([z.literal(1), z.literal(-1)]),
      value: z.number().int(),
    })
    .strict(),
]);

/** One roll as a permitted viewer sees it. */
export const RollEntry = z
  .object({
    id: z.uuid(),
    rolledBy: z.object({ profileId: z.uuid(), displayName: z.string() }).strict(),
    expression: z.string(),
    terms: z.array(RolledTerm),
    modifierTotal: z.number().int(),
    total: z.number().int(),
    rollMode: z.enum(ROLL_MODES),
    reason: z.string(),
    createdAt: z.string(),
  })
  .strict();
export type RollEntry = z.infer<typeof RollEntry>;

/** Server → permitted viewers only. */
export const RollRecordedEvent = z
  .object({ protocolVersion: z.literal(1), campaignId: z.uuid(), roll: RollEntry })
  .strict();
export type RollRecordedEvent = z.infer<typeof RollRecordedEvent>;
export const ROLL_EVENTS = { recorded: 'roll.recorded' } as const;

/** `GET /api/campaigns/:campaignId/rolls` — newest first, only rolls the caller may see. */
export const RollListResponse = z
  .object({ data: z.array(RollEntry), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type RollListResponse = z.infer<typeof RollListResponse>;
