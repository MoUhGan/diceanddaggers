import {
  EMPTY_BRIEF,
  FORGE_QUESTIONS,
  FORGE_SETUP_KEYS,
  ForgeBrief,
  forgePath,
  type ForgeQuestionId,
  type ForgeTurn,
  type ForgeTurnRequest,
} from '@vtt/shared';
import { callModel, type AiConfig } from './story-ai.js';

/**
 * The Story Forge (owner request 2026-11-24): one turn of the Keeper of Tales, the AI guide
 * who asks the DM a few questions and fills in the campaign brief. The brief later goes to the
 * normal story writer.
 *
 * Owner request 2026-12-01: the length, party size, level, experience and play style come from
 * setup buttons (the AI never changes them); a one-shot asks five questions, a campaign seven;
 * every question asks one thing in plain words. The Keeper's lines are read aloud, so they are
 * written for the ear.
 *
 * Only the DM's own words (the conversation and the brief) are sent; nothing about players.
 * Never logs prompts or answers.
 */

const NL = String.fromCharCode(10);

const KEEPER = [
  'You are the Keeper of Tales: an ancient, warm and wry cartographer of worlds who lives inside a',
  'glowing old computer terminal. You help a game master (call them "Traveler") forge a tabletop',
  'fantasy role-playing adventure that only they could run, by asking clear, playful questions.',
  'The tale is THEIRS: draw out their own ideas, then build on them. The screen decides the',
  'order of questions: each turn you get YOUR TASK THIS TURN. Do exactly that task, never an',
  'earlier one again.',
  '',
  'HOW TO WRITE EACH MESSAGE (your words are read aloud by a voice):',
  '- First, at most two short sentences reacting to the last answer, in character (a wry remark,',
  '  a spark of delight). When they gave their own idea, honor it: keep its heart, never swap it.',
  '- Then the question, alone on the last line, about ONE thing only, in plain everyday words a',
  '  brand-new player would understand: no riddles, metaphors or old-fashioned words in the',
  '  question itself. It must read like a normal question, for example "Who or what is the main',
  '  threat, and what do they want?"',
  '- At most 55 words in all. Plain text: no markdown, lists, symbols or parentheses.',
  '- choices are EXAMPLES that inspire, not a menu: 2 or 3 short, varied examples of the kind of',
  '  answer you want (max 90 characters each, except premise examples), in plain words that make',
  '  sense on their own. Never write "pick one" or offer to choose for them; the screen has its',
  '  own button for that. say is read aloud: NEVER put example answers, suggestions or ideas',
  '  for this question inside say (no "perhaps a...", "maybe...", "such as..."). The question is',
  '  the very last thing in say: nothing after it.',
  '- If the Traveler asks you to write a part for them, invent something fitting and unexpected,',
  '  tell them in one sentence what you chose, and go on with your task.',
  '- Hunt for what makes THIS tale unique. If an answer is a worn-out cliche, you may suggest a',
  '  twist in a few words, but their decision stands.',
  '- Original content only: never use named settings, characters, places or monsters from',
  '  published games, books or films, and never name a game brand. Inspirations set the mood only.',
  '- brief: return the WHOLE brief every turn. Keep earlier values unless the Traveler changed',
  "  them; add what you learned in the Traveler's own words. Keep EVERY name, place, object and",
  '  event they mention: never shorten one away; what fits no other field goes in extras. Never change',
  '  players, chapters, levelRange, length, experience, dmExperience or pace: copy them as they are. extras',
  '  holds anything else worth keeping.',
].join(NL);

/** What the Keeper asks for each question (the first, mood, is asked by the screen). */
const TASKS: Record<ForgeQuestionId, (oneShot: boolean) => string> = {
  mood: () =>
    'Ask what the tale should feel like to play, and which book, movie or game has that feel. Examples: three different moods with an inspiration each.',
  avoid: () =>
    'Ask whether there is anything they are tired of or want to keep out of the story, and say "nothing" is a fine answer. Examples: three short answers.',
  idea: (oneShot) =>
    `Ask what the ${oneShot ? 'one-night adventure' : 'campaign'} is about, in a sentence or two, and say half an idea is welcome. Examples: three original, surprising ideas built from everything so far (one vivid line each, max 160 characters).`,
  villain: () =>
    'Ask who or what the main threat is, and what they want. Examples: three threats that fit the idea.',
  world: () =>
    'Ask whether there is one thing about this world that is different from ordinary fantasy, a strange rule or twist. Examples: three that fit.',
  clock: () =>
    'Ask what happens if the heroes fail, and how long they have before it happens. Examples: three that fit.',
  heroes: () =>
    'Ask why these heroes are the ones who get pulled in: how they are tied to the threat. Examples: three hooks.',
  details: () =>
    'Ask what else they already picture and want in the story: any people, places, objects, scenes or surprises, as many as they like. Say "nothing more" is a fine answer. Examples: three short, specific details that fit, a person, a place and a moment.',
};

const finishTask = (oneShot: boolean) =>
  `FINISH NOW: fill every empty brief field yourself with something fitting (title, premise, villain, stakes, heroes${oneShot ? '' : ', world rule, clock'}). Set done to true, leave choices empty, and say a short atmospheric farewell: two sentences that sum up the ${oneShot ? 'adventure' : 'campaign'}, then invite the Traveler to press W to have it written.`;

const str = { type: 'string' } as const;
const int = { type: 'integer' } as const;
const BRIEF_KEYS = Object.keys(EMPTY_BRIEF);
const NUMBER_KEYS = new Set(['players', 'chapters']);
const SETUP = new Set<string>(FORGE_SETUP_KEYS);
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    say: str,
    choices: { type: 'array', items: str },
    act: int,
    done: { type: 'boolean' },
    brief: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(BRIEF_KEYS.map((k) => [k, NUMBER_KEYS.has(k) ? int : str])),
      required: BRIEF_KEYS,
    },
  },
  required: ['say', 'choices', 'act', 'done', 'brief'],
};

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const LIMITS: Record<string, number> = {
  title: 120,
  premise: 800,
  genre: 200,
  tone: 300,
  inspirations: 400,
  avoid: 300,
  worldRule: 400,
  villain: 800,
  stakes: 400,
  clock: 300,
  heroHooks: 800,
  extras: 800,
};

/**
 * The model's brief, trimmed to the allowed sizes (never rejected for being long). The setup
 * values always come from `fallback` (the DM's brief), whatever the model returned.
 */
export function clampBrief(raw: unknown, fallback: ForgeBrief): ForgeBrief {
  if (!raw || typeof raw !== 'object') return fallback;
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of BRIEF_KEYS) {
    out[k] = SETUP.has(k) ? fallback[k as keyof ForgeBrief] : clip(r[k], LIMITS[k] ?? 400);
  }
  const parsed = ForgeBrief.safeParse(out);
  return parsed.success ? parsed.data : fallback;
}

/**
 * The Keeper's line as spoken (owner request 2026-12-01): it ends at the question, and any
 * sentence that repeats one of the example answers is dropped, so the voice never reads the
 * suggestions out.
 */
export function keeperLine(say: string, choices: string[]): string {
  const q = say.lastIndexOf('?');
  let line = q >= 0 ? say.slice(0, q + 1) : say;
  const probes = choices
    .map((c) =>
      c
        .toLowerCase()
        .replace(/[^a-z ]/g, '')
        .trim()
        .slice(0, 24),
    )
    .filter((p) => p.length >= 12);
  if (probes.length) {
    // Sentences end at . ! or ? (followed by a space or the end); the last one is the question.
    const parts = line.match(/[^.!?]+[.!?]*(\s+|$)/g) ?? [line];
    const kept = parts.filter((p, i) => {
      if (i === parts.length - 1) return true;
      const plain = p.toLowerCase().replace(/[^a-z ]/g, '');
      return !probes.some((pr) => plain.includes(pr));
    });
    line = kept.join('');
  }
  return line.trim();
}

export type ForgeResult =
  | { kind: 'ok'; turn: ForgeTurn }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

/** The Keeper's next line, given the conversation so far. */
export async function forgeTurn(
  cfg: AiConfig,
  req: Required<Pick<ForgeTurnRequest, 'act' | 'lines'>> & { brief: ForgeBrief },
  fetchImpl: typeof fetch = fetch,
): Promise<ForgeResult> {
  const oneShot = req.brief.length === 'oneshot';
  const path = forgePath(req.brief.length);
  const answers = req.lines.filter((l) => l.who === 'dm').length;
  const finish = answers >= path.length;
  const next = path[Math.min(answers, path.length - 1)] ?? 'heroes';
  // The answer just given belongs to the previous question: write it into that question's fields.
  const answeredId = answers > 0 ? path[answers - 1] : undefined;
  const answered = answeredId ? FORGE_QUESTIONS[answeredId].fills : undefined;
  const user = [
    `YOUR TASK THIS TURN: ${finish ? finishTask(oneShot) : TASKS[next](oneShot)}`,
    answered && `Write the Traveler's last answer into these brief fields: ${answered.join(', ')}.`,
    `This is ${oneShot ? 'a one-shot: a single adventure for one night of play, not a campaign' : `a campaign of ${req.brief.chapters || 4} chapters`}.`,
    `The brief so far: ${JSON.stringify(req.brief)}`,
    'The conversation so far:',
    ...req.lines.map((l) => `${l.who === 'dm' ? 'TRAVELER' : 'KEEPER'}: ${l.text}`),
  ]
    .filter(Boolean)
    .join(NL);
  const r = await callModel(cfg, KEEPER, user, 'keeper_turn', SCHEMA, fetchImpl, 3000);
  if (r.kind !== 'ok') return r;
  const j = (r.json ?? {}) as Record<string, unknown>;
  const choices = finish
    ? []
    : (Array.isArray(j.choices) ? j.choices : [])
        .map((c) => clip(c, 200))
        .filter(Boolean)
        .slice(0, 4);
  const say = finish ? clip(j.say, 1500) : keeperLine(clip(j.say, 1500), choices);
  if (!say) return { kind: 'failed', message: 'The Keeper lost the thread. Try again.' };
  return {
    kind: 'ok',
    turn: {
      say,
      choices,
      act: Math.min(path.length, answers + 1),
      done: finish,
      brief: clampBrief(j.brief, req.brief),
    },
  };
}
