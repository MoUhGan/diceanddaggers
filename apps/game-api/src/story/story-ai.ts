import {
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
 * - The DM's own words (theme, tone, ideas) are the only input; no player data, sheets or
 *   other campaign content is ever sent.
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
    ideas: z.string().trim().max(2000).default(''),
  })
  .strict();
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
  scenes: { type: 'array', items: obj({ title: str, description: str }) },
  locations: {
    type: 'array',
    items: obj({
      name: str,
      description: str,
      readAloud: str,
      dmNotes: str,
      encounters: {
        type: 'array',
        items: obj({ name: str, monsters: str, difficulty: str, notes: str }),
      },
    }),
  },
  npcs: { type: 'array', items: npc },
  items: {
    type: 'array',
    items: obj({ name: str, description: str, purpose: str, required: { type: 'boolean' } }),
  },
  secrets: { type: 'array', items: obj({ text: str, howToFind: str }) },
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
  'Mark required=true for items the party needs to progress. Plain text only (no markdown).',
  'Keep it practical for a game master to run at the table.',
].join(' ');

const OUTLINE = [
  RULES,
  'Write a campaign: a premise (2 paragraphs), a short read-aloud intro for the players, and the',
  'chapters (phases) in order. For each chapter: a goal, a hook, a summary of what happens',
  '(a full paragraph of 5-8 sentences), 2-3 short scenes in play order, 2-4 locations (each with a',
  'description, 2-3 sentences of read-aloud text and DM notes) with encounters, important NPCs (motive',
  'and a secret), items, secrets/clues with how players find them, and what happens on success or failure.',
].join(' ');

const EXPAND = [
  RULES,
  'You are given a campaign and ONE of its chapters. Rewrite that chapter in much more detail so the',
  'game master can run it straight from the page, staying consistent with the rest of the campaign and',
  'keeping its title, purpose and existing names unless they clearly need fixing. Include: a detailed',
  'summary (2-3 paragraphs); 4-8 scenes in play order, each describing what happens, what players can',
  'do, and how it can go; 3-6 locations, each with vivid read-aloud text (3-5 sentences), and DM notes',
  '(hazards, hidden things, checks with DCs); encounters with monsters, difficulty, tactics and how the',
  'fight can change; NPCs with how they act and talk (a sample line in the description); items',
  '(what they do and where they are found); secrets/clues and exactly where/how to find each; and',
  'detailed success and failure outcomes, including how they lead into the next chapter.',
].join(' ');

function userPrompt(r: GenerateStoryRequest): string {
  return [
    `Theme: ${r.theme}`,
    r.tone ? `Tone: ${r.tone}` : 'Tone: your choice, fitting the theme',
    `Number of chapters: ${r.chapters}`,
    `Character levels: ${r.levelRange}`,
    `Party size: ${r.players} players`,
    r.ideas ? `The game master's ideas to include: ${r.ideas}` : '',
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

type ModelReply =
  | { kind: 'ok'; json: unknown }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

/** One structured-output call. Never throws for model/network problems; logs nothing. */
async function callModel(
  cfg: AiConfig,
  system: string,
  user: string,
  name: string,
  schema: unknown,
  fetchImpl: typeof fetch,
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
        max_completion_tokens: 24_000,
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

/** A whole-campaign first draft from the DM's theme and tone. */
export async function generateStoryDraft(
  cfg: AiConfig,
  req: GenerateStoryRequest,
  newId: () => string,
  fetchImpl: typeof fetch = fetch,
): Promise<GenerateResult> {
  const r = await callModel(cfg, OUTLINE, userPrompt(req), 'campaign_story', SCHEMA, fetchImpl);
  if (r.kind !== 'ok') return r;
  const parsed = StoryDoc.safeParse({
    ...(r.json as object),
    schemaVersion: 1,
    currentChapterId: null,
  });
  if (!parsed.success) {
    return { kind: 'failed', message: 'The AI answer did not fit the story format. Try again.' };
  }
  return { kind: 'ok', story: withStoryIds(parsed.data, newId) };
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
  const withIds = withStoryIds({ ...story, chapters: [{ ...parsed.data, id: chapterId }] }, newId)
    .chapters[0];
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
