import { z } from 'zod';
import { DmExperience, PlayerExperience } from './story';

/**
 * The Story Forge (owner request 2026-11-24): the Keeper of Tales, an AI guide in a retro
 * terminal, asks the DM questions one by one and fills in a campaign brief. When the brief is
 * ready the existing story writer turns it into a draft.
 *
 * The conversation lives in the DM's own browser; each turn sends it to the server, which asks
 * the model for the Keeper's next line. Only the DM's own words go to the AI service.
 */

const text = (max: number) => z.string().max(max).default('');

/**
 * How long the tale runs (owner request 2026-12-01: a one-shot or a short campaign, chosen
 * with buttons so the AI never has to guess).
 */
export const FORGE_LENGTHS = ['oneshot', 'two', 'short'] as const;
export type ForgeLength = (typeof FORGE_LENGTHS)[number];
export const FORGE_LENGTH_INFO: Record<
  ForgeLength,
  { label: string; hint: string; chapters: number }
> = {
  oneshot: { label: 'One-shot', hint: 'one night, about 3-4 hours', chapters: 1 },
  two: { label: 'Two-part', hint: '2 chapters, two sessions', chapters: 2 },
  short: { label: 'Short', hint: '3 chapters, a few sessions', chapters: 3 },
};
export const FORGE_EXPERIENCE = {
  new: 'New to the game',
  mixed: 'A mixed group',
  seasoned: 'Seasoned players',
} as const;
/** Has the DM run a game before? (owner request 2026-12-20: everyone gets DM help, new DMs the most). */
export const FORGE_DM_EXPERIENCE = {
  first: 'First time',
  some: 'A few times',
  many: 'Many times',
} as const;
export const FORGE_PACE = {
  balanced: 'Balanced',
  fight: 'More fighting',
  talk: 'More talking',
  explore: 'More exploring',
} as const;

export const ForgeBrief = z
  .object({
    title: text(120),
    premise: text(800),
    genre: text(200),
    tone: text(300),
    inspirations: text(400),
    avoid: text(300),
    worldRule: text(400),
    villain: text(800),
    stakes: text(400),
    clock: text(300),
    heroHooks: text(800),
    extras: text(800),
    /** 0 = not decided yet. */
    players: z.number().int().min(0).max(8).default(0),
    chapters: z.number().int().min(0).max(8).default(0),
    levelRange: text(40),
    /** Set by the setup buttons, never by the AI. '' = not chosen yet. */
    // Lengths are 1, 2 and 3 chapters (owner request 2026-12-17); a conversation saved with
    // the old 5-chapter 'campaign' or 8-chapter 'long' carries on as 'short' (3 chapters).
    length: z
      .preprocess(
        (v) => (v === 'campaign' || v === 'long' ? 'short' : v),
        z.enum(['', ...FORGE_LENGTHS]),
      )
      .default(''),
    experience: PlayerExperience.default(''),
    dmExperience: DmExperience.default(''),
    pace: z.enum(['', 'balanced', 'fight', 'talk', 'explore']).default(''),
  })
  .strict();
export type ForgeBrief = z.infer<typeof ForgeBrief>;

export const EMPTY_BRIEF: ForgeBrief = ForgeBrief.parse({});

/** The parts of the brief the setup buttons own; the AI's copy of them is ignored. */
export const FORGE_SETUP_KEYS = [
  'players',
  'chapters',
  'levelRange',
  'length',
  'experience',
  'dmExperience',
  'pace',
] as const satisfies readonly (keyof ForgeBrief)[];

export const ForgeLine = z
  .object({ who: z.enum(['keeper', 'dm']), text: z.string().min(1).max(1500) })
  .strict();
export type ForgeLine = z.infer<typeof ForgeLine>;

/** `POST /api/campaigns/:id/story/forge` */
export const ForgeTurnRequest = z
  .object({
    act: z.number().int().min(1).max(8),
    lines: z.array(ForgeLine).min(1).max(80),
    brief: ForgeBrief,
  })
  .strict();
export type ForgeTurnRequest = z.input<typeof ForgeTurnRequest>;

export const ForgeTurn = z
  .object({
    say: z.string(),
    choices: z.array(z.string()).max(5),
    /** Which question is being asked now (1-based). */
    act: z.number().int().min(1).max(8),
    done: z.boolean(),
    brief: ForgeBrief,
  })
  .strict();
export type ForgeTurn = z.infer<typeof ForgeTurn>;

export const ForgeTurnResponse = z.object({ data: ForgeTurn }).passthrough();

/**
 * The questions, one thing each, in plain words (owner request 2026-12-01). The screen asks
 * the first (mood) itself; the server tells the Keeper which one comes next. `fills` are the
 * parts of the brief the answer goes into.
 */
export const FORGE_QUESTIONS = {
  mood: { label: 'Mood', fills: ['genre', 'tone', 'inspirations'] },
  avoid: { label: 'Things to avoid', fills: ['avoid', 'extras'] },
  idea: { label: 'The idea', fills: ['premise', 'title'] },
  villain: { label: 'The threat', fills: ['villain'] },
  world: { label: 'The world', fills: ['worldRule'] },
  clock: { label: 'The countdown', fills: ['clock', 'stakes'] },
  heroes: { label: 'The heroes', fills: ['heroHooks'] },
  // The DM's own people, places and moments (playtest 2026-12-20).
  details: { label: 'Your details', fills: ['extras'] },
} as const satisfies Record<string, { label: string; fills: readonly (keyof ForgeBrief)[] }>;
export type ForgeQuestionId = keyof typeof FORGE_QUESTIONS;

/** Which questions a tale of this length asks: a one-shot gets five, a campaign seven. */
export function forgePath(length: ForgeBrief['length']): ForgeQuestionId[] {
  if (length === 'oneshot') return ['mood', 'idea', 'villain', 'heroes', 'details'];
  if (length === 'two' || length === 'short')
    return ['mood', 'avoid', 'idea', 'villain', 'clock', 'heroes', 'details'];
  return ['mood', 'avoid', 'idea', 'villain', 'world', 'clock', 'heroes', 'details'];
}

/** The level range: one level for a one-shot, about a level per chapter otherwise. */
export function forgeLevels(length: ForgeLength, start: number): string {
  const from = Math.max(1, Math.min(20, Math.round(start)));
  const chapters = FORGE_LENGTH_INFO[length].chapters;
  if (chapters === 1) return String(from);
  return `${from}-${Math.min(20, from + chapters - 1)}`;
}

/** How much of the DM's own words and brief the story writer reads. */
export const FORGE_IDEAS_MAX = 16_000;

/**
 * The finished brief as the story writer's request (theme, tone, sizes and the full brief).
 * With the conversation, the DM's own answers go along word for word: the brief is only the
 * Keeper's short version, and details got lost in it (playtest 2026-12-20).
 */
export function briefToGenerate(b: ForgeBrief, talk: readonly ForgeLine[] = []) {
  const answers = talk.flatMap((l, i) => {
    if (l.who !== 'dm') return [];
    const asked = talk[i - 1];
    const q =
      asked?.who === 'keeper'
        ? asked.text
            .match(/[^.!?\n]+\?/g)
            ?.at(-1)
            ?.trim()
        : '';
    return [`${q ? `(${q}) ` : ''}${l.text}`];
  });
  const lines = [
    // First, so a long brief never cuts it off.
    b.pace &&
      b.pace !== 'balanced' &&
      `Sessions should lean toward ${FORGE_PACE[b.pace].replace('More ', '')}`,
    b.title && `Working title: ${b.title}`,
    b.premise && `Premise: ${b.premise}`,
    b.worldRule && `The world's one strange rule: ${b.worldRule}`,
    b.villain && `Villain: ${b.villain}`,
    b.stakes && `Stakes: ${b.stakes}`,
    b.clock && `Ticking clock: ${b.clock}`,
    b.heroHooks && `The heroes: ${b.heroHooks}`,
    b.inspirations && `Mood inspired by (do not copy names): ${b.inspirations}`,
    b.avoid && `Avoid: ${b.avoid}`,
    b.extras && `Also: ${b.extras}`,
    answers.length > 0 && "The game master's own answers, word for word:",
    ...answers.map((a) => `- ${a}`),
  ].filter(Boolean);
  return {
    theme: (b.genre || b.title || 'An original fantasy adventure').slice(0, 200),
    tone: b.tone.slice(0, 400),
    chapters: b.length === 'oneshot' ? 1 : b.chapters || 4,
    levelRange: b.levelRange || '1-5',
    players: b.players || 4,
    oneShot: b.length === 'oneshot',
    playerExperience: b.experience,
    dmExperience: b.dmExperience,
    ideas: lines.join('\n').slice(0, FORGE_IDEAS_MAX),
  };
}

/**
 * The Keeper's voice (owner request 2026-12-01): `POST /api/campaigns/:id/story/forge/voice`
 * speaks one of the Keeper's lines. `starts[i]` is when character i of the text is spoken
 * (seconds), so the screen prints the words as he says them.
 */
export const ForgeVoiceRequest = z.object({ text: z.string().trim().min(1).max(1500) }).strict();
export const ForgeVoice = z.object({
  /** MP3, base64. */
  audio: z.string(),
  starts: z.array(z.number()),
  duration: z.number(),
});
export type ForgeVoice = z.infer<typeof ForgeVoice>;
export const ForgeVoiceResponse = z.object({ data: ForgeVoice }).passthrough();
