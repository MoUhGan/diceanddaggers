import { z } from 'zod';

/**
 * The backpack (owner request 2026-11-22; T3.05): a character's items and coins.
 *   GET  /api/campaigns/:campaignId/actors/:actorId/backpack — the owner or the DM side.
 *   POST /api/campaigns/:campaignId/actors/:actorId/backpack — one change (BackpackRequest).
 */
export const BACKPACK_ITEM_KINDS = [
  'weapon',
  'armor',
  'shield',
  'magic',
  'potion',
  'gear',
  'tool',
  'ammo',
  'treasure',
  'other',
] as const;
export const BackpackItemKind = z.enum(BACKPACK_ITEM_KINDS);
export type BackpackItemKind = z.infer<typeof BackpackItemKind>;

export const COIN_KINDS = ['cp', 'sp', 'ep', 'gp', 'pp'] as const;
export type CoinKind = (typeof COIN_KINDS)[number];
/** Copper pieces per coin (SRD 5.2.1). */
export const COIN_CP: Record<CoinKind, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 };

const coin = z.number().int().min(0).max(10_000_000);
export const Purse = z.object({ cp: coin, sp: coin, ep: coin, gp: coin, pp: coin }).strict();
export type Purse = z.infer<typeof Purse>;

const itemName = z.string().trim().min(1).max(120);
const weight = z.number().min(0).max(100_000).nullable();
const value = z.number().int().min(0).max(1_000_000_000).nullable();

export const BackpackItem = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: BackpackItemKind,
    quantity: z.number().int(),
    /** Pounds per item. */
    weightLb: z.number().nullable(),
    /** Copper pieces per item. */
    valueCp: z.number().int().nullable(),
    equipped: z.boolean(),
    attuned: z.boolean(),
    notes: z.string(),
  })
  .strict();
export type BackpackItem = z.infer<typeof BackpackItem>;

export const Backpack = z
  .object({
    items: z.array(BackpackItem),
    purse: Purse,
    /** The purse/backpack revision (each change bumps it). */
    version: z.number().int(),
    /** At most this many attuned magic items. */
    attuneMax: z.number().int(),
  })
  .strict();
export type Backpack = z.infer<typeof Backpack>;

const itemFields = {
  name: itemName,
  kind: BackpackItemKind,
  quantity: z.number().int().min(0).max(9999),
  weightLb: weight,
  valueCp: value,
  equipped: z.boolean(),
  attuned: z.boolean(),
  notes: z.string().trim().max(2000),
};

export const BackpackRequest = z.discriminatedUnion('op', [
  /** Put a new item in the backpack. */
  z
    .object({
      op: z.literal('add'),
      item: z
        .object({
          ...itemFields,
          kind: BackpackItemKind.optional(),
          quantity: itemFields.quantity.optional(),
          weightLb: weight.optional(),
          valueCp: value.optional(),
          equipped: z.boolean().optional(),
          attuned: z.boolean().optional(),
          notes: itemFields.notes.optional(),
        })
        .strict(),
    })
    .strict(),
  /** Change some fields of one item. */
  z
    .object({
      op: z.literal('update'),
      id: z.uuid(),
      changes: z.object(itemFields).partial().strict(),
    })
    .strict(),
  /** Take an item out of the backpack. */
  z.object({ op: z.literal('remove'), id: z.uuid() }).strict(),
  /** Add (+) or spend (−) coins; the purse never goes below zero. */
  z
    .object({
      op: z.literal('coins'),
      delta: z
        .object({
          cp: z.number().int().optional(),
          sp: z.number().int().optional(),
          ep: z.number().int().optional(),
          gp: z.number().int().optional(),
          pp: z.number().int().optional(),
        })
        .strict(),
    })
    .strict(),
]);
export type BackpackRequest = z.infer<typeof BackpackRequest>;

export const BackpackResponse = z
  .object({
    data: z.object({ backpack: Backpack, message: z.string() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/**
 * DM: give an item and/or coins to one or more characters at once (owner request
 * 2026-11-22). POST /api/campaigns/:campaignId/loot — the DM side only. Coins go to each
 * character, or are split between them ('split': leftovers go one by one from the first).
 */
export const LootRequest = z
  .object({
    actorIds: z.array(z.uuid()).min(1).max(12),
    item: z
      .object({
        name: itemName,
        kind: BackpackItemKind.optional(),
        quantity: z.number().int().min(1).max(9999),
        notes: z.string().trim().max(2000).optional(),
        valueCp: value.optional(),
      })
      .strict()
      .optional(),
    coins: Purse.partial().optional(),
    coinMode: z.enum(['each', 'split']).default('each'),
  })
  .strict()
  .refine(
    (r) => !!r.item || Object.values(r.coins ?? {}).some((n) => (n ?? 0) > 0),
    'Give an item or some coins.',
  );
export type LootRequest = z.input<typeof LootRequest>;

export const LootResponse = z
  .object({
    data: z
      .object({
        /** What each character received, in plain words. */
        given: z.array(
          z.object({ actorId: z.uuid(), name: z.string(), text: z.string() }).strict(),
        ),
        message: z.string(),
      })
      .strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/**
 * Magic item wishes (owner request 2026-11-22): a player asks for up to three magic items
 * for their character (an SRD item or their own idea). Optional. Owner + DM side only.
 *   GET/PUT …/actors/:actorId/wishes — read / replace the list (the owner, or the DM side)
 *   POST    …/wishes/:wishId/status  — the DM: planned / declined / new
 *   GET     /api/campaigns/:id/wishes — the DM: every character's wishes
 */
export const MAX_WISHES = 3;
export const WISH_STATUSES = ['new', 'planned', 'declined'] as const;
export const WishStatus = z.enum(WISH_STATUSES);
export type WishStatus = z.infer<typeof WishStatus>;

export const Wish = z
  .object({
    id: z.uuid(),
    srdItemId: z.string().nullable(),
    wish: z.string(),
    reason: z.string(),
    status: WishStatus,
  })
  .strict();
export type Wish = z.infer<typeof Wish>;

export const WishInput = z
  .object({
    /** Keep an existing wish (and the DM's mark on it) by sending its id. */
    id: z.uuid().optional(),
    srdItemId: z
      .string()
      .regex(/^[a-z0-9-]{1,80}$/)
      .nullable()
      .default(null),
    wish: z.string().trim().min(1).max(200),
    reason: z.string().trim().max(500).default(''),
  })
  .strict();
export const WishSetRequest = z.object({ wishes: z.array(WishInput).max(MAX_WISHES) }).strict();
export type WishSetRequest = z.input<typeof WishSetRequest>;
export const WishStatusRequest = z.object({ status: WishStatus }).strict();

export const WishListResponse = z
  .object({
    data: z.object({ wishes: z.array(Wish) }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

export const CampaignWishesResponse = z
  .object({
    data: z
      .object({
        characters: z.array(
          z
            .object({
              actorId: z.uuid(),
              name: z.string(),
              classLabel: z.string().nullable(),
              ownerDisplayName: z.string(),
              wishes: z.array(Wish),
            })
            .strict(),
        ),
      })
      .strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/** One backpack item's own fields (no ids): used by character files. */
export const BackpackItemFields = z.object(itemFields).strict();
export type BackpackItemFields = z.infer<typeof BackpackItemFields>;

/**
 * "The DM gave you …" pop-ups (owner request 2026-12-02). GET /api/campaigns/:campaignId/
 * loot/notices: this viewer's own gifts not yet dismissed, oldest first. POST …/loot/notices/
 * seen {ids}: dismiss them (only the viewer's own; other ids are ignored).
 */
export const LootNotice = z
  .object({
    id: z.uuid(),
    actorId: z.uuid(),
    /** The character who received it. */
    characterName: z.string(),
    /** What was given, e.g. "+1 Longsword and 50 GP". */
    text: z.string(),
    at: z.string(),
  })
  .strict();
export type LootNotice = z.infer<typeof LootNotice>;
export const LootNoticesResponse = z
  .object({
    data: z.array(LootNotice),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export const LootNoticesSeenRequest = z.object({ ids: z.array(z.uuid()).min(1).max(20) }).strict();
