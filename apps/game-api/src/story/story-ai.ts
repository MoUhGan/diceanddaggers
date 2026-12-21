import {
  DmExperience,
  FORGE_IDEAS_MAX,
  PlayerExperience,
  StoryChapter,
  StoryDoc,
  withStoryIds,
  type StoryChapter as Chapter,
  type StoryDoc as Story,
} from '@vtt/shared';
import { z } from 'zod';

/**
 * AI first draft of a campaign story (owner request 2026-11-17), server-side only.
 *
 * - The DM's own words (theme, tone, ideas) are the input. Only when the DM ticks "use the
 *   players' wishes" are the players' magic item wishes added: each wish's text, reason and
 *   the character's class — never names, accounts, sheets or other campaign content.
 * - The model must answer in exactly the StoryDoc shape (structured output, strict JSON
 *   schema); the answer is then validated like an uploaded file.
 * - It returns a DRAFT: nothing is saved until the DM clicks "Use this story".
 * - Prompts and answers are never logged.
 */

export const GenerateStoryRequest = z
  .object({
    theme: z.string().trim().min(2).max(200),
    tone: z.string().trim().max(400).default(''),
    chapters: z.number().int().min(1).max(8).default(4),
    levelRange: z.string().trim().max(40).default('1-5'),
    players: z.number().int().min(1).max(8).default(4),
    ideas: z.string().trim().max(FORGE_IDEAS_MAX).default(''),
    /** Build each hero's magic item from the players' wishes (owner request 2026-11-22). */
    useWishes: z.boolean().default(false),
    /** One night's adventure instead of a campaign (owner request 2026-12-01). */
    oneShot: z.boolean().default(false),
    /** How gently the adventure plays, and how much DM help it carries (owner request 2026-12-20). */
    playerExperience: PlayerExperience.default(''),
    dmExperience: DmExperience.default(''),
  })
  .strict();

/** A player's wish as the model sees it: no names, only class, wish and reason. */
export type StoryWish = { classLabel: string | null; wishes: { wish: string; reason: string }[] };
export type GenerateStoryRequest = z.infer<typeof GenerateStoryRequest>;

export type AiConfig = { apiKey: string; model: string };

// ---- strict JSON schemas mirroring StoryDoc (no ids: the server assigns them) ------------
const str = { type: 'string' } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});
const npc = obj({ name: str, role: str, description: str, motive: str, secret: str });
const CHAPTER = obj({
  title: str,
  summary: str,
  goal: str,
  hook: str,
  scenes: {
    type: 'array',
    items: obj({
      title: str,
      place: str,
      kind: { type: 'string', enum: ['fight', 'talk', 'investigate', 'explore', 'puzzle'] },
      description: str,
      help: obj({ now: str, stuck: str, offTrack: str, rolls: str }),
    }),
  },
  locations: {
    type: 'array',
    items: obj({
      name: str,
      description: str,
      readAloud: str,
      dmNotes: str,
      encounters: {
        type: 'array',
        items: obj({
          name: str,
          monsters: str,
          difficulty: str,
          notes: str,
          loot: {
            type: 'array',
            items: obj({
              name: str,
              amount: str,
              droppedBy: str,
              magic: { type: 'boolean' },
              notes: str,
            }),
          },
          help: obj({ run: str, adjust: str }),
        }),
      },
    }),
  },
  npcs: { type: 'array', items: npc },
  items: {
    type: 'array',
    items: obj({
      name: str,
      description: str,
      purpose: str,
      required: { type: 'boolean' },
      magic: { type: 'boolean' },
      rarity: str,
      attunement: { type: 'boolean' },
      effect: str,
      foundHow: str,
    }),
  },
  secrets: { type: 'array', items: obj({ text: str, howToFind: str }) },
  meeting: obj({
    npc: str,
    where: str,
    setup: str,
    wants: str,
    knows: str,
    gives: str,
    howToGet: str,
  }),
  outcomes: obj({ success: str, failure: str }),
});
const SCHEMA = obj({
  title: str,
  theme: str,
  tone: str,
  premise: str,
  playerIntro: str,
  levelRange: str,
  npcs: { type: 'array', items: npc },
  chapters: { type: 'array', items: CHAPTER },
  notes: str,
});

const RULES = [
  'You are a helpful co-writer for a tabletop fantasy role-playing game master (5th edition rules).',
  'Everything you write must be ORIGINAL. Do not copy or retell published adventures, settings or characters.',
  'Use creatures from the free 5E System Reference Document 5.2.1 by their EXACT names (e.g. "Bandit", "Bandit Captain", "Goblin Warrior", "Wolf", "Skeleton") so the app can show their stats;',
  'write the monsters of each encounter as a count and name list such as "4 Bandit, 1 Bandit Captain", and give a rough difficulty.',
  'When you invent a creature that is not in that document, follow its name with the closest SRD creature for its stats in brackets,',
  'of the same kind and a fitting challenge rating, e.g. "2 Clockwork Hound (as Animated Armor), 1 Fog Witch (as Cultist Fanatic)".',
  "The game master's own ideas come FIRST. Every person, place, object, event and wish they give appears in the story under the name they",
  'gave it, and matters to what happens; build the plot out of them, and never replace, water down or skip one. Fill the gaps with ideas that grow',
  'out of theirs. Leave out everything they want to avoid.',
  'Make the plot specific and involved: the threat acts and reacts between scenes, each scene changes the situation and leads to the next for a',
  'reason, at least one thing is not what it seems, and the heroes face at least one real choice with a cost. Avoid stock plots (a village asks for',
  'help with raiders, a cult in a cave, a stolen relic) unless the game master asked for one.',
  'The main threat is not beaten before the last chapter: earlier battles are against its servants, or it gets away for a reason.',
  'Keep every chapter manageable for the game master: it has exactly ONE battle and exactly ONE meeting.',
  'The battle is the only encounter in the chapter (one encounter in one of its locations), balanced for the party size and character levels.',
  'The meeting is a scene where the heroes question or investigate one NPC to get information or an item: who (npc), where, setup (what',
  'the players see as it starts), what the NPC wants, what they know, what they can give (a clue, an item or a magic item) and howToGet',
  'it (persuasion, a trick, a favour, or checks with DCs). Also list that NPC in the chapter NPCs.',
  "Each hero's magic item is won in a chapter's battle (in its loot) or its meeting (in gives).",
  'Each encounter lists its loot: what the defeated enemies drop or guard (coins with an amount such as "3d6 gp", weapons, armor, potions,',
  'useful gear, keys, letters or clues), each with an amount and droppedBy naming which enemy carries it (empty for a shared hoard).',
  "When one of the heroes' magic items is looted from an encounter, also list it in that encounter's loot with magic=true and exactly",
  'the same name as in the chapter items; all other loot has magic=false.',
  'Mark required=true for items the party needs to progress. Plain text only (no markdown).',
  'Magic items meant for the heroes have magic=true, a rarity (common, uncommon, rare, very rare or legendary) that suits the character levels,',
  'attunement true or false, an effect written in plain 5th edition game terms that is fair for those levels (original wording, no copied text),',
  'and foundHow: the exact place, creature, NPC or moment in that chapter where the party finds, loots or earns it. Tie each one to the story.',
  'Ordinary items have magic=false with an empty rarity, effect and foundHow and attunement=false.',
  'Keep it practical for a game master to run at the table.',
  'Every scene has place: the exact name of the one location of this chapter where it happens. Every location is used by at least one scene,',
  'and the battle and the meeting happen at a location that a scene uses.',
  'Every scene has kind, what the players mostly DO in it: fight (the battle), talk (the meeting or other conversation), investigate (look for',
  'clues), explore (travel or search a place) or puzzle (a riddle, trap or hazard). The scene where the battle happens is the only fight, and',
  'it is the last scene at that location. Vary the kinds within a chapter. Write each description so the game master knows at once what is',
  'going on, what the heroes can do or find here, and what leads them to the next scene.',
  'Every scene and the battle also carry help: coaching spoken straight to the game master ("Read this aloud, then ask what they do."),',
  'in plain everyday words, specific to THIS moment (name the people, places and clues), never general advice and never a repeat of the',
  'story text. Scene help: now (what to do or say first), stuck (a hint or nudge if the players get stuck), offTrack (an easy way back if',
  'they wander off), rolls (when to ask for a roll, which ability or skill and DC, and what happens if it fails; a failure must never',
  'stop the story). Battle help: run (what the enemies do on their turns), adjust (how to ease off if it goes badly, or push if it is too easy).',
  'Keep each part to one or two short sentences: it is read in the middle of a game.',
].join(' ');

const OUTLINE = [
  RULES,
  'Write a campaign: a premise (2 paragraphs), a short read-aloud intro for the players, and the',
  'chapters (phases) in order. For each chapter: a goal, a hook, a summary of what happens',
  '(a full paragraph of 5-8 sentences), 4-6 scenes in play order, 2-4 locations (each with a',
  'description, 2-3 sentences of read-aloud text and DM notes), the ONE battle (monsters, difficulty, tactics, loot) in one location,',
  'the ONE meeting, 2-4 important NPCs (motive and a secret), items, 2-4 secrets/clues with how players find them,',
  'and what happens on success or failure.',
].join(' ');

/** A one-shot (owner request 2026-12-01): one tight adventure for a single session. */
const ONE_SHOT = [
  RULES,
  'Write a ONE-SHOT: a complete adventure played in a single session of about 3-4 hours, not a campaign.',
  'It begins, builds and ends tonight; never mention later chapters, sequels or a larger campaign.',
  'Give a premise (1 short paragraph), a short read-aloud intro for the players, and exactly ONE chapter',
  'that holds the whole adventure: a goal, a hook, a summary of what happens from start to finish',
  '(a full paragraph of 5-8 sentences), 5-6 scenes in play order ending in the climax, 3-4 locations',
  '(each with a description, 2-3 sentences of read-aloud text and DM notes), the ONE battle as the climax',
  '(monsters, difficulty, tactics, loot) in the final location, the ONE meeting, 2-4 important NPCs',
  '(motive and a secret), items, 2-4 secrets/clues with how players find them, and what happens on success or failure.',
].join(' ');

const EXPAND = [
  RULES,
  'You are given a campaign and ONE of its chapters. Rewrite that chapter in much more detail so the',
  'game master can run it straight from the page, staying consistent with the rest of the campaign and',
  'keeping its title, purpose and existing names unless they clearly need fixing. Include: a detailed',
  'summary (2-3 paragraphs); 4-8 scenes in play order, each describing what happens, what players can',
  'do, and how it can go; 3-6 locations, each with vivid read-aloud text (3-5 sentences), and DM notes',
  '(hazards, hidden things, checks with DCs); still exactly ONE battle (monsters, difficulty, tactics, loot and how the',
  'fight can change) and exactly ONE meeting, now with sample lines the NPC says and clear DCs; NPCs with how they act and talk; items',
  '(what they do and where they are found); keep every magic item of the chapter (same name, rarity, attunement and effect;',
  'make its foundHow more precise) and do not add new magic items; secrets/clues and exactly where/how to find each; and',
  'detailed success and failure outcomes, including how they lead into the next chapter (when there is one).',
  'In the monsters list every invented creature or named villain keeps its closest SRD creature in brackets, e.g. "1 Fog Witch (as Cultist Fanatic)".',
].join(' ');

/** How gently the adventure plays. The story itself is never made simpler, only the rules. */
const PLAYER_LINES: Record<PlayerExperience, string> = {
  '': '',
  new:
    'The players are NEW to the game: make the first battle easy with simple enemies, bring in one new rule at a time,' +
    ' and give every scene two or three obvious things to try. Keep the story as rich as ever; only the rules are gentle.',
  mixed:
    'The players are a MIXED group: keep the main path clear for new players, and add an optional harder challenge for the experienced ones.',
  seasoned:
    'The players are SEASONED: make the battle tough with clever enemies, leave the answers less obvious, and give choices with real costs.',
};

/** How much DM help to write. Everyone gets some; unknown counts as a first-timer. */
const FULL_HELP =
  'The game master may be running a game for the FIRST TIME: fill in every part of every help, say exactly what to do and say,' +
  ' and explain any rule it uses in a few plain words.';
const DM_LINES: Record<DmExperience, string> = {
  '': FULL_HELP,
  first: FULL_HELP,
  some:
    'The game master has run a FEW games: in scene help write only stuck and rolls, in battle help run and adjust, one short sentence each,' +
    ' without explaining basic rules. Leave now and offTrack as empty strings.',
  many:
    'The game master has run MANY games: in scene help write only stuck, in battle help only adjust, one short sentence each.' +
    ' Leave every other help part as an empty string.',
};
/** The help parts each DM gets; the model tends to fill them all, so the rest are blanked here. */
const HELP_PARTS: Record<DmExperience, ReadonlySet<string>> = {
  '': new Set(['now', 'stuck', 'offTrack', 'rolls', 'run', 'adjust']),
  first: new Set(['now', 'stuck', 'offTrack', 'rolls', 'run', 'adjust']),
  some: new Set(['stuck', 'rolls', 'run', 'adjust']),
  many: new Set(['stuck', 'adjust']),
};
function trimHelp(c: Chapter, dm: DmExperience): Chapter {
  const keep = <T extends object>(help: T): T =>
    Object.fromEntries(
      Object.entries(help).map(([k, v]) => [k, HELP_PARTS[dm].has(k) ? v : '']),
    ) as T;
  return {
    ...c,
    scenes: c.scenes.map((s) => ({ ...s, help: keep(s.help) })),
    locations: c.locations.map((l) => ({
      ...l,
      encounters: l.encounters.map((e) => ({ ...e, help: keep(e.help) })),
    })),
  };
}
const audience = (r: { playerExperience: PlayerExperience; dmExperience: DmExperience }) =>
  [PLAYER_LINES[r.playerExperience], DM_LINES[r.dmExperience]].filter(Boolean);

/** The request as the model sees it (exported for tests). */
export function userPrompt(r: GenerateStoryRequest, wishes: StoryWish[] = []): string {
  const wishLines = wishes.map(
    (h, n) =>
      `Hero ${n + 1}${h.classLabel ? ` (${h.classLabel})` : ''} would love: ` +
      h.wishes.map((w) => (w.reason ? `${w.wish} (because ${w.reason})` : w.wish)).join('; or '),
  );
  return [
    `Theme: ${r.theme}`,
    r.tone ? `Tone: ${r.tone}` : 'Tone: your choice, fitting the theme',
    r.oneShot ? 'Length: a one-shot, exactly 1 chapter' : `Number of chapters: ${r.chapters}`,
    `Character levels: ${r.levelRange}`,
    `Party size: ${r.players} players`,
    `Magic items: exactly ${r.players} in the whole ${r.oneShot ? 'adventure' : 'campaign'}, one for each player character (magic=true), spread over the ${r.oneShot ? 'scenes' : 'chapters'},` +
      ' each found or looted at a memorable story moment (a defeated villain, a hidden shrine, a grateful NPC) and suited to a different kind of hero.',
    r.ideas
      ? `The game master's ideas. ALL of them must be in the story and matter to it:\n${r.ideas}`
      : '',
    wishLines.length
      ? [
          "The players asked for these magic items. Make each listed hero's magic item one of their wishes" +
            ' (or the closest fair fit for the character levels; a vague wish becomes a fitting item), found at a' +
            ' moment tied to that hero. Do not name the players or heroes in the story.',
          ...wishLines,
        ].join('\n')
      : '',
    ...audience(r),
  ]
    .filter(Boolean)
    .join('\n');
}

export type GenerateResult =
  | { kind: 'ok'; story: Story }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };
export type ExpandResult =
  | { kind: 'ok'; chapter: Chapter }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

export type ModelReply =
  | { kind: 'ok'; json: unknown }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

/** One structured-output call. Never throws for model/network problems; logs nothing. */
export async function callModel(
  cfg: AiConfig,
  system: string,
  user: string,
  name: string,
  schema: unknown,
  fetchImpl: typeof fetch,
  maxTokens = 24_000,
): Promise<ModelReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 240_000);
  try {
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
        max_completion_tokens: maxTokens,
      }),
    });
    if (res.status === 401 || res.status === 403) {
      return { kind: 'unavailable', message: 'The AI key was refused. Check the server settings.' };
    }
    if (res.status === 429) {
      return {
        kind: 'failed',
        message: 'The AI service is busy or out of credit. Try again later.',
      };
    }
    if (!res.ok) return { kind: 'failed', message: 'The AI service had a problem. Try again.' };
    const body = (await res.json()) as {
      choices?: {
        message?: { content?: string | null; refusal?: string | null };
        finish_reason?: string;
      }[];
    };
    const choice = body.choices?.[0];
    if (choice?.message?.refusal) {
      return { kind: 'failed', message: 'The AI declined that request. Try different wording.' };
    }
    if (choice?.finish_reason === 'length') {
      return { kind: 'failed', message: 'The answer came out too long. Try asking for less.' };
    }
    try {
      return { kind: 'ok', json: JSON.parse(choice?.message?.content ?? '') };
    } catch {
      return { kind: 'failed', message: 'The AI answer could not be read. Try again.' };
    }
  } catch {
    return { kind: 'failed', message: 'Could not reach the AI service. Try again.' };
  } finally {
    clearTimeout(timer);
  }
}

/** A chapter that says nothing or lost its battle is worse than the shorter first draft. */
const isFuller = (full: Chapter, first: Chapter): boolean => {
  const fights = (c: Chapter) =>
    c.locations.some((l) => l.encounters.some((e) => e.monsters.trim() !== ''));
  return (
    full.scenes.length >= first.scenes.length &&
    full.locations.length > 0 &&
    fights(full) >= fights(first)
  );
};

/**
 * A whole-campaign first draft from the DM's theme and tone, written twice (playtest
 * 2026-12-20: stories were thin): first the whole tale, then every chapter in full, all at the
 * same time. A chapter whose second pass fails keeps its first version.
 */
export async function generateStoryDraft(
  cfg: AiConfig,
  req: GenerateStoryRequest,
  newId: () => string,
  fetchImpl: typeof fetch = fetch,
  wishes: StoryWish[] = [],
): Promise<GenerateResult> {
  const r = await callModel(
    cfg,
    req.oneShot ? ONE_SHOT : OUTLINE,
    userPrompt(req, wishes),
    'campaign_story',
    SCHEMA,
    fetchImpl,
  );
  if (r.kind !== 'ok') return r;
  const parsed = StoryDoc.safeParse({
    ...(r.json as object),
    schemaVersion: 1,
    currentChapterId: null,
    dmExperience: req.dmExperience,
    playerExperience: req.playerExperience,
  });
  if (!parsed.success) {
    return { kind: 'failed', message: 'The AI answer did not fit the story format. Try again.' };
  }
  const withIds = withStoryIds(parsed.data, newId);
  const story = {
    ...withIds,
    chapters: withIds.chapters.map((c) => trimHelp(c, req.dmExperience)),
  };
  const chapters = await Promise.all(
    story.chapters.map(async (c) => {
      if (!c.id) return c;
      const full = await expandChapterDraft(
        cfg,
        story,
        c.id,
        req.ideas && `(for the whole story; use what belongs in this chapter)\n${req.ideas}`,
        newId,
        fetchImpl,
      );
      return full.kind === 'ok' && isFuller(full.chapter, c) ? full.chapter : c;
    }),
  );
  return { kind: 'ok', story: { ...story, chapters } };
}

/**
 * A detailed rewrite of ONE chapter, given the DM's own story as context (titles, premise and
 * the other chapters' summaries — no player data). Returned as a draft with the same id.
 */
export async function expandChapterDraft(
  cfg: AiConfig,
  story: Story,
  chapterId: string,
  ideas: string,
  newId: () => string,
  fetchImpl: typeof fetch = fetch,
): Promise<ExpandResult> {
  const target = story.chapters.find((c) => c.id === chapterId);
  if (!target) return { kind: 'failed', message: 'That chapter was not found.' };
  const context = {
    title: story.title,
    theme: story.theme,
    tone: story.tone,
    premise: story.premise,
    levelRange: story.levelRange,
    recurringNpcs: story.npcs.map((n) => ({ name: n.name, role: n.role, motive: n.motive })),
    chapters: story.chapters.map((c, i) => ({
      number: i + 1,
      title: c.title,
      summary: c.summary,
      isTheChapterToExpand: c.id === chapterId,
    })),
  };
  const { id: _omit, ...chapter } = target;
  void _omit;
  const user = [
    `The campaign (context): ${JSON.stringify(context)}`,
    `The chapter to expand: ${JSON.stringify(chapter)}`,
    ...audience(story),
    ideas ? `The game master's wishes for this chapter: ${ideas}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const r = await callModel(cfg, EXPAND, user, 'campaign_chapter', CHAPTER, fetchImpl);
  if (r.kind !== 'ok') return r;
  const parsed = StoryChapter.safeParse(r.json);
  if (!parsed.success) {
    return { kind: 'failed', message: 'The AI answer did not fit the chapter format. Try again.' };
  }
  // Fresh ids for everything inside, the SAME id for the chapter itself.
  const withIds = withStoryIds(
    { ...story, chapters: [{ ...trimHelp(parsed.data, story.dmExperience), id: chapterId }] },
    newId,
  ).chapters[0];
  return withIds ? { kind: 'ok', chapter: withIds } : { kind: 'failed', message: 'Try again.' };
}

/** Per-campaign daily cap on AI drafts (in memory; resets at UTC midnight or on restart). */
export function createDailyCap(limit: number, now = () => Date.now()) {
  const counts = new Map<string, { day: number; n: number }>();
  return {
    take(key: string): boolean {
      const day = Math.floor(now() / 86_400_000);
      const c = counts.get(key);
      const cur = c && c.day === day ? c : { day, n: 0 };
      if (cur.n >= limit) return false;
      counts.set(key, { day, n: cur.n + 1 });
      return true;
    },
  };
}
