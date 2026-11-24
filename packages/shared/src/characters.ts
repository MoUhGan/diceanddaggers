import { z } from 'zod';

/**
 * Player-character contracts (API_CONTRACTS.md §8.0, CHARACTER_SHEETS.md §4.1.1) — T2.05.
 *
 * `CharacterFields` is the ONLY editable surface. It is strict, so server-only fields
 * (status, profile, revision, owner, kind, version, review, waiver, selection) are refused
 * as unknown keys rather than silently dropped. Nothing is calculated in Phase 2.
 */

export const CREATION_STATUSES = [
  'draft',
  'ready',
  'pending_review',
  'approved',
  'changes_requested',
  'rejected',
  'retired',
] as const;
export type CreationStatus = (typeof CREATION_STATUSES)[number];

export const COMPLETENESS_PROFILES = ['tabletop-basic-v1', 'freeform-minimal-v1'] as const;
export type CompletenessProfile = (typeof COMPLETENESS_PROFILES)[number];
export const DEFAULT_COMPLETENESS_PROFILE: CompletenessProfile = 'tabletop-basic-v1';

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type Ability = (typeof ABILITIES)[number];
export const SPEED_MODES = ['walk', 'fly', 'swim', 'climb', 'burrow'] as const;
export const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;

export const CHARACTER_NAME_MAX = 80;
export const CHARACTER_LABEL_MAX = 60;
export const APPEARANCE_MAX = 4_000;
export const BACKSTORY_MAX = 8_000;
export const HP_MAX = 9_999;

const label = z.string().trim().max(CHARACTER_LABEL_MAX).nullable();
const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const AbilityScores = z
  .object(
    Object.fromEntries(ABILITIES.map((a) => [a, int(1, 30).nullable()])) as Record<
      Ability,
      z.ZodNullable<z.ZodNumber>
    >,
  )
  .partial()
  .strict();
export type AbilityScores = z.infer<typeof AbilityScores>;

export const Speed = z
  .object({
    walk: int(0, 999).nullable(),
    fly: int(0, 999).nullable(),
    swim: int(0, 999).nullable(),
    climb: int(0, 999).nullable(),
    burrow: int(0, 999).nullable(),
  })
  .partial()
  .strict();
export type Speed = z.infer<typeof Speed>;

/** Every editable field; all optional (a patch). */
export const CharacterFields = z
  .object({
    name: z.string().trim().min(1, 'Give the character a name.').max(CHARACTER_NAME_MAX),
    classLabel: label,
    speciesLabel: label,
    backgroundLabel: label,
    level: int(1, 30).nullable(),
    abilityScores: AbilityScores,
    hpMax: int(1, HP_MAX),
    hpCurrent: int(0, HP_MAX),
    tempHp: int(0, HP_MAX),
    armorClass: int(0, 99).nullable(),
    speed: Speed,
    size: z.enum(SIZES).nullable(),
    appearance: z.string().max(APPEARANCE_MAX),
    backstory: z.string().max(BACKSTORY_MAX),
    portraitAssetId: z.uuid().nullable(),
  })
  .partial()
  .strict();
export type CharacterFields = z.infer<typeof CharacterFields>;

/** `POST …/actors` (a new PC draft owned by the caller): `name` is required. */
export const CreateCharacterRequest = CharacterFields.extend({
  name: CharacterFields.shape.name.unwrap(),
}).strict();
export type CreateCharacterRequest = z.infer<typeof CreateCharacterRequest>;

export const REVIEW_DECISIONS = ['approve', 'request_changes', 'reject'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
export const REVIEW_NOTE_MAX = 1_000;

/**
 * `POST …/actors/:actorId/review` (T2.11). `revision` is the `submittedRevision` the reviewer
 * looked at: a review of anything else is refused, so nobody approves a sheet they did not see.
 */
export const ReviewCharacterRequest = z
  .object({
    decision: z.enum(REVIEW_DECISIONS),
    note: z.string().trim().max(REVIEW_NOTE_MAX).optional(),
    revision: z.number().int().min(0),
  })
  .strict();
export type ReviewCharacterRequest = z.infer<typeof ReviewCharacterRequest>;

/** `PATCH …/actors/:actorId` with `If-Match`. */
export const UpdateCharacterRequest = z.object({ changes: CharacterFields }).strict();
export type UpdateCharacterRequest = z.infer<typeof UpdateCharacterRequest>;

const ReviewView = z
  .object({
    decision: z.enum(['approve', 'request_changes', 'reject']),
    /** Only for the owner and reviewers; otherwise null. */
    note: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

/** Full sheet: owner, DM, co-DM with `actor.manage_all`. */
export const CharacterSheet = z
  .object({
    id: z.uuid(),
    campaignId: z.uuid(),
    ownerProfileId: z.uuid(),
    ownerDisplayName: z.string(),
    name: z.string(),
    classLabel: z.string().nullable(),
    speciesLabel: z.string().nullable(),
    backgroundLabel: z.string().nullable(),
    level: z.number().int().nullable(),
    abilityScores: z.record(z.enum(ABILITIES), z.number().int().nullable()),
    hpMax: z.number().int(),
    hpCurrent: z.number().int(),
    tempHp: z.number().int(),
    armorClass: z.number().int().nullable(),
    speed: z.record(z.enum(SPEED_MODES), z.number().int().nullable()),
    size: z.enum(SIZES).nullable(),
    appearance: z.string(),
    backstory: z.string(),
    portraitAssetId: z.uuid().nullable(),
    /** The player's pick for its token ring, turn-order chip and chat name. */
    tokenColor: z.string().nullable(),
    /** Milestone leveling: the DM has let this character level up to here (null = not now). */
    levelUpTo: z.number().int().nullable(),
    /** Choices made in the character builder, or null for a hand-filled sheet. */
    build: z.lazy(() => CharacterBuildSchema).nullable(),
    /** Spell slots spent, hit dice spent and custom counters (owner request 2026-11-18). */
    resources: z.lazy(() => CharacterResources),
    /** Levels gained after level 1, oldest first (HP and the level-up wizard's choices). */
    levels: z.array(z.lazy(() => LevelEntrySchema)),
    /** An uploaded PDF of an existing sheet (full view only); open it via `…/sheet-pdf`. */
    sheetPdf: z
      .object({ fileName: z.string(), byteSize: z.number().int(), uploadedAt: z.string() })
      .strict()
      .nullable(),
    status: z.enum(CREATION_STATUSES),
    completenessProfile: z.string(),
    submittedRevision: z.number().int().nullable(),
    version: z.number().int(),
    isSelected: z.boolean(),
    latestReview: ReviewView.nullable(),
    updatedAt: z.string(),
  })
  .strict();
export type CharacterSheet = z.infer<typeof CharacterSheet>;

export const HEALTH_BANDS = ['healthy', 'wounded', 'down'] as const;
export type HealthBand = (typeof HEALTH_BANDS)[number];

/** What other players and spectators see (D-4): no numbers, labels, status or text. */
export const CharacterSummary = z
  .object({
    id: z.uuid(),
    ownerProfileId: z.uuid(),
    ownerDisplayName: z.string(),
    name: z.string(),
    portraitAssetId: z.uuid().nullable(),
    healthBand: z.enum(HEALTH_BANDS),
    tokenColor: z.string().nullable(),
    /** Shared with the table (owner decision 2026-11-18): class, and whether this is the one they play. */
    classLabel: z.string().nullable(),
    isSelected: z.boolean(),
    /**
     * The table card (owner decision 2026-11-18): level, AC, speed, scores and the builder's
     * rules choices, so others can see saves and skills. Never HP numbers, notes or backstory.
     */
    stats: z
      .object({
        level: z.number().int().nullable(),
        speciesLabel: z.string().nullable(),
        armorClass: z.number().int().nullable(),
        speed: z.record(z.enum(SPEED_MODES), z.number().int().nullable()),
        abilityScores: z.record(z.enum(ABILITIES), z.number().int().nullable()),
        build: z.lazy(() => CharacterBuildSchema).nullable(),
        levels: z.array(z.lazy(() => LevelEntrySchema)),
      })
      .strict(),
  })
  .strict();
export type CharacterSummary = z.infer<typeof CharacterSummary>;

/** One list entry: the full sheet, or the summary. */
export const CharacterListEntry = z.discriminatedUnion('view', [
  z.object({ view: z.literal('full'), sheet: CharacterSheet }).strict(),
  z.object({ view: z.literal('summary'), summary: CharacterSummary }).strict(),
]);
export type CharacterListEntry = z.infer<typeof CharacterListEntry>;

export const CharacterListResponse = z
  .object({
    data: z.array(CharacterListEntry),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type CharacterListResponse = z.infer<typeof CharacterListResponse>;

export const CharacterResponse = z
  .object({
    data: CharacterListEntry,
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type CharacterResponse = z.infer<typeof CharacterResponse>;

/** D-4 health band: down at 0 HP, wounded at half or less, otherwise healthy. */
export function healthBand(hpCurrent: number, hpMax: number): HealthBand {
  if (hpCurrent <= 0) return 'down';
  return hpCurrent * 2 <= hpMax ? 'wounded' : 'healthy';
}

/**
 * Fields a profile requires that are still empty (API_CONTRACTS.md §8.0 E). Shared, so the
 * editor can show the same list the server enforces at submit time.
 */
export function missingFields(
  profile: string,
  s: Pick<
    CharacterSheet,
    'name' | 'classLabel' | 'level' | 'abilityScores' | 'armorClass' | 'speed'
  >,
): string[] {
  const missing: string[] = [];
  if (!s.name.trim()) missing.push('name');
  if (profile === 'freeform-minimal-v1') return missing;
  if (!s.classLabel?.trim()) missing.push('classLabel');
  if (s.level === null) missing.push('level');
  for (const a of ABILITIES) {
    if (s.abilityScores[a] === null || s.abilityScores[a] === undefined) {
      missing.push(`abilityScores.${a}`);
    }
  }
  if (s.armorClass === null) missing.push('armorClass');
  if (s.speed.walk === null || s.speed.walk === undefined) missing.push('speed.walk');
  return missing; // hpMax always has a value (at least 1)
}

/**
 * DM waivers (T2.12, API_CONTRACTS.md §8.0 C): let one player play with an unfinished
 * character for a limited time. Scoped to a player (optionally one character), expiring,
 * revocable, audited. Never something a player can grant themselves.
 */
export const WAIVER_MAX_DAYS = 30;
export const WAIVER_REASON_MAX = 500;

export const CreateWaiverRequest = z
  .object({
    profileId: z.uuid(),
    /** Limit it to this character (must be the player's own); null = any of theirs. */
    actorId: z.uuid().nullable().optional(),
    reason: z.string().trim().min(1, 'Say why.').max(WAIVER_REASON_MAX),
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export type CreateWaiverRequest = z.infer<typeof CreateWaiverRequest>;

export const Waiver = z
  .object({
    id: z.uuid(),
    profileId: z.uuid(),
    displayName: z.string(),
    actorId: z.uuid().nullable(),
    actorName: z.string().nullable(),
    reason: z.string(),
    expiresAt: z.string(),
    createdAt: z.string(),
    revokedAt: z.string().nullable(),
    /** Not revoked and not yet expired. */
    active: z.boolean(),
  })
  .strict();
export type Waiver = z.infer<typeof Waiver>;

export const WaiverResponse = z
  .object({ data: Waiver, meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export const WaiverListResponse = z
  .object({ data: z.array(Waiver), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type WaiverListResponse = z.infer<typeof WaiverListResponse>;

/**
 * Readiness (T2.13, API_CONTRACTS.md §8.0 C/F). Why a player cannot play yet:
 * no_character → create one; not_selected → choose one; needs_ready → finish and mark it
 * ready; needs_approval → wait for the DM; unplayable → the chosen one was rejected/retired.
 */
export const READINESS_BLOCKERS = [
  'no_character',
  'not_selected',
  'needs_ready',
  'needs_approval',
  'unplayable',
] as const;
export type ReadinessBlocker = (typeof READINESS_BLOCKERS)[number];

/** A full readiness row: reviewers/managers see everyone's; a player sees only their own. */
export const ReadinessRow = z
  .object({
    profileId: z.uuid(),
    displayName: z.string(),
    selectedActor: z
      .object({ id: z.uuid(), name: z.string(), status: z.enum(CREATION_STATUSES) })
      .strict()
      .nullable(),
    ownCharacters: z.number().int().nonnegative(),
    eligible: z.boolean(),
    blocker: z.enum(READINESS_BLOCKERS).nullable(),
    viaWaiver: z.boolean(),
    /** The active waiver covering the chosen character (managers only; null for players). */
    waiver: z
      .object({ id: z.uuid(), expiresAt: z.string(), actorId: z.uuid().nullable() })
      .strict()
      .nullable(),
  })
  .strict();
export type ReadinessRow = z.infer<typeof ReadinessRow>;

const ReadinessRules = {
  completenessProfile: z.enum(COMPLETENESS_PROFILES),
  requiredBeforePlay: z.boolean(),
  approvalRequired: z.boolean(),
};

export const CharacterReadiness = z.discriminatedUnion('view', [
  /** DM, co-DM with characters.review or actor.manage_all: every player in full. */
  z
    .object({ view: z.literal('manager'), ...ReadinessRules, players: z.array(ReadinessRow) })
    .strict(),
  /** Everyone else: my own row (players), and only name + ready for the rest. */
  z
    .object({
      view: z.literal('member'),
      ...ReadinessRules,
      me: ReadinessRow.nullable(),
      party: z.array(z.object({ displayName: z.string(), eligible: z.boolean() }).strict()),
    })
    .strict(),
]);
export type CharacterReadiness = z.infer<typeof CharacterReadiness>;

export const CharacterReadinessResponse = z
  .object({ data: CharacterReadiness, meta: z.object({ requestId: z.string() }).strict() })
  .strict();

/**
 * The level-1 character builder's choices (SRD 5.2.1). Shape only: ids, legality and every
 * derived number are checked and computed by `@vtt/game-engine` on the server.
 */
const Id = z.string().min(1).max(40);
const Score = z.number().int().min(3).max(18);
export const CharacterBuildSchema = z
  .object({
    ruleset: z.literal('srd-5.2.1'),
    classId: Id,
    classSkills: z.array(Id).max(4),
    classEquipment: z.enum(['A', 'B', 'C']),
    classOption: Id.optional(),
    fightingStyle: Id.optional(),
    expertise: z.array(Id).max(2).optional(),
    backgroundId: Id,
    abilityBonus: z.discriminatedUnion('mode', [
      z
        .object({ mode: z.literal('two-one'), plus2: z.enum(ABILITIES), plus1: z.enum(ABILITIES) })
        .strict(),
      z.object({ mode: z.literal('one-one-one') }).strict(),
    ]),
    backgroundEquipment: z.enum(['A', 'B']),
    speciesId: Id,
    speciesOption: Id.optional(),
    size: z.enum(['small', 'medium']).optional(),
    speciesSkill: Id.optional(),
    speciesFeat: Id.optional(),
    skilledSkills: z.array(Id).max(3).optional(),
    abilityMethod: z.enum(['standard', 'point-buy', 'rolled']),
    baseScores: z
      .object({ str: Score, dex: Score, con: Score, int: Score, wis: Score, cha: Score })
      .strict(),
    languages: z.array(z.string().max(40)).max(2),
    alignment: z.string().max(40).optional(),
    cantrips: z.array(Id).max(6).optional(),
    spells: z.array(Id).max(6).optional(),
    spellbook: z.array(Id).max(6).optional(),
    magicInitiate: z
      .object({
        list: z.enum(['cleric', 'druid', 'wizard']),
        cantrips: z.array(Id).max(2),
        spell: Id,
        ability: z.enum(['int', 'wis', 'cha']),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CharacterBuildInput = z.infer<typeof CharacterBuildSchema>;

/** `POST …/actors/:actorId/build` (If-Match required). */
export const ApplyBuildRequest = z.object({ build: CharacterBuildSchema }).strict();

/** `POST …/milestone` (DM): the party may level up to this level. */
export const GrantMilestoneRequest = z.object({ level: z.number().int().min(2).max(20) }).strict();
export const GrantMilestoneResponse = z
  .object({
    data: z.object({ level: z.number().int(), characters: z.array(z.string()) }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/**
 * `POST …/actors/:actorId/level-up` (If-Match): gain one level. HP: the hit die's fixed average or
 * a server roll, plus the Constitution modifier (minimum 1). `hitDie` is needed only when the
 * character was not made with the builder (the builder knows its class).
 */
const AbilityId = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
export const AsiChoiceSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('plus-two'), ability: AbilityId }).strict(),
  z.object({ mode: z.literal('plus-one-one'), first: AbilityId, second: AbilityId }).strict(),
]);
const SpellIds = z.array(z.string().min(1).max(40)).max(30);
/** The level-up wizard's choices (builder-made characters). */
export const LevelChoicesSchema = z
  .object({
    subclass: z.string().min(1).max(60).optional(),
    asi: AsiChoiceSchema.optional(),
    cantrips: SpellIds.optional(),
    spells: SpellIds.optional(),
    spellbook: SpellIds.optional(),
    arcanum: z.string().min(1).max(40).optional(),
  })
  .strict();
export const LevelEntrySchema = LevelChoicesSchema.extend({
  level: z.number().int().min(2).max(20),
  hpGain: z.number().int(),
  hitDie: z.number().int().optional(),
  method: z.string().optional(),
  roll: z.number().int().nullable().optional(),
  conMod: z.number().int().optional(),
}).strip();
export type LevelEntryData = z.infer<typeof LevelEntrySchema>;
export const LevelUpRequest = z
  .object({
    hp: z.enum(['average', 'roll']),
    hitDie: z.union([z.literal(6), z.literal(8), z.literal(10), z.literal(12)]).optional(),
    choices: LevelChoicesSchema.optional(),
  })
  .strict();

/** `POST …/actors/:actorId/spells` (owner request 2026-11-23): change cantrips (drafts) and the prepared list. */
export const SpellEditRequest = z
  .object({
    cantrips: SpellIds,
    prepared: SpellIds,
  })
  .strict();
export type SpellEditRequest = z.infer<typeof SpellEditRequest>;

/** `GET /api/me/characters` (owner request 2026-11-18): my own characters in every campaign I'm in. */
export const MyCharacter = z
  .object({
    id: z.uuid(),
    name: z.string(),
    classLabel: z.string().nullable(),
    level: z.number().int().nullable(),
    status: z.enum(CREATION_STATUSES),
    isSelected: z.boolean(),
    portraitAssetId: z.uuid().nullable(),
    /** Saved to the player's library from this campaign when it was deleted or left. */
    savedFrom: z.string().nullable().optional(),
    campaign: z
      .object({
        id: z.uuid(),
        name: z.string(),
        status: z.string(),
        myRole: z.string(),
        /** In the player's own character library: not at any table yet. */
        isLibrary: z.boolean(),
      })
      .strict(),
    updatedAt: z.string(),
  })
  .strict();
export type MyCharacter = z.infer<typeof MyCharacter>;
export const MyCharactersResponse = z
  .object({ data: z.array(MyCharacter), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type MyCharactersResponse = z.infer<typeof MyCharactersResponse>;

/** `POST /api/me/library`: the player's character library (made on first use). */
export const MyLibraryResponse = z
  .object({
    data: z.object({ campaignId: z.uuid() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/** `POST …/actors/import` (owner request 2026-11-18): copy one of my characters into this campaign. */
export const ImportCharacterRequest = z.object({ sourceActorId: z.uuid() }).strict();

/** A custom counter on the sheet (e.g. Rage 2 per long rest). */
export const ResourceTracker = z
  .object({
    name: z.string().trim().min(1).max(40),
    max: z.number().int().min(1).max(99),
    used: z.number().int().min(0).max(99),
    reset: z.enum(['short', 'long']),
  })
  .strict();
export const CharacterResources = z
  .object({
    /** Spent slots per spell level (index 0 = level 1). */
    slotsUsed: z.array(z.number().int().min(0).max(9)).max(9),
    hitDiceUsed: z.number().int().min(0).max(20),
    trackers: z.array(ResourceTracker).max(20),
  })
  .strict();
export type CharacterResources = z.infer<typeof CharacterResources>;
export const EMPTY_RESOURCES: CharacterResources = { slotsUsed: [], hitDiceUsed: 0, trackers: [] };

/** POST …/actors/:actorId/resources — the owner or the DM. */
export const ResourceRequest = z.discriminatedUnion('op', [
  /** Spend (+1) or regain (-1) a slot of this spell level. */
  z
    .object({
      op: z.literal('slot'),
      level: z.number().int().min(1).max(9),
      delta: z.union([z.literal(1), z.literal(-1)]),
    })
    .strict(),
  /** Use (+1) or regain (-1) one use of a counter. */
  z
    .object({
      op: z.literal('tracker'),
      name: z.string().min(1).max(40),
      delta: z.union([z.literal(1), z.literal(-1)]),
    })
    .strict(),
  /** Replace the list of counters (add / remove / edit). */
  z.object({ op: z.literal('trackers'), trackers: z.array(ResourceTracker).max(20) }).strict(),
  /** Short rest: spend this many hit dice (the server rolls them) and reset short-rest counters. */
  z.object({ op: z.literal('shortRest'), hitDice: z.number().int().min(0).max(20) }).strict(),
  /** Long rest: full HP, all slots back, half your hit dice back, every counter reset. */
  z.object({ op: z.literal('longRest') }).strict(),
]);
export type ResourceRequest = z.infer<typeof ResourceRequest>;
export const ResourceResponse = z
  .object({
    data: z.object({ sheet: z.lazy(() => CharacterSheet), message: z.string() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();

/** Token colours a player can pick for their character (owner request 2026-11-18). */
export const TOKEN_COLORS = {
  blue: 0x3b82f6,
  green: 0x22c55e,
  purple: 0xa855f7,
  teal: 0x14b8a6,
  gold: 0xeab308,
  orange: 0xf97316,
  pink: 0xec4899,
  white: 0xe5e7eb,
} as const;
export type TokenColor = keyof typeof TOKEN_COLORS;
export const TokenColorRequest = z
  .object({ color: z.enum(Object.keys(TOKEN_COLORS) as [TokenColor, ...TokenColor[]]) })
  .strict();
