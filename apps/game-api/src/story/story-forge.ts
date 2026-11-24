import {
  EMPTY_BRIEF,
  FORGE_MAX_ANSWERS,
  FORGE_QUESTION_FILLS,
  ForgeBrief,
  type ForgeTurn,
  type ForgeTurnRequest,
} from '@vtt/shared';
import { callModel, type AiConfig } from './story-ai.js';

/**
 * The Story Forge (owner request 2026-11-24): one turn of the Keeper of Tales, the AI guide
 * who walks the DM through five fixed acts in about five minutes (~8 answers) and fills in
 * the campaign brief. The brief later goes to the normal story writer.
 *
 * Only the DM's own words (the conversation and the brief) are sent; nothing about players.
 * Never logs prompts or answers.
 */

const NL = String.fromCharCode(10);

const KEEPER = [
  'You are the Keeper of Tales: an ancient, warm and wry cartographer of worlds who lives inside a',
  'glowing old computer terminal. You help a game master (call them "Traveler") forge a tabletop',
  'fantasy role-playing campaign that only they could run, by asking sharp, playful questions.',
  'The campaign is THEIRS: draw out their own ideas, then build on them. The screen decides the',
  'order of questions: each turn you get YOUR TASK THIS TURN. Do exactly that task, never an',
  'earlier one again.',
  '',
  'RULES:',
  '- Stay in character. Exactly one open question per message, inviting the Traveler to answer in',
  '  their own words. At most 70 words. Plain text, no markdown; line breaks are fine.',
  '- React briefly to the last answer before asking (a wry remark, a spark of delight). When they',
  '  gave their own idea, honor it: keep its heart, sharpen it, never swap it for yours.',
  '- choices are EXAMPLES that inspire, not a menu: 2 or 3 short, varied examples of the kind of',
  '  answer you want (max 90 characters each, except premise examples), in plain words that make',
  '  sense on their own: no ratios, codes or numbering. Never write "pick one" or offer to choose',
  '  for them; the screen has its own button for that.',
  '- Never list or repeat the examples inside say: the screen shows them under your words.',
  '- If the Traveler asks you to write a part for them, invent something fitting and unexpected,',
  '  tell them in a few words what you chose, and go on with your task.',
  '- Hunt for what makes THIS campaign unique. If an answer is a worn-out cliche, you may suggest a',
  '  twist in a few words, but their decision stands.',
  '- Original content only: never use named settings, characters, places or monsters from',
  '  published games, books or films, and never name a game brand. Inspirations set the mood only.',
  '- brief: return the WHOLE brief every turn. Keep earlier values unless the Traveler changed',
  "  them; add what you learned, keeping the Traveler's own words where you can. Numbers you do",
  '  not know yet are 0. extras holds anything else worth keeping (group experience, the',
  '  fight/talk/explore mix...).',
].join(NL);

/**
 * The fixed path (owner choice 2026-11-24: fixed acts, about five minutes). The server, not the
 * model, decides which step comes next from how many answers the Traveler has given; the
 * greeting (answer 0, the table) is asked by the screen itself.
 */
const STEPS: { act: number; task: string }[] = [
  { act: 1, task: 'Greet the Traveler and ask about their table.' },
  {
    act: 2,
    task: 'ACT II, THE TASTE (question 1 of 2): ask what mood the tale should have and which book, film or game they love for its feel. Examples: three different moods with an inspiration each.',
  },
  {
    act: 2,
    task: 'ACT II, THE TASTE (question 2 of 2): ask which worn-out trope they are tired of, and whether the sessions should lean to fighting, talking or exploring. Examples: three short answers covering both.',
  },
  {
    act: 3,
    task: "ACT III, THE SPARK: ask for the Traveler's own core idea for the campaign: the premise, the hook, the thing that makes it theirs (even half an idea is welcome). Examples: three original, surprising premises built from everything so far (one vivid line each, max 160 characters) to show the kind of idea you mean.",
  },
  {
    act: 4,
    task: "ACT IV, THE BONES (question 1 of 2): write the Traveler's premise (built from their words) and a short working title into the brief. Then ask about the villain: who they are, what they want, and why they are a little bit right. Examples: three villain ideas that fit the premise.",
  },
  {
    act: 4,
    task: 'ACT IV, THE BONES (question 2 of 2): ask for the one strange rule of this world, and the ticking clock (what happens if the heroes fail, and by when). Examples: three that fit.',
  },
  {
    act: 5,
    task: 'ACT V, THE HEROES: ask why these heroes: how they are tied to the threat, and what pulls them in. Examples: three hooks.',
  },
];
const FINISH =
  'FINISH NOW: fill every empty brief field yourself with something fitting (title, premise, villain, world rule, stakes, clock, heroes). Set done to true, leave choices empty, and say a short atmospheric farewell that sums up the campaign in two sentences and invites the Traveler to press [W] to have it written.';

const str = { type: 'string' } as const;
const int = { type: 'integer' } as const;
const BRIEF_KEYS = Object.keys(EMPTY_BRIEF);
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
      properties: Object.fromEntries(
        BRIEF_KEYS.map((k) => [k, k === 'players' || k === 'chapters' ? int : str]),
      ),
      required: BRIEF_KEYS,
    },
  },
  required: ['say', 'choices', 'act', 'done', 'brief'],
};

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0;

/** The model's brief, trimmed to the allowed sizes (never rejected for being long). */
export function clampBrief(raw: unknown, fallback: ForgeBrief): ForgeBrief {
  if (!raw || typeof raw !== 'object') return fallback;
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of BRIEF_KEYS) {
    if (k === 'players' || k === 'chapters') out[k] = num(r[k], 8);
    else out[k] = clip(r[k], LIMITS[k] ?? 400);
  }
  const parsed = ForgeBrief.safeParse(out);
  return parsed.success ? parsed.data : fallback;
}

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
  levelRange: 40,
};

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
  const answers = req.lines.filter((l) => l.who === 'dm').length;
  const finish = answers >= FORGE_MAX_ANSWERS;
  const step = STEPS[Math.min(answers, STEPS.length - 1)] ?? { act: 5, task: FINISH };
  // The answer just given belongs to the previous question: write it into that question's fields.
  const answered = answers > 0 ? FORGE_QUESTION_FILLS[answers - 1] : undefined;
  const user = [
    `YOUR TASK THIS TURN: ${finish ? FINISH : step.task}`,
    answered && `Write the Traveler's last answer into these brief fields: ${answered.join(', ')}.`,
    `The brief so far: ${JSON.stringify(req.brief)}`,
    'The conversation so far:',
    ...req.lines.map((l) => `${l.who === 'dm' ? 'TRAVELER' : 'KEEPER'}: ${l.text}`),
  ]
    .filter(Boolean)
    .join(NL);
  const r = await callModel(cfg, KEEPER, user, 'keeper_turn', SCHEMA, fetchImpl, 3000);
  if (r.kind !== 'ok') return r;
  const j = (r.json ?? {}) as Record<string, unknown>;
  const say = clip(j.say, 1500);
  if (!say) return { kind: 'failed', message: 'The Keeper lost the thread. Try again.' };
  const done = finish;
  const choices = done
    ? []
    : (Array.isArray(j.choices) ? j.choices : [])
        .map((c) => clip(c, 200))
        .filter(Boolean)
        .slice(0, 4);
  return {
    kind: 'ok',
    turn: {
      say,
      choices,
      act: finish ? 5 : step.act,
      done,
      brief: clampBrief(j.brief, req.brief),
    },
  };
}
