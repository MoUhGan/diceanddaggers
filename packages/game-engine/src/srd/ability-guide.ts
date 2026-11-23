import { ABILITIES, ABILITY_NAMES, SKILLS, type Ability } from './data';

/**
 * Help for choosing ability scores in the character builder (owner request 2026-11-22).
 * The suggested scores are the SRD 5.2.1 "Standard Array by Class" table (Creating a
 * Character, step 3), which puts a class's highest scores in its main abilities. The longer
 * descriptions are our own words; the short "measures" line is the SRD's Ability Descriptions
 * table. Includes material from the System Reference Document 5.2.1 by Wizards of the Coast
 * LLC (CC-BY-4.0).
 */
export const STANDARD_ARRAY_BY_CLASS: Record<string, Record<Ability, number>> = {
  barbarian: { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 8 },
  bard: { str: 8, dex: 14, con: 12, int: 13, wis: 10, cha: 15 },
  cleric: { str: 14, dex: 8, con: 13, int: 10, wis: 15, cha: 12 },
  druid: { str: 8, dex: 12, con: 14, int: 13, wis: 15, cha: 10 },
  fighter: { str: 15, dex: 14, con: 13, int: 8, wis: 10, cha: 12 },
  monk: { str: 12, dex: 15, con: 13, int: 10, wis: 14, cha: 8 },
  paladin: { str: 15, dex: 10, con: 13, int: 8, wis: 12, cha: 14 },
  ranger: { str: 12, dex: 15, con: 13, int: 8, wis: 14, cha: 10 },
  rogue: { str: 12, dex: 15, con: 13, int: 14, wis: 10, cha: 8 },
  sorcerer: { str: 10, dex: 13, con: 14, int: 8, wis: 12, cha: 15 },
  warlock: { str: 8, dex: 14, con: 13, int: 12, wis: 10, cha: 15 },
  wizard: { str: 8, dex: 12, con: 13, int: 15, wis: 14, cha: 10 },
  // Our original Tinkerer (not in the SRD table): Intelligence casts, medium armor wants Dex.
  tinkerer: { str: 10, dex: 13, con: 14, int: 15, wis: 12, cha: 8 },
};

export type AbilityInfo = {
  name: string;
  /** The SRD's one-line summary. */
  measures: string;
  /** What it does in play. */
  uses: string;
  skills: string[];
};

const USES: Record<Ability, [string, string]> = {
  str: [
    'Physical might',
    'Hitting hard with melee weapons, lifting, pushing, climbing and grappling. Heavy armor needs it.',
  ],
  dex: [
    'Agility, reflexes, and balance',
    'Your Armor Class in light armor, ranged and finesse attacks, initiative, sneaking and dodging traps or spells.',
  ],
  con: [
    'Health and stamina',
    'Your hit points at every level and holding concentration on a spell when you get hit. Good for everyone.',
  ],
  int: [
    'Reasoning and memory',
    'Recalling lore, studying clues and magic. A Wizard casts spells with it.',
  ],
  wis: [
    'Perceptiveness and mental fortitude',
    'Noticing danger, reading people, surviving in the wild and resisting mind magic. Clerics, Druids and Rangers cast with it.',
  ],
  cha: [
    'Confidence, poise, and charm',
    'Persuading, lying, performing and leading. Bards, Paladins, Sorcerers and Warlocks cast with it.',
  ],
};

export const ABILITY_INFO: Record<Ability, AbilityInfo> = Object.fromEntries(
  ABILITIES.map((a) => [
    a,
    {
      name: ABILITY_NAMES[a],
      measures: USES[a][0],
      uses: USES[a][1],
      skills: SKILLS.filter((s) => s.ability === a).map((s) => s.name),
    },
  ]),
) as Record<Ability, AbilityInfo>;

/** How much a class leans on an ability, from its suggested score. */
export type AbilityPriority = 'main' | 'good' | 'useful' | 'low';

export function abilityPriority(classId: string, a: Ability): AbilityPriority | null {
  const s = STANDARD_ARRAY_BY_CLASS[classId]?.[a];
  if (s === undefined) return null;
  return s >= 15 ? 'main' : s >= 13 ? 'good' : s >= 10 ? 'useful' : 'low';
}

/**
 * The class's suggestion applied to any six scores (the standard array, a point buy or six
 * rolls): the highest score goes to the ability the class wants most, and so on down.
 */
export function suggestedScores(
  classId: string,
  scores: readonly number[],
): Record<Ability, number> | null {
  const want = STANDARD_ARRAY_BY_CLASS[classId];
  if (!want || scores.length !== 6) return null;
  const order = [...ABILITIES].sort((x, y) => want[y] - want[x]);
  const sorted = [...scores].sort((x, y) => y - x);
  return Object.fromEntries(order.map((a, i) => [a, sorted[i] ?? 8])) as Record<Ability, number>;
}
