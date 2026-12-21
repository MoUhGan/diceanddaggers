import { z } from 'zod';

/**
 * The DM's campaign story (owner request 2026-11-17): theme + tone, then chapters (phases),
 * each with locations, encounters, NPCs, items, secrets and outcomes. One JSON document per
 * campaign — the same shape is the downloadable template, the uploaded file and the AI's
 * output. DM-only: players never receive it.
 *
 * Upload-friendly: most fields default to empty, ids are optional (the server assigns them).
 */

export const STORY_SCHEMA_VERSION = 1;
const T = (max: number) => z.string().trim().max(max).default('');
const Id = z.string().trim().min(1).max(40).optional();

/**
 * What defeated enemies drop or guard (owner request 2026-11-22): coins, gear, potions, clues,
 * and the heroes' magic items when one is looted in a fight.
 */
export const StoryLoot = z
  .object({
    name: z.string().trim().min(1).max(120),
    /** How many or how much: "3", "2d6 gp", "a pouch". */
    amount: T(60),
    /** Which enemy carries it ("the Bandit Captain"); empty means the encounter's hoard. */
    droppedBy: T(120),
    /** One of the chapter's magic items for the heroes (the same name as in Items). */
    magic: z.boolean().default(false),
    notes: T(500),
  })
  .strict();
export type StoryLoot = z.infer<typeof StoryLoot>;

/**
 * DM help (owner request 2026-12-20): short coaching beside a scene or a battle, kept apart
 * from the story text. Every part may be empty; older stories have none.
 */
export const StorySceneHelp = z
  .object({
    /** What the DM does or says first. */
    now: T(1500),
    /** A nudge when the players get stuck. */
    stuck: T(1500),
    /** How to bring them back when they wander off. */
    offTrack: T(1500),
    /** When to ask for a roll, which one, and what happens if it fails. */
    rolls: T(1500),
  })
  .strict();
export type StorySceneHelp = z.infer<typeof StorySceneHelp>;
export const NO_SCENE_HELP: StorySceneHelp = { now: '', stuck: '', offTrack: '', rolls: '' };

export const StoryBattleHelp = z
  .object({
    /** What the enemies do on their turns, in plain words. */
    run: T(1500),
    /** How to ease off (or push harder) while the fight is going. */
    adjust: T(1500),
  })
  .strict();
export type StoryBattleHelp = z.infer<typeof StoryBattleHelp>;
export const NO_BATTLE_HELP: StoryBattleHelp = { run: '', adjust: '' };

/** How often the DM has run a game: how much DM help the story writer adds ('' = not asked). */
export const DmExperience = z.enum(['', 'first', 'some', 'many']);
export type DmExperience = z.infer<typeof DmExperience>;
/** How experienced the players are ('' = not asked). */
export const PlayerExperience = z.enum(['', 'new', 'mixed', 'seasoned']);
export type PlayerExperience = z.infer<typeof PlayerExperience>;

export const StoryEncounter = z
  .object({
    id: Id,
    name: T(120),
    /** "4 Bandit, 1 Bandit Captain": SRD names get stat blocks and the Run button. */
    monsters: T(500),
    difficulty: T(60),
    notes: T(2000),
    loot: z.array(StoryLoot).max(12).default([]),
    help: StoryBattleHelp.default(NO_BATTLE_HELP),
  })
  .strict();

export const StoryLocation = z
  .object({
    id: Id,
    name: z.string().trim().min(1).max(120),
    description: T(4000),
    /** Boxed text the DM reads to the players on arrival. */
    readAloud: T(4000),
    dmNotes: T(4000),
    encounters: z.array(StoryEncounter).max(12).default([]),
    /** The map scene built for this place (owner request 2026-11-24: scenes from the story). */
    sceneId: z.uuid().optional(),
  })
  .strict();

export const StoryNpc = z
  .object({
    id: Id,
    name: z.string().trim().min(1).max(120),
    role: T(200),
    description: T(2000),
    motive: T(1000),
    secret: T(1000),
  })
  .strict();

export const StoryItem = z
  .object({
    id: Id,
    name: z.string().trim().min(1).max(120),
    description: T(2000),
    purpose: T(1000),
    /** The party needs this to progress. */
    required: z.boolean().default(false),
    /**
     * A magic item meant for one of the player characters (owner request 2026-11-22): the AI
     * writes one per player, each found or looted at a story moment. Highlighted for the DM.
     */
    magic: z.boolean().default(false),
    /** common | uncommon | rare | very rare | legendary (free text, short). */
    rarity: T(30),
    attunement: z.boolean().default(false),
    /** What it does, in plain game terms. */
    effect: T(2000),
    /** Where and how the party finds or loots it. */
    foundHow: T(1000),
  })
  .strict();

export const StorySecret = z
  .object({
    id: Id,
    text: z.string().trim().min(1).max(2000),
    howToFind: T(1000),
  })
  .strict();

/**
 * The chapter's one meeting (owner request 2026-11-22): an NPC the party questions or
 * investigates to get information or a magic item. Empty in older stories.
 */
export const StoryMeeting = z
  .object({
    /** Who they meet. */
    npc: T(120),
    where: T(120),
    /** How it starts: what the players see (can be read aloud). */
    setup: T(2000),
    /** What the NPC wants. */
    wants: T(1000),
    /** What they know: the information the party can learn. */
    knows: T(2000),
    /** What they can hand over: a clue, an item, a magic item. */
    gives: T(1000),
    /** How the party gets it: persuade, trick, a favour, checks with DCs. */
    howToGet: T(1000),
  })
  .strict();
export type StoryMeeting = z.infer<typeof StoryMeeting>;
const NO_MEETING = { npc: '', where: '', setup: '', wants: '', knows: '', gives: '', howToGet: '' };

/** One step of a chapter, in play order. */
/**
 * What a scene is for, shown big and clear to the DM (playtest 2026-12-20: it was not clear
 * whether a scene was for investigating or for fighting). '' = not said (older stories).
 */
export const SCENE_KINDS = {
  fight: { label: 'Fight', icon: 'swords', tip: 'Time to fight: start combat when it begins.' },
  talk: {
    label: 'Talk',
    icon: 'speech',
    tip: 'No fight planned: play the people and let the heroes talk.',
  },
  investigate: {
    label: 'Investigate',
    icon: 'search',
    tip: 'No fight planned: let the heroes look around and find the clues.',
  },
  explore: {
    label: 'Explore',
    icon: 'compass',
    tip: 'No fight planned: describe the way and let the heroes choose where to go.',
  },
  puzzle: {
    label: 'Puzzle or danger',
    icon: 'brain',
    tip: 'No fight planned: a problem or hazard for the heroes to solve.',
  },
} as const;
export const StorySceneKind = z.enum(['', 'fight', 'talk', 'investigate', 'explore', 'puzzle']);
export type StorySceneKind = z.infer<typeof StorySceneKind>;

export const StoryScene = z
  .object({
    id: Id,
    title: z.string().trim().min(1).max(160),
    /** Where it happens: the name of one of the chapter's locations. */
    place: T(120),
    kind: StorySceneKind.default(''),
    description: T(6000),
    help: StorySceneHelp.default(NO_SCENE_HELP),
  })
  .strict();

export const StoryChapter = z
  .object({
    id: Id,
    title: z.string().trim().min(1).max(160),
    /** What happens in this phase (DM view). */
    summary: T(6000),
    goal: T(1000),
    hook: T(2000),
    /** Milestone leveling: the party reaches this level when the chapter ends (optional). */
    milestoneLevel: z.number().int().min(2).max(20).nullable().default(null),
    /** Scene-by-scene beats (filled in by Expand with AI, or by hand). */
    scenes: z.array(StoryScene).max(20).default([]),
    locations: z.array(StoryLocation).max(20).default([]),
    npcs: z.array(StoryNpc).max(30).default([]),
    items: z.array(StoryItem).max(30).default([]),
    secrets: z.array(StorySecret).max(30).default([]),
    meeting: StoryMeeting.default(NO_MEETING),
    outcomes: z
      .object({ success: T(2000), failure: T(2000) })
      .strict()
      .default({ success: '', failure: '' }),
    /**
     * Story beats ticked off at the table (owner request 2026-12-02): ids of this chapter's
     * scenes and encounters that have happened. "What's next?" points at the first one left.
     */
    done: z.array(z.string().max(40)).max(100).default([]),
  })
  .strict();

export const StoryDoc = z
  .object({
    schemaVersion: z.literal(STORY_SCHEMA_VERSION).default(STORY_SCHEMA_VERSION),
    title: z.string().trim().min(1).max(160),
    theme: T(200),
    tone: T(400),
    premise: T(6000),
    /** What the DM tells the players at the very start. */
    playerIntro: T(4000),
    levelRange: T(40),
    /** Who it was written for, so a chapter expanded later keeps the same amount of help. */
    dmExperience: DmExperience.default(''),
    playerExperience: PlayerExperience.default(''),
    /** Recurring characters across chapters. */
    npcs: z.array(StoryNpc).max(40).default([]),
    chapters: z.array(StoryChapter).min(1).max(15),
    currentChapterId: z.string().max(40).nullable().default(null),
    notes: T(8000),
  })
  .strict();
export type StoryDoc = z.infer<typeof StoryDoc>;
export type StoryDocInput = z.input<typeof StoryDoc>;
export type StoryChapter = z.infer<typeof StoryChapter>;

export const StoryResponse = z
  .object({
    data: z.object({ story: StoryDoc.nullable(), version: z.number().int() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type StoryResponse = z.infer<typeof StoryResponse>;

/** `PUT …/story` (If-Match: the version you loaded; "0" when there is no story yet). */
export const SaveStoryRequest = z.object({ story: StoryDoc }).strict();

/** `POST …/story/expand`: a detailed AI rewrite of one chapter (returned as a draft). */
export const ExpandChapterRequest = z
  .object({ chapterId: z.string().min(1).max(40), ideas: z.string().trim().max(2000).default('') })
  .strict();

/** Give every entry a stable id (uploads and AI drafts may leave them out). */
export function withStoryIds(doc: StoryDoc, newId: () => string): StoryDoc {
  const id = (x: { id?: string | undefined }) => x.id ?? newId();
  const chapters = doc.chapters.map((c) => ({
    ...c,
    id: id(c),
    locations: c.locations.map((l) => ({
      ...l,
      id: id(l),
      encounters: l.encounters.map((e) => ({ ...e, id: id(e) })),
    })),
    npcs: c.npcs.map((n) => ({ ...n, id: id(n) })),
    items: c.items.map((i) => ({ ...i, id: id(i) })),
    secrets: c.secrets.map((s) => ({ ...s, id: id(s) })),
    scenes: c.scenes.map((s) => ({ ...s, id: id(s) })),
  }));
  const current =
    doc.currentChapterId && chapters.some((c) => c.id === doc.currentChapterId)
      ? doc.currentChapterId
      : (chapters[0]?.id ?? null);
  return {
    ...doc,
    npcs: doc.npcs.map((n) => ({ ...n, id: id(n) })),
    chapters,
    currentChapterId: current,
  };
}

/**
 * The downloadable template: instructions for a person or an AI chat, plus a small example
 * in the exact upload format. Fill it in, save it as .json, and upload it.
 */
export const STORY_TEMPLATE = {
  _instructions: [
    'This is a campaign story template for our virtual tabletop.',
    'Fill it in (or ask an AI chat: "Using this template, write a <theme> campaign with a <tone> tone, N chapters, for levels X-Y. Reply with ONLY the JSON.").',
    'Keep exactly these field names. Text fields are plain text. "required": true marks items the party needs to progress.',
    'Each chapter has encounters inside its locations: "monsters" is a count and name list ("4 Bandit, 1 Bandit Captain"; SRD names show their stats) and "loot" lists what the defeated enemies drop (name, amount, droppedBy; "magic": true for a magic item for a hero).',
    'Each scene may have "place": the exact name of the location where it happens.',
    'Optional DM help: each scene may have "help" ({"now", "stuck", "offTrack", "rolls"}) and each encounter "help" ({"run", "adjust"}), a sentence or two each.',
    'Use your own original story; do not copy published adventures. Delete this _instructions field or leave it — it is ignored on upload.',
  ],
  schemaVersion: STORY_SCHEMA_VERSION,
  title: 'The Brass Tide',
  theme: 'Steampunk pirates',
  tone: 'Swashbuckling and hopeful, with a creeping mystery',
  premise:
    'Sky-pirates on clockwork airships race a ruthless guild to a lost engine that can control the winds.',
  playerIntro:
    'You wake aboard the airship Copper Gull as alarms ring: a guild warship is closing in.',
  levelRange: '1-4',
  npcs: [
    {
      name: 'Captain Ada Voss',
      role: 'Ship captain and ally',
      description: 'Silver-haired, mechanical arm, never loses her temper.',
      motive: 'Free the skies from the guild.',
      secret: 'She once worked for the guild.',
    },
  ],
  chapters: [
    {
      title: 'Chapter 1: Boarding Party',
      summary:
        'The guild boards the Copper Gull. The party must repel them and learn where the engine is hidden.',
      goal: 'Survive the boarding and capture a guild officer.',
      hook: 'Grappling hooks slam into the deck.',
      locations: [
        {
          name: 'Main deck',
          description: 'Wind, steam vents and swinging rigging.',
          dmNotes: 'Steam vents burst every other round (Dex save or 1d6 fire).',
          encounters: [
            {
              name: 'Guild boarders',
              monsters: '4 Bandits, 1 Bandit Captain',
              difficulty: 'Medium',
              notes: 'They retreat if the captain falls.',
              loot: [
                { name: 'Gold pieces', amount: '3d6 gp', droppedBy: 'the Bandits' },
                { name: 'Scimitar', amount: '4', droppedBy: 'the Bandits' },
                {
                  name: 'Potion of Healing',
                  amount: '1',
                  droppedBy: 'the Bandit Captain',
                  notes: 'Drinks it when below half HP if the party lets him.',
                },
                {
                  name: 'Cargo-hold key',
                  amount: '1',
                  droppedBy: 'the Bandit Captain',
                  notes: 'Opens the hold where the sea chest (and the Gale-Spun Cloak) waits.',
                },
              ],
            },
          ],
        },
      ],
      npcs: [],
      items: [
        {
          name: 'Brass star-chart',
          description: 'A clockwork map that ticks toward the lost engine.',
          purpose: 'Shows the way to Chapter 2.',
          required: true,
        },
        {
          name: 'Gale-Spun Cloak',
          description: 'A sky-blue cloak that ripples as if in a breeze that is not there.',
          purpose: 'For one hero: proof that the old crew trusted the party.',
          required: false,
          magic: true,
          rarity: 'uncommon',
          attunement: true,
          effect:
            'While wearing it, you can take the Disengage action as a Bonus Action, and you have Advantage on saves against being knocked Prone.',
          foundHow:
            'Folded in the Bandit Captain’s sea chest in the cargo hold, under a false bottom (Investigation DC 13).',
        },
      ],
      meeting: {
        npc: 'Old Mags',
        where: 'The galley',
        setup: 'A one-eyed cook hums over a pot and pretends not to notice the boarders’ blood.',
        wants: 'Passage off the ship before the guild returns.',
        knows: 'The guild captain hid something in the cargo hold under a false bottom.',
        gives: 'The hold’s combination, and where to look for the Gale-Spun Cloak.',
        howToGet: 'Promise her passage (Persuasion DC 12) or catch her lying (Insight DC 14).',
      },
      secrets: [
        {
          text: 'The officer carries orders signed by Captain Voss’s old name.',
          howToFind: 'Search the officer or succeed on an Insight check while questioning him.',
        },
      ],
      outcomes: {
        success: 'The party gets the star-chart and a prisoner.',
        failure: 'The guild takes the chart; the party must steal it back in Chapter 2.',
      },
    },
  ],
  notes: '',
};

/** Parse an uploaded file's text: tolerant of the template's _instructions and code fences. */
export function parseStoryFile(
  text: string,
): { ok: true; story: StoryDoc } | { ok: false; message: string } {
  let raw: unknown;
  try {
    const cleaned = text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '');
    raw = JSON.parse(cleaned);
  } catch {
    return {
      ok: false,
      message: 'That file is not valid JSON. Save the story exactly as the template shows.',
    };
  }
  if (raw && typeof raw === 'object' && '_instructions' in raw) {
    const { _instructions: _ignored, ...rest } = raw as Record<string, unknown>;
    void _ignored;
    raw = rest;
  }
  const parsed = StoryDoc.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      message: `The story file has a problem${first ? ` at ${first.path.join('.') || 'the top'}: ${first.message}` : ''}.`,
    };
  }
  return { ok: true, story: parsed.data };
}

/**
 * The party's level during a chapter: the previous chapter's milestone, else spread over the
 * story's level range ("1-5" over 4 chapters → 1, 2, 4, 5).
 */
export function chapterPartyLevel(story: StoryDoc, chapterId: string | undefined): number {
  const i = Math.max(
    0,
    story.chapters.findIndex((c) => c.id === chapterId),
  );
  for (let j = i - 1; j >= 0; j--) {
    const m = story.chapters[j]?.milestoneLevel;
    if (m) return m;
  }
  const [lo = 1, hi = lo] = (story.levelRange.match(/\d+/g) ?? []).map(Number);
  const n = story.chapters.length;
  const level = n > 1 ? lo + ((hi - lo) * i) / (n - 1) : lo;
  return Math.max(1, Math.min(20, Math.round(level)));
}

/** `POST …/story/build-scenes`: one map scene per place that has none yet. */
export const BuildScenesResponse = z
  .object({
    data: z
      .object({
        created: z.number().int(),
        /** Places that already had a scene. */
        kept: z.number().int(),
        monsters: z.number().int(),
        version: z.number().int(),
        /** Scenes for these places that have no map picture yet. */
        unpainted: z.array(z.string().uuid()).default([]),
      })
      .strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type BuildScenesResponse = z.infer<typeof BuildScenesResponse>;

/**
 * Tick a story beat (a scene or an encounter id of one chapter) done or not done:
 * `POST …/story/progress`. No If-Match: the server changes only that tick, so it never
 * clashes with an edit on the Story page. DM side only. Answers like `GET …/story`.
 */
export const StoryProgressRequest = z
  .object({
    chapterId: z.string().min(1).max(40),
    beatId: z.string().min(1).max(40),
    done: z.boolean(),
  })
  .strict();

/**
 * A story card on every player's screen (owner request 2026-12-02): a new chapter's title
 * with its opening, or a piece of narration the DM reads out. The DM writes or reviews every
 * word before sending; nothing from the DM-only story reaches players on its own.
 *
 *   POST …/story/cards         {kind, title, text}  DM side only
 *   GET  …/story/cards         this viewer's cards not yet closed (last day, oldest first)
 *   POST …/story/cards/seen    {ids}                close them (only for this viewer)
 */
export const StoryCardKind = z.enum(['chapter', 'narration']);
export const SendStoryCardRequest = z
  .object({
    kind: StoryCardKind,
    title: z.string().trim().max(160).default(''),
    text: z.string().trim().max(4000).default(''),
  })
  .strict()
  .refine((c) => c.title.length > 0 || c.text.length > 0, { message: 'Write something to send.' });
export const StoryCard = z
  .object({
    id: z.uuid(),
    kind: StoryCardKind,
    title: z.string(),
    text: z.string(),
    at: z.string(),
  })
  .strict();
export type StoryCard = z.infer<typeof StoryCard>;
export const StoryCardsResponse = z
  .object({
    data: z.array(StoryCard),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export const StoryCardsSeenRequest = z.object({ ids: z.array(z.uuid()).min(1).max(20) }).strict();

/** `POST …/story/transition`: an AI draft of a few sentences from one beat to the next. */
export const StoryTransitionRequest = z
  .object({
    /** What just happened at the table, in the DM's words (who fell, what was found…). */
    happened: z.string().trim().max(1000).default(''),
    /** Where the story goes next: the next beat's title and text. */
    next: z.string().trim().min(1).max(3000),
  })
  .strict();
export const StoryTransitionResponse = z
  .object({
    data: z.object({ text: z.string() }).strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
