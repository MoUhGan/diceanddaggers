import { BACKGROUNDS, CLASSES, SPECIES } from '@vtt/game-engine';
import {
  MIRROR_QUESTIONS,
  MirrorHero,
  type MirrorLine,
  type MirrorQuestionId,
  type MirrorTurn,
} from '@vtt/shared';
import { callModel, type AiConfig } from '../story/story-ai.js';

/**
 * The Magic Mirror (owner request 2026-12-16): one turn of the optional character guide. The
 * screen asks the first question (the name); the server picks each next task from how many
 * answers the player has given, and after the last one the Mirror suggests a hero. Class,
 * background and species can only be ids from the SRD lists (the schema enumerates them).
 *
 * Only the player's own words in this conversation are sent: nothing else about the campaign.
 * Never logs prompts or answers.
 */

const NL = String.fromCharCode(10);

const MIRROR = [
  'You are the Magic Mirror: an old enchanted looking-glass in a dusty tower, gentle, curious and a',
  'little theatrical. A player stands before you to discover the hero they will play in a tabletop',
  'fantasy role-playing game. Many players are brand new, so you speak plainly and kindly.',
  'The screen decides the order of questions: each turn you get YOUR TASK THIS TURN. Do exactly that.',
  '',
  'HOW TO WRITE EACH MESSAGE (your words are read aloud by a voice):',
  '- First, at most two short sentences reacting to the last answer, in character, like a mirror',
  '  whose mist clears a little more ("Ah, I see a cloak now, and mud on your boots.").',
  '- Then ONE question, alone on the last line, in plain everyday words a new player understands.',
  '- At most 50 words in all. Plain text: no markdown, lists, symbols or parentheses.',
  '- choices: 2 or 3 short example answers (max 80 characters each) that inspire, in plain words.',
  '  Never put the examples inside say.',
  '- If the player asks you to choose, choose something fitting, say what you chose in one',
  '  sentence, and go on.',
  '- Original content only: no named characters, places or brands from published games, books',
  '  or films, and never name a game brand.',
].join(NL);

const TASKS: Record<Exclude<MirrorQuestionId, 'name'>, string> = {
  calling:
    'Ask how this hero deals with trouble: up close with a weapon, from far away, with magic, by sneaking, by healing and protecting others, or with clever words. Examples: three different styles.',
  roots:
    'Ask where they grew up and what they did before adventuring. Examples: three short, different lives.',
  look: 'Ask what they look like and what kind of people they are: human, elf, dwarf, halfling or something stranger. Examples: three short looks.',
  heart:
    'Ask what this hero wants most, and what they are afraid of. Examples: three pairs of a wish and a fear.',
};

const finishTask = [
  'FINISH NOW: the mist clears and you see the hero. Fill hero completely:',
  '- name: the name they gave, or one you invent that fits;',
  '- classId, backgroundId, speciesId: the best fit for their answers, from the allowed lists;',
  '- appearance: two or three sentences in their own spirit;',
  '- backstory: a short paragraph (at most 120 words) built from their answers, ending with one',
  '  open question or loose end the game master can use;',
  '- why: one sentence on why the class fits how they handle trouble.',
  'say: two short sentences revealing the hero (name them and their class in plain words), then',
  'tell them they can change anything before they keep it. done is true and choices is empty.',
].join(NL);

const str = { type: 'string' } as const;
const ids = <T extends { id: string }>(xs: readonly T[]) => xs.map((x) => x.id);

function schema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      say: str,
      choices: { type: 'array', items: str },
      hero: {
        anyOf: [
          { type: 'null' },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: str,
              classId: { type: 'string', enum: ids(CLASSES) },
              backgroundId: { type: 'string', enum: ids(BACKGROUNDS) },
              speciesId: { type: 'string', enum: ids(SPECIES) },
              appearance: str,
              backstory: str,
              why: str,
            },
            required: [
              'name',
              'classId',
              'backgroundId',
              'speciesId',
              'appearance',
              'backstory',
              'why',
            ],
          },
        ],
      },
    },
    required: ['say', 'choices', 'hero'],
  };
}

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The suggested hero, trimmed, with ids that exist in the SRD lists; otherwise null. */
export function checkHero(raw: unknown): MirrorHero | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const pick = (v: unknown, allowed: readonly string[]) =>
    typeof v === 'string' && allowed.includes(v) ? v : null;
  const classId = pick(r.classId, ids(CLASSES));
  const backgroundId = pick(r.backgroundId, ids(BACKGROUNDS));
  const speciesId = pick(r.speciesId, ids(SPECIES));
  if (!classId || !backgroundId || !speciesId) return null;
  const hero = MirrorHero.safeParse({
    name: clip(r.name, 60) || 'Nameless',
    classId,
    backgroundId,
    speciesId,
    appearance: clip(r.appearance, 600),
    backstory: clip(r.backstory, 1500),
    why: clip(r.why, 400),
  });
  return hero.success ? hero.data : null;
}

/** The spoken line ends at its question (nothing after it). */
export function mirrorLine(say: string): string {
  const q = say.lastIndexOf('?');
  return (q >= 0 ? say.slice(0, q + 1) : say).trim();
}

export type MirrorResult =
  | { kind: 'ok'; turn: MirrorTurn }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

export async function mirrorTurn(
  cfg: AiConfig,
  lines: readonly MirrorLine[],
  fetchImpl: typeof fetch = fetch,
): Promise<MirrorResult> {
  const answers = lines.filter((l) => l.who === 'player').length;
  const finish = answers >= MIRROR_QUESTIONS.length;
  const next = MIRROR_QUESTIONS[Math.min(answers, MIRROR_QUESTIONS.length - 1)];
  const task = finish || !next || next === 'name' ? finishTask : TASKS[next];
  const options = (label: string, xs: readonly { id: string; name: string }[]) =>
    `${label}: ${xs.map((x) => `${x.id} (${x.name})`).join(', ')}`;
  const user = [
    `YOUR TASK THIS TURN: ${task}`,
    finish ? options('Allowed classes', CLASSES) : '',
    finish ? options('Allowed backgrounds', BACKGROUNDS) : '',
    finish ? options('Allowed species', SPECIES) : '',
    finish ? '' : 'hero must be null this turn.',
    'The conversation so far:',
    ...lines.map((l) => `${l.who === 'player' ? 'PLAYER' : 'MIRROR'}: ${l.text}`),
  ]
    .filter(Boolean)
    .join(NL);
  const r = await callModel(cfg, MIRROR, user, 'mirror_turn', schema(), fetchImpl, 2500);
  if (r.kind !== 'ok') return r;
  const j = (r.json ?? {}) as Record<string, unknown>;
  const hero = finish ? checkHero(j.hero) : null;
  if (finish && !hero) return { kind: 'failed', message: 'The mist would not clear. Try again.' };
  const choices = finish
    ? []
    : (Array.isArray(j.choices) ? j.choices : [])
        .map((c) => clip(c, 120))
        .filter(Boolean)
        .slice(0, 3);
  const say = finish ? clip(j.say, 800) : mirrorLine(clip(j.say, 800));
  if (!say) return { kind: 'failed', message: 'The Mirror went quiet. Try again.' };
  return { kind: 'ok', turn: { say, choices, done: finish, hero } };
}
