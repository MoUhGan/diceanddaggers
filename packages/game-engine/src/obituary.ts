/**
 * Obituary lines for a fallen character (owner request 2026-11-20: "an epic title with
 * funny details"). All lines are original to this project. One is picked when the
 * character dies and stored with the death, so everyone sees the same one, forever.
 */

export type DeathFacts = {
  cause: 'saves' | 'massive' | 'damage';
  /** Natural 1s rolled on this character's death saves this time. */
  natOnes: number;
  /** The round the character died in (1 = the first round). */
  round: number | null;
  /** What landed the last hit, e.g. "Goblin Warrior". */
  killedBy: string | null;
  /** The killer's challenge rating, when it is an SRD creature. */
  killerCr: number | null;
};

const LINES = {
  natOne: [
    'Rolled a 1 on a death save. The dice have been questioned and released without charge.',
    'Survived the fight, then lost an argument with a twenty-sided die.',
    "Fate offered a coin flip. {name} called 'edge'.",
    'Their luck ran out exactly one pip short.',
  ],
  massive: [
    'Hit so hard the bards are still arguing over which pieces to bury.',
    'Did not so much fall as get rearranged.',
    'Took one hit. It was enough for several lifetimes.',
    'Left the battle in a hurry, and in several directions.',
  ],
  weakKiller: [
    'Felled by {killer}. The {killer} has asked that this not be made into a song. Too late.',
    '{killer}: 1. {name}: 0. Rematch pending divine approval.',
    'Underestimated {killer}. Exactly once.',
  ],
  firstRound: [
    'Charged in first. Will be remembered as brave, and also as first.',
    'A short career, but a very dramatic one.',
    "Initiative was rolled; destiny wasn't consulted.",
  ],
  saves: [
    'Fought the long fight against the dark, and the dark had better dice.',
    'Held on for three heartbeats more than anyone expected.',
    'Went quietly, which surprised everyone who knew them.',
    'Their final saving throw was, regrettably, not.',
  ],
  damage: [
    'Stood their ground. The ground has since been named after them.',
    "Took one for the team. The team would like it noted they didn't ask.",
    'Died as they lived: closer to the monster than strictly necessary.',
  ],
} as const;

/** Stable small hash so a death always maps to the same line. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The funny line for this death; `seed` keeps the choice stable (e.g. the death's id). */
export function obituaryLine(name: string, facts: DeathFacts, seed: string): string {
  const pool =
    facts.cause === 'massive'
      ? LINES.massive
      : facts.natOnes > 0 && facts.cause === 'saves'
        ? LINES.natOne
        : facts.killedBy && facts.killerCr !== null && facts.killerCr <= 0.25
          ? LINES.weakKiller
          : facts.round === 1
            ? LINES.firstRound
            : facts.cause === 'saves'
              ? LINES.saves
              : LINES.damage;
  const line = pool[hash(seed) % pool.length] ?? pool[0];
  return line.replaceAll('{name}', name).replaceAll('{killer}', facts.killedBy ?? 'a monster');
}

/** The epic half: "Here lies Wren Thistlefoot, Halfling Rogue of the third level". */
export function obituaryTitle(name: string, classLabel: string | null, level: number | null) {
  const ord = [
    '',
    'first',
    'second',
    'third',
    'fourth',
    'fifth',
    'sixth',
    'seventh',
    'eighth',
    'ninth',
    'tenth',
  ];
  const lvl =
    level && level <= 10 ? `of the ${ord[level]} level` : level ? `of level ${level}` : '';
  return `Here lies ${name}${classLabel ? `, ${classLabel}` : ''}${lvl ? ` ${lvl}` : ''}`;
}
