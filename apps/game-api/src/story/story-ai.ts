import { StoryDoc, withStoryIds, type StoryDoc as Story } from '@vtt/shared';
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

// ---- strict JSON schema mirroring StoryDoc (no ids: the server assigns them) -------------
const str = { type: 'string' } as const;
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});
const npc = obj({ name: str, role: str, description: str, motive: str, secret: str });
const SCHEMA = obj({
  title: str,
  theme: str,
  tone: str,
  premise: str,
  playerIntro: str,
  levelRange: str,
  npcs: { type: 'array', items: npc },
  chapters: {
    type: 'array',
    items: obj({
      title: str,
      summary: str,
      goal: str,
      hook: str,
      locations: {
        type: 'array',
        items: obj({
          name: str,
          description: str,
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
    }),
  },
  notes: str,
});

const SYSTEM = [
  'You are a helpful co-writer for a tabletop fantasy role-playing game master (5th edition rules).',
  'Write an ORIGINAL campaign outline. Do not copy or retell published adventures, settings or characters.',
  'Structure: chapters (phases) in order; each with a goal, a hook, what happens, 2-4 locations with',
  'DM notes and encounters (use monsters from the free 5E System Reference Document where possible,',
  'with a rough difficulty), important NPCs (motive and a secret), items (mark required=true for items',
  'the party needs to progress), secrets/clues with how players can find them, and what happens on',
  'success or failure. Keep it practical for a game master to run at the table. Plain text only.',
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

/** Ask the model for a story draft. Never throws for model/network problems. */
export async function generateStoryDraft(
  cfg: AiConfig,
  req: GenerateStoryRequest,
  newId: () => string,
  fetchImpl: typeof fetch = fetch,
): Promise<GenerateResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: userPrompt(req) },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'campaign_story', strict: true, schema: SCHEMA },
        },
        max_completion_tokens: 16_000,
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
      return {
        kind: 'failed',
        message: 'The AI declined that request. Try a different theme or ideas.',
      };
    }
    if (choice?.finish_reason === 'length') {
      return { kind: 'failed', message: 'The story came out too long. Try fewer chapters.' };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(choice?.message?.content ?? '');
    } catch {
      return { kind: 'failed', message: 'The AI answer could not be read. Try again.' };
    }
    const parsed = StoryDoc.safeParse({
      ...(raw as object),
      schemaVersion: 1,
      currentChapterId: null,
    });
    if (!parsed.success) {
      return { kind: 'failed', message: 'The AI answer did not fit the story format. Try again.' };
    }
    return { kind: 'ok', story: withStoryIds(parsed.data, newId) };
  } catch {
    return { kind: 'failed', message: 'Could not reach the AI service. Try again.' };
  } finally {
    clearTimeout(timer);
  }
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
