import { z } from 'zod';

/**
 * The Magic Mirror (owner request 2026-12-16): an optional guide in the character builder. An
 * old enchanted mirror asks the player a few plain questions about their hero, then suggests a
 * class, background and species and writes a name, a look and a short backstory. The player
 * checks and changes everything; nothing is saved until they choose to keep it.
 *
 * The screen asks the first question itself; the server decides the order of the rest.
 */
export const MIRROR_QUESTIONS = ['name', 'calling', 'roots', 'look', 'heart'] as const;
export type MirrorQuestionId = (typeof MIRROR_QUESTIONS)[number];

/** The Mirror's opening line (shown and spoken by the screen, not the AI). */
export const MIRROR_OPENING =
  'Ah. Someone stands before the glass at last. Come closer, let the mist clear. What is your name, traveller? If you do not know yet, say so and I will find one for you.';

export const MirrorLine = z
  .object({
    who: z.enum(['mirror', 'player']),
    text: z.string().trim().min(1).max(1000),
  })
  .strict();
export type MirrorLine = z.infer<typeof MirrorLine>;

export const MirrorTurnRequest = z
  .object({
    /** The conversation so far, oldest first (the opening line included). */
    lines: z.array(MirrorLine).min(1).max(24),
  })
  .strict();
export type MirrorTurnRequest = z.infer<typeof MirrorTurnRequest>;

/** The hero the Mirror sees: rules ids are checked against the SRD lists on the server. */
export const MirrorHero = z
  .object({
    name: z.string().trim().min(1).max(60),
    classId: z.string().min(1).max(40),
    backgroundId: z.string().min(1).max(40),
    speciesId: z.string().min(1).max(40),
    appearance: z.string().max(600),
    backstory: z.string().max(1500),
    /** One sentence the Mirror says about why these fit. */
    why: z.string().max(400),
  })
  .strict();
export type MirrorHero = z.infer<typeof MirrorHero>;

export const MirrorTurn = z
  .object({
    say: z.string(),
    /** Example answers that inspire (not a menu). Empty when done. */
    choices: z.array(z.string()),
    done: z.boolean(),
    hero: MirrorHero.nullable(),
  })
  .strict();
export type MirrorTurn = z.infer<typeof MirrorTurn>;
export const MirrorTurnResponse = z.object({ data: MirrorTurn }).passthrough();
