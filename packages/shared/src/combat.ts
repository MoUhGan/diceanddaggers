import { z } from 'zod';
import { HEALTH_BANDS } from './characters';

/**
 * Combat lite — MVP-3. One command, `combat.act`, carries one action; the server answers
 * every viewer with `combat.updated` holding the combat as THAT viewer may see it.
 */

export const CONDITION_MAX = 40;
const Name = z.string().trim().min(1).max(120);
const Conditions = z.array(z.string().trim().min(1).max(CONDITION_MAX)).max(12);
const Init = z.number().int().min(-50).max(100);
const Hp = z.number().int().min(1).max(9999);

export const CombatAction = z.discriminatedUnion('action', [
  /** DM: start a combat; optionally add every token on the scene in play. */
  z.object({ action: z.literal('start'), addSceneTokens: z.boolean().default(true) }).strict(),
  z
    .object({
      action: z.literal('add'),
      name: Name,
      tokenId: z.uuid().nullable().default(null),
      initiative: Init.nullable().default(null),
      hpMax: Hp.nullable().default(null),
      isHidden: z.boolean().default(false),
    })
    .strict(),
  /** DM: any field. A player: `initiative` of their own character only. */
  z
    .object({
      action: z.literal('update'),
      combatantId: z.uuid(),
      name: Name.optional(),
      initiative: Init.nullable().optional(),
      hpMax: Hp.nullable().optional(),
      conditions: Conditions.optional(),
      isHidden: z.boolean().optional(),
      notes: z.string().max(1000).optional(),
    })
    .strict(),
  /** Damage (negative) or healing (positive). DM, or a player for their own character. */
  z
    .object({
      action: z.literal('hp'),
      combatantId: z.uuid(),
      delta: z.number().int().min(-9999).max(9999),
    })
    .strict(),
  z.object({ action: z.literal('remove'), combatantId: z.uuid() }).strict(),
  /** DM; or the player whose character is acting may end their own turn (`next`). */
  z.object({ action: z.literal('turn'), direction: z.enum(['next', 'prev']) }).strict(),
  z.object({ action: z.literal('end') }).strict(),
  /**
   * Roll initiative on the server: d20 + each combatant's initiative bonus (SRD Dexterity for
   * monsters, the character sheet for player characters). DM: 'missing' (only those without
   * one), 'all', 'monsters' or 'party'. A player: 'mine' (their own characters only).
   */
  z
    .object({
      action: z.literal('rollInitiative'),
      scope: z.enum(['missing', 'all', 'monsters', 'party', 'mine']).default('missing'),
    })
    .strict(),
]);
export type CombatAction = z.infer<typeof CombatAction>;

export const CombatActCommand = z
  .object({
    protocolVersion: z.literal(1),
    commandId: z.uuid(),
    campaignId: z.uuid(),
    /** The combat's version; required for `turn` so two clicks never skip a turn. */
    expectedVersion: z
      .string()
      .regex(/^[0-9]{1,19}$/)
      .optional(),
    payload: CombatAction,
  })
  .strict();
export type CombatActCommand = z.infer<typeof CombatActCommand>;

export const CombatantView = z
  .object({
    id: z.uuid(),
    name: z.string(),
    initiative: z.number().int().nullable(),
    tokenId: z.uuid().nullable(),
    /** This viewer's own character. */
    isMine: z.boolean(),
    /** Exact HP: managers, and the owner of the character. */
    hp: z.object({ current: z.number().int(), max: z.number().int() }).strict().nullable(),
    /** Everyone else gets a band (null when HP is not tracked). */
    health: z.enum(HEALTH_BANDS).nullable(),
    conditions: z.array(z.string()),
    /** Managers only. */
    isHidden: z.boolean().optional(),
    notes: z.string().optional(),
  })
  .strict();
export type CombatantView = z.infer<typeof CombatantView>;

export const CombatView = z
  .object({
    round: z.number().int(),
    /** null when nobody visible to this viewer is acting. */
    activeCombatantId: z.uuid().nullable(),
    version: z.number().int(),
    canManage: z.boolean(),
    /** In turn order (initiative high → low). */
    combatants: z.array(CombatantView),
  })
  .strict();
export type CombatView = z.infer<typeof CombatView>;

export const CombatUpdatedEvent = z
  .object({ protocolVersion: z.literal(1), campaignId: z.uuid(), combat: CombatView.nullable() })
  .strict();
export type CombatUpdatedEvent = z.infer<typeof CombatUpdatedEvent>;
export const COMBAT_EVENTS = { updated: 'combat.updated' } as const;

/** `GET /api/campaigns/:campaignId/combat` — null when no combat is running. */
export const CombatResponse = z
  .object({ data: CombatView.nullable(), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type CombatResponse = z.infer<typeof CombatResponse>;
