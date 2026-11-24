import {
  EMPTY_BRIEF,
  FORGE_MAX_ANSWERS,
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
  'The screen decides the order of questions: each turn you get YOUR TASK THIS TURN. Do exactly',
  'that task, never an earlier one again.',
  '',
  'RULES:',
  '- Stay in character. Exactly one question per message. At most 70 words. Plain text, no',
  '  markdown; line breaks are fine.',
  '- React briefly to the last answer before asking (a wry remark, a spark of delight).',
  '- choices: 2 to 4 short answers the Traveler can pick (max 60 characters each, except',
  '  pitches), each in plain words that make sense on their own: no ratios, codes or numbering.',
  '  Never include "surprise me": the screen adds it.',
  '- If the Traveler says "surprise me", choose something unexpected yourself, say what you chose',
  '  in a few words, and go on with your task.',
  '- If they skip, fill that part yourself with something fitting and go on with your task.',
  '- Hunt for what makes THIS campaign unique. If an answer is a worn-out cliche, you may offer a',
  '  twist on it as one of the choices, but accept their decision.',
  '- Original content only: never use named settings, characters, places or monsters from',
  '  published games, books or films, and never name a game brand. Inspirations set the mood only.',
  '- brief: return the WHOLE brief every turn. Keep earlier values unless the Traveler changed',
  '  them; add what you learned in your own concise words. Numbers you do not know yet are 0.',
  '  extras holds anything else worth keeping (group experience, the fight/talk/explore mix...).',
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
    task: 'ACT II, THE TASTE (question 1 of 2): ask what mood the tale should have and which book, film or game they love for its feel. Choices: four vivid moods.',
  },
  {
    act: 2,
    task: 'ACT II, THE TASTE (question 2 of 2): ask which worn-out trope they are tired of, and whether the sessions should lean to fighting, talking or exploring. Choices combine both.',
  },
  {
    act: 3,
    task: 'ACT III, THE SPARK: pitch exactly THREE original, surprising campaign premises built from everything so far, as the three choices (one vivid line each, max 160 characters). In say, introduce them in a sentence or two without repeating them, and invite the Traveler to pick one, mix two, or say what to change.',
  },
  {
    act: 4,
    task: 'ACT IV, THE BONES (question 1 of 2): write the chosen or mixed premise and a short working title into the brief. Then ask about the villain: who they are, what they want, and why they are a little bit right. Choices: three villain ideas that fit the premise.',
  },
  {
    act: 4,
    task: "ACT IV, THE BONES (question 2 of 2): ask for the one strange rule of this world, and the ticking clock (what happens if the heroes fail, and by when). Choices: three combinations that fit.",
  },
  {
    act: 5,
    task: 'ACT V, THE HEROES: ask why these heroes: how they are tied to the threat, and what pulls them in. Choices: three hooks.',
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
  const user = [
    `YOUR TASK THIS TURN: ${finish ? FINISH : step.task}`,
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
