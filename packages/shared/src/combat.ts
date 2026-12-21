import { z } from 'zod';
import { HEALTH_BANDS } from './characters';

/**
 * Combat lite — MVP-3. One command, `combat.act`, carries one action; the server answers
 * every viewer with `combat.updated` holding the combat as THAT viewer may see it.
 */

export const CONDITION_MAX = 40;

/**
 * The SRD 5.2.1 conditions (plus Concentrating as a reminder), with an icon and a one-line
 * reminder of what they do (owner request 2026-11-18). Custom conditions are still allowed.
 */
export const CONDITIONS = [
  {
    name: 'Blinded',
    icon: 'eye-off',
    summary: "Can't see; attack rolls against it have Advantage, its attacks have Disadvantage.",
  },
  {
    name: 'Charmed',
    icon: 'heart-handshake',
    summary: "Can't attack the charmer; the charmer has Advantage on social checks with it.",
  },
  { name: 'Deafened', icon: 'ear-off', summary: "Can't hear; fails any check that needs hearing." },
  {
    name: 'Exhaustion',
    icon: 'low-battery',
    summary: 'D20 Tests −2 per level, speed −5 ft per level; level 6 is death.',
  },
  {
    name: 'Frightened',
    icon: 'frown',
    summary:
      "Disadvantage on checks and attacks while it can see the source; can't move closer to it.",
  },
  {
    name: 'Grappled',
    icon: 'grab',
    summary: 'Speed 0; Disadvantage on attacks against anyone but the grappler.',
  },
  {
    name: 'Incapacitated',
    icon: 'circle-slash',
    summary: 'No actions, Bonus Actions or Reactions; concentration ends.',
  },
  {
    name: 'Invisible',
    icon: 'ghost',
    summary: 'Its attacks have Advantage; attacks against it have Disadvantage.',
  },
  {
    name: 'Paralyzed',
    icon: 'zap',
    summary: 'Incapacitated, speed 0, fails Str/Dex saves; hits within 5 ft are critical.',
  },
  {
    name: 'Petrified',
    icon: 'mountain',
    summary: 'Turned to stone: incapacitated, resistant to all damage, immune to poison.',
  },
  {
    name: 'Poisoned',
    icon: 'biohazard',
    summary: 'Disadvantage on attack rolls and ability checks.',
  },
  {
    name: 'Prone',
    icon: 'bed',
    summary:
      'Disadvantage on attacks; melee attacks against it have Advantage, ranged Disadvantage.',
  },
  {
    name: 'Restrained',
    icon: 'link',
    summary: 'Speed 0; Disadvantage on attacks and Dex saves; attacks against it have Advantage.',
  },
  {
    name: 'Stunned',
    icon: 'circle-dashed',
    summary: 'Incapacitated, fails Str/Dex saves; attacks against it have Advantage.',
  },
  {
    name: 'Unconscious',
    icon: 'moon',
    summary: 'Incapacitated and Prone, drops what it holds; hits within 5 ft are critical.',
  },
  {
    name: 'Concentrating',
    icon: 'brain',
    summary: 'Keeping a spell going: a Con save (DC 10 or half the damage) when damaged.',
  },
] as const;
const CONDITION_BY_NAME = new Map<string, (typeof CONDITIONS)[number]>(
  CONDITIONS.map((c) => [c.name.toLowerCase(), c]),
);
/** Icon + reminder for a condition name (custom ones get a generic marker). */
export const conditionInfo = (name: string) =>
  CONDITION_BY_NAME.get(name.trim().toLowerCase()) ?? { name, icon: 'circle', summary: '' };

/** Rounds left per condition name (only timed conditions are listed). */
const ConditionRounds = z.record(
  z.string().trim().min(1).max(CONDITION_MAX),
  z.number().int().min(1).max(100),
);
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
      /**
       * The SRD creature whose stats it uses when its name is not one (a story's invented
       * creature with a similar stand-in); ignored unless it names an SRD creature.
       */
      statBlock: z.string().trim().max(120).nullable().default(null),
      /** Once a fight is on, the DM must confirm each newcomer (owner request 2026-11-28). */
      confirmed: z.boolean().default(false),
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
      /** Timed conditions: rounds left; counted down at the start of the creature's turn. */
      conditionRounds: ConditionRounds.optional(),
      isHidden: z.boolean().optional(),
      notes: z.string().max(1000).optional(),
      /** DM: the creature's token now (it was put on another map); its moves count from here. */
      tokenId: z.uuid().optional(),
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
  /** Set temporary HP (they don't stack: the new value replaces the old). DM, or a player for their own. */
  z
    .object({
      action: z.literal('tempHp'),
      combatantId: z.uuid(),
      value: z.number().int().min(0).max(9999),
    })
    .strict(),
  /** A death saving throw, rolled on the server (player character at 0 HP; its player or the DM). */
  z.object({ action: z.literal('deathSave'), combatantId: z.uuid() }).strict(),
  /** Dash: doubles this turn's movement (its player on their turn, or the DM). */
  z.object({ action: z.literal('dash'), combatantId: z.uuid() }).strict(),
  /**
   * A bonus-action class feature that takes effect (owner request 2026-11-30): Second Wind
   * heals, Rage starts raging, Cunning Action Dashes / Disengages / Hides. Costs the bonus
   * action; limited uses come from the character's trackers.
   */
  z
    .object({
      action: z.literal('feature'),
      combatantId: z.uuid(),
      feature: z.enum(['second-wind', 'rage', 'cunning-dash', 'cunning-disengage', 'cunning-hide']),
    })
    .strict(),
  /**
   * Use part of the turn: 'attack' (one attack of the Attack action; the first one spends the
   * action, Extra Attack / Multiattack give more), 'action', 'bonus' or 'reaction'.
   */
  z
    .object({
      action: z.literal('spend'),
      combatantId: z.uuid(),
      kind: z.enum(['attack', 'action', 'bonus', 'reaction']),
      /** What it was spent on, for the DM's rule prompts (e.g. "spell:1:Healing Word"). */
      note: z.string().trim().max(80).default(''),
    })
    .strict(),
  /** DM: ask a player for a roll off their turn ("Dexterity save"); one roll is allowed. */
  z
    .object({
      action: z.literal('requestRoll'),
      combatantId: z.uuid(),
      label: z.string().trim().min(1).max(60),
    })
    .strict(),
  /**
   * Do something to targets and let the server resolve it (owner decision 2026-11-18):
   * it spends the action (and spell slot), rolls to hit against each target's AC (or their
   * saving throw), rolls damage or healing, and changes HP. The rolls go to the log.
   */
  z
    .object({
      action: z.literal('resolve'),
      attackerId: z.uuid(),
      targetIds: z.array(z.uuid()).min(1).max(20),
      use: z.discriminatedUnion('kind', [
        z
          .object({
            kind: z.literal('weapon'),
            name: z.string().min(1).max(60),
            /**
             * The Light weapon's extra attack (SRD 5.2.1): a Bonus Action after attacking with a
             * Light weapon this turn, with a different Light weapon (owner request 2026-11-30).
             */
            offhand: z.boolean().optional(),
          })
          .strict(),
        z
          .object({
            kind: z.literal('spell'),
            id: z.string().min(1).max(80),
            /** True Strike: the weapon it is cast with. */
            weapon: z.string().min(1).max(60).optional(),
          })
          .strict(),
        z.object({ kind: z.literal('monster'), name: z.string().min(1).max(80) }).strict(),
      ]),
      edge: z.enum(['normal', 'adv', 'dis']).default('normal'),
      /** An opportunity attack: costs the reaction (works off-turn). */
      asReaction: z.boolean().default(false),
      /** The targets' cover (SRD): +2 / +5 to AC and Dexterity saves. */
      cover: z.enum(['none', 'half', 'three-quarters']).default('none'),
      /** DM: keep the rolls between the DM and the roller. */
      secret: z.boolean().default(false),
      /**
       * Roll the damage of a hit as its own click (owner request 2026-12-01): a hit is held
       * until the 'damage' action rolls it.
       */
      deferDamage: z.boolean().default(false),
    })
    .strict(),
  /** Roll the damage of the attacker's next held hit (see resolve's deferDamage). */
  z.object({ action: z.literal('damage'), combatantId: z.uuid() }).strict(),
  /** Dodge, Disengage or Help (SRD 5.2.1 actions): spends the action, marks it until its next turn. */
  z
    .object({
      action: z.literal('standard'),
      combatantId: z.uuid(),
      kind: z.enum(['dodge', 'disengage', 'help']),
    })
    .strict(),
  /**
   * DM: balance the monsters' HP for the party in the fight (SRD XP budget per character):
   * 'low' | 'moderate' | 'high', or 'off' to put their HP back. Re-applied as creatures join.
   */
  z
    .object({ action: z.literal('balance'), target: z.enum(['off', 'low', 'moderate', 'high']) })
    .strict(),
  /** DM: bring a character at 0 HP (e.g. stable after three successes) back with 1 HP. */
  z
    .object({
      action: z.literal('revive'),
      combatantId: z.uuid(),
      /** How a DEAD character came back (Revivify, a deal with a god …); for the log. */
      how: z.string().trim().max(80).optional(),
    })
    .strict(),
  /**
   * DM: what happens now the fight is decided. 'keep' plays on; 'rescue' / 'divine' play on
   * (help arrives / a revival); 'captured' / 'robbed' end it with the dying waking at 1 HP;
   * 'tpk' ends the tale; 'victory' ends a won fight.
   */
  z
    .object({
      action: z.literal('outcome'),
      choice: z.enum([
        'keep',
        'rescue',
        'divine',
        'captured',
        'robbed',
        'tpk',
        'victory',
        // Any time, nobody needs to be down (owner request 2026-11-20):
        'enemies_fled',
        'surrendered',
        'peace',
        'heroes_fled',
        'ended',
      ]),
    })
    .strict(),
  /** DM: the knockdown house rule for this campaign (see KNOCKDOWN_RULES). */
  z
    .object({
      action: z.literal('houseRule'),
      knockdownRule: z.enum(['none', 'exhaustion', 'rising_dc']),
    })
    .strict(),
  /** DM: whether the Light weapon's extra (off-hand) attack is allowed in this campaign. */
  z.object({ action: z.literal('offhandRule'), allowed: z.boolean() }).strict(),
  /** DM: undo the HP changes of the last resolved action. */
  z.object({ action: z.literal('undo') }).strict(),
  /** DM: give back a spent action, bonus action or reaction. */
  z
    .object({
      action: z.literal('restore'),
      combatantId: z.uuid(),
      kind: z.enum(['action', 'bonus', 'reaction']),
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
      /**
       * Scope 'mine' only: the d20 the player rolled on their own physical dice (owner request
       * 2026-11-23); the server adds their initiative bonus. Without it the server rolls.
       */
      natural: z.number().int().min(1).max(20).optional(),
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
    hp: z
      .object({ current: z.number().int(), max: z.number().int(), temp: z.number().int() })
      .strict()
      .nullable(),
    /** Everyone else gets a band (null when HP is not tracked). */
    health: z.enum(HEALTH_BANDS).nullable(),
    /** What is left of its turn: action (and attacks left in it), bonus action, reaction. */
    economy: z
      .object({
        actionUsed: z.boolean(),
        attacksLeft: z.number().int(),
        attacksPerAction: z.number().int(),
        bonusUsed: z.boolean(),
        reactionUsed: z.boolean(),
        /** What was spent this turn, in order. */
        log: z.array(z.object({ kind: z.string(), note: z.string() }).strict()),
      })
      .strict(),
    /** DM: the SRD stat block it uses (it may have been renamed). */
    statBlock: z.string().nullable(),
    /** DM and the owner: a roll the DM asked for, still to be made. */
    rollRequest: z.object({ label: z.string() }).strict().nullable(),
    /** Hits whose damage is still to be rolled, oldest first (the whole table sees them). */
    pendingDamage: z
      .array(
        z
          .object({ target: z.string(), with: z.string(), dice: z.string(), crit: z.boolean() })
          .strict(),
      )
      .default([]),
    /** DM and the owner: a player character's class and level (for rule prompts). */
    pc: z.object({ classId: z.string().nullable(), level: z.number().int() }).strict().nullable(),
    /** Player characters: movement this turn in feet (speed doubles with Dash). */
    movement: z
      .object({ usedFt: z.number().int(), speedFt: z.number().int(), dashed: z.boolean() })
      .strict()
      .nullable(),
    /**
     * DM view only: the DM's creature's movement this turn (its SRD walking speed), so its
     * drags stop at its speed like a player's (owner request 2026-11-20). Absent for players.
     */
    creatureMovement: z
      .object({ usedFt: z.number().int(), speedFt: z.number().int(), dashed: z.boolean() })
      .strict()
      .nullable()
      .optional(),
    /** A player character at 0 HP: its death saves (null otherwise). */
    deathSaves: z
      .object({
        successes: z.number().int(),
        failures: z.number().int(),
        lastRoll: z.number().int().nullable(),
        /** The number to beat (10, or higher under the rising-DC house rule). */
        dc: z.number().int().optional(),
      })
      .strict()
      .nullable(),
    conditions: z.array(z.string()),
    /** Rounds left for timed conditions (names from `conditions`). */
    conditionRounds: z.record(z.string(), z.number().int()),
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
    /** DM: the last resolved action can be undone. */
    canUndo: z.boolean(),
    /**
     * End of the fight (owner request 2026-11-20). 'victory': every enemy is down;
     * 'fallen': no hero can act. `outcomeOpen`: decided, and the DM has not chosen what
     * happens yet (turns wait). `aftermath`: how it ended, shown until the DM closes it.
     */
    outcome: z.enum(['none', 'victory', 'fallen']).optional(),
    outcomeOpen: z.boolean().optional(),
    aftermath: z
      .enum([
        'victory',
        'captured',
        'robbed',
        'tpk',
        'enemies_fled',
        'surrendered',
        'peace',
        'heroes_fled',
        'ended',
      ])
      .nullable()
      .optional(),
    /** DM: the SRD XP of the defeated creatures (shown on a victory). */
    victoryXp: z.number().int().nullable().optional(),
    /** The campaign's knockdown house rule (everyone may know it). */
    knockdownRule: z.enum(['none', 'exhaustion', 'rising_dc']).optional(),
    /** Off-hand attacks are allowed (the official rule) unless the DM switched them off. */
    offhandAttacks: z.boolean().optional(),
    /** DM: auto-balance setting and what it did. */
    balance: z
      .object({ target: z.enum(['low', 'moderate', 'high']), note: z.string() })
      .strict()
      .nullable(),
    /** The battle log, newest first, as this viewer may read it. */
    log: z.array(
      z
        .object({
          id: z.uuid(),
          round: z.number().int(),
          text: z.string(),
          /** This line's damage dropped an enemy to 0 HP: the "who downed whom" banner. */
          down: z
            .object({ by: z.string(), with: z.string(), target: z.string() })
            .strict()
            .nullable()
            .default(null),
          at: z.string(),
        })
        .strict(),
    ),
    /** In turn order (initiative high → low). */
    combatants: z.array(CombatantView),
  })
  .strict();
export type CombatView = z.infer<typeof CombatView>;

/**
 * The DM's bulk initiative roll (owner request 2026-11-30): one d20 per fighter, thrown
 * together in different colours. Sent only to those who run the fight, in fighter order.
 */
export const InitiativeThrow = z
  .array(
    z
      .object({
        combatantId: z.uuid(),
        name: z.string(),
        d20: z.number().int().min(1).max(20),
        bonus: z.number().int(),
        total: z.number().int(),
      })
      .strict(),
  )
  .max(50);
export type InitiativeThrow = z.infer<typeof InitiativeThrow>;

export const CombatUpdatedEvent = z
  .object({
    protocolVersion: z.literal(1),
    campaignId: z.uuid(),
    combat: CombatView.nullable(),
    initiativeThrow: InitiativeThrow.optional(),
  })
  .strict();
export type CombatUpdatedEvent = z.infer<typeof CombatUpdatedEvent>;
export const COMBAT_EVENTS = { updated: 'combat.updated' } as const;

/** `GET /api/campaigns/:campaignId/combat` — null when no combat is running. */
export const CombatResponse = z
  .object({ data: CombatView.nullable(), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type CombatResponse = z.infer<typeof CombatResponse>;

/**
 * A character's death, as the Memorial shows it (owner request 2026-11-20). Members of the
 * campaign may read it; only the DM side writes `lastWords`.
 */
export const DeathRecord = z
  .object({
    id: z.uuid(),
    name: z.string(),
    cause: z.enum(['saves', 'massive', 'damage']),
    details: z
      .object({
        classLabel: z.string().nullable().optional(),
        level: z.number().int().nullable().optional(),
        killedBy: z.string().nullable().optional(),
        weapon: z.string().nullable().optional(),
        damage: z.number().int().nullable().optional(),
        damageType: z.string().nullable().optional(),
        round: z.number().int().nullable().optional(),
        natOnes: z.number().int().optional(),
      })
      .passthrough(),
    funnyLine: z.string(),
    lastWords: z.string(),
    diedAt: z.string(),
    revivedAt: z.string().nullable(),
    revivedHow: z.string().nullable(),
  })
  .strict();
export type DeathRecord = z.infer<typeof DeathRecord>;
export const MemorialResponse = z.object({ data: z.array(DeathRecord) }).strict();
export const UpdateDeathRequest = z.object({ lastWords: z.string().trim().max(300) }).strict();
