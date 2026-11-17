import { ABILITIES, classById, type Ability } from './data';
import {
  CLASS_FEATURES as SRD_FEATURES,
  SUBCLASSES as SRD_SUBCLASSES,
  type ClassFeatureDef,
  type SubclassDef,
} from './features';
import { homebrewFeatures, homebrewProgression, homebrewSubclasses } from './homebrew';
import { onSpellList, ORIGINAL_FEATURES, ORIGINAL_SUBCLASSES } from './original';
import { SPELLS } from './spells';

/**
 * Leveling rules for levels 1–5 (SRD 5.2.1 class tables; levels 6–20 are on hold).
 *
 * Each level gained is recorded as a LevelEntry: HP (decided by the server), and — for a
 * builder-made character — the choices that level asks for: subclass (level 3), Ability
 * Score Improvement (level 4), new cantrips, the prepared spell list, Wizard spellbook spells.
 */

export const MAX_SUPPORTED_LEVEL = 5;

/** SRD class features plus our original classes' (Tinkerer). */
export const allClassFeatures = (): ClassFeatureDef[] => [
  ...SRD_FEATURES,
  ...ORIGINAL_FEATURES,
  ...homebrewFeatures(),
];
export const allSubclasses = (): SubclassDef[] => [
  ...SRD_SUBCLASSES,
  ...ORIGINAL_SUBCLASSES,
  ...homebrewSubclasses(),
];
/** Spell progression of a class for levels 1..5, if it casts. */
export const progressionFor = (classId: string): Progression | undefined =>
  SPELL_PROGRESSION[classId] ?? homebrewProgression(classId);

/** Spell progression for levels 1..5 (index 0 = level 1). */
export type Progression = {
  cantrips: number[];
  prepared: number[];
  /** Spell slots by spell level for each character level. */
  slots: number[][];
  /** Warlock Pact Magic: slot count and their level for each character level. */
  pact?: { count: number; level: number }[];
};
const FULL = [[2], [3], [4, 2], [4, 3], [4, 3, 2]];
const HALF = [[2], [2], [3], [3], [4, 2]];
export const SPELL_PROGRESSION: Record<string, Progression> = {
  bard: { cantrips: [2, 2, 2, 3, 3], prepared: [4, 5, 6, 7, 9], slots: FULL },
  cleric: { cantrips: [3, 3, 3, 4, 4], prepared: [4, 5, 6, 7, 9], slots: FULL },
  druid: { cantrips: [2, 2, 2, 3, 3], prepared: [4, 5, 6, 7, 9], slots: FULL },
  sorcerer: { cantrips: [4, 4, 4, 5, 5], prepared: [2, 4, 6, 7, 9], slots: FULL },
  wizard: { cantrips: [3, 3, 3, 4, 4], prepared: [4, 5, 6, 7, 9], slots: FULL },
  paladin: { cantrips: [0, 0, 0, 0, 0], prepared: [2, 3, 4, 5, 6], slots: HALF },
  ranger: { cantrips: [0, 0, 0, 0, 0], prepared: [2, 3, 4, 5, 6], slots: HALF },
  // Original Tinkerer: half caster with cantrips from level 1.
  tinkerer: { cantrips: [2, 2, 2, 2, 3], prepared: [2, 3, 4, 5, 6], slots: HALF },
  warlock: {
    cantrips: [2, 2, 2, 3, 3],
    prepared: [2, 3, 4, 5, 6],
    slots: [[1], [2], [0, 2], [0, 2], [0, 0, 2]],
    pact: [
      { count: 1, level: 1 },
      { count: 2, level: 1 },
      { count: 2, level: 2 },
      { count: 2, level: 2 },
      { count: 2, level: 3 },
    ],
  },
};

export const proficiencyBonusAt = (level: number) => 2 + Math.floor((Math.max(1, level) - 1) / 4);

export type AsiChoice =
  | { mode: 'plus-two'; ability: Ability }
  | { mode: 'plus-one-one'; first: Ability; second: Ability };

export type LevelEntry = {
  level: number;
  hpGain: number;
  hitDie?: number | undefined;
  method?: string | undefined;
  roll?: number | null | undefined;
  conMod?: number | undefined;
  subclass?: string | undefined;
  asi?: AsiChoice | undefined;
  /** Cantrips learned at this level. */
  cantrips?: string[] | undefined;
  /** The whole prepared list after this level. */
  spells?: string[] | undefined;
  /** Wizard: spells added to the spellbook at this level. */
  spellbook?: string[] | undefined;
};

export type LevelChoices = Pick<
  LevelEntry,
  'subclass' | 'asi' | 'cantrips' | 'spells' | 'spellbook'
>;

/** Highest spell level castable with these slots (0 = none). */
const maxSpellLevel = (slots: number[]) => slots.reduce((max, n, i) => (n > 0 ? i + 1 : max), 0);

export type LevelNeeds = {
  toLevel: number;
  features: ClassFeatureDef[];
  subclassOptions: SubclassDef[];
  asi: boolean;
  newCantrips: number;
  prepared: number;
  maxSpellLevel: number;
  spellbookAdd: number;
  proficiencyBonus: number;
};

/** What reaching `toLevel` grants and asks for, for a builder-made character. */
export function levelNeeds(
  build: { classId: string; classOption?: string | undefined },
  history: LevelEntry[],
  toLevel: number,
): LevelNeeds {
  const cls = classById(build.classId);
  const sub = history.find((h) => h.subclass)?.subclass;
  const prog = progressionFor(build.classId);
  const i = toLevel - 1;
  const features = allClassFeatures().filter(
    (f) =>
      f.classId === build.classId &&
      f.level === toLevel &&
      (f.subclass === null || f.subclass === sub) &&
      !/ Subclass$/.test(f.name),
  );
  return {
    toLevel,
    features,
    subclassOptions:
      toLevel === 3 && !sub ? allSubclasses().filter((s) => s.classId === build.classId) : [],
    asi: toLevel === 4,
    newCantrips:
      prog && i >= 1 ? Math.max(0, (prog.cantrips[i] ?? 0) - (prog.cantrips[i - 1] ?? 0)) : 0,
    prepared: prog ? (prog.prepared[i] ?? 0) : 0,
    maxSpellLevel: prog ? maxSpellLevel(prog.slots[i] ?? []) : 0,
    spellbookAdd: cls?.id === 'wizard' ? 2 : 0,
    proficiencyBonus: proficiencyBonusAt(toLevel),
  };
}

/** Subclass features gained on choosing the subclass (level 3) — shown with that level. */
export const subclassFeaturesAt = (classId: string, subclass: string, level: number) =>
  allClassFeatures().filter(
    (f) => f.classId === classId && f.subclass === subclass && f.level === level,
  );

export type LevelProblem = { field: string; message: string };

/**
 * Check the choices for reaching `toLevel`. `known` = cantrips/spellbook the character
 * already has (from the builder and earlier levels); `scores` = current ability scores.
 */
export function checkLevelChoices(
  build: { classId: string; classOption?: string | undefined },
  history: LevelEntry[],
  toLevel: number,
  c: LevelChoices,
  known: { cantrips: string[]; spellbook: string[] },
  scores: Partial<Record<Ability, number>>,
): LevelProblem[] {
  const out: LevelProblem[] = [];
  if (toLevel > MAX_SUPPORTED_LEVEL) {
    out.push({
      field: 'level',
      message: `Levels above ${MAX_SUPPORTED_LEVEL} are not supported yet.`,
    });
    return out;
  }
  const need = levelNeeds(build, history, toLevel);
  const spell = (id: string) => SPELLS.find((s) => s.id === id);
  const list = build.classId;

  if (need.subclassOptions.length > 0 && !need.subclassOptions.some((s) => s.id === c.subclass)) {
    out.push({ field: 'subclass', message: 'Choose your subclass.' });
  }
  if (need.subclassOptions.length === 0 && c.subclass) {
    out.push({ field: 'subclass', message: 'No subclass choice at this level.' });
  }

  if (need.asi) {
    const a = c.asi;
    const ok =
      a &&
      (a.mode === 'plus-two'
        ? ABILITIES.includes(a.ability) && (scores[a.ability] ?? 10) + 2 <= 20
        : a.first !== a.second &&
          ABILITIES.includes(a.first) &&
          ABILITIES.includes(a.second) &&
          (scores[a.first] ?? 10) + 1 <= 20 &&
          (scores[a.second] ?? 10) + 1 <= 20);
    if (!ok) {
      out.push({ field: 'asi', message: 'Raise one ability by 2 or two abilities by 1 (max 20).' });
    }
  } else if (c.asi) {
    out.push({ field: 'asi', message: 'No Ability Score Improvement at this level.' });
  }

  const cantrips = c.cantrips ?? [];
  if (
    cantrips.length !== need.newCantrips ||
    new Set(cantrips).size !== cantrips.length ||
    cantrips.some(
      (id) =>
        spell(id)?.level !== 0 ||
        !onSpellList(spell(id) ?? { id, classes: [] }, list) ||
        known.cantrips.includes(id),
    )
  ) {
    out.push({
      field: 'cantrips',
      message: need.newCantrips
        ? `Learn ${need.newCantrips} new cantrip${need.newCantrips > 1 ? 's' : ''} from your class list.`
        : 'No new cantrips at this level.',
    });
  }

  const book = c.spellbook ?? [];
  if (need.spellbookAdd > 0) {
    if (
      book.length !== need.spellbookAdd ||
      new Set(book).size !== book.length ||
      book.some((id) => {
        const s = spell(id);
        return (
          !s ||
          s.level < 1 ||
          s.level > need.maxSpellLevel ||
          !s.classes.includes('wizard') ||
          known.spellbook.includes(id)
        );
      })
    ) {
      out.push({
        field: 'spellbook',
        message: `Add ${need.spellbookAdd} new Wizard spells (up to level ${need.maxSpellLevel}) to your spellbook.`,
      });
    }
  } else if (book.length > 0) {
    out.push({ field: 'spellbook', message: 'Only Wizards add spellbook spells.' });
  }

  const prepared = c.spells ?? [];
  if (need.prepared > 0) {
    const fromBook = [...known.spellbook, ...book];
    if (
      prepared.length !== need.prepared ||
      new Set(prepared).size !== prepared.length ||
      prepared.some((id) => {
        const s = spell(id);
        if (!s || s.level < 1 || s.level > need.maxSpellLevel || !onSpellList(s, list)) return true;
        return need.spellbookAdd > 0 && !fromBook.includes(id);
      })
    ) {
      out.push({
        field: 'spells',
        message: `Prepare ${need.prepared} spells of level 1–${need.maxSpellLevel}${need.spellbookAdd ? ' from your spellbook' : ''}.`,
      });
    }
  } else if (prepared.length > 0) {
    out.push({ field: 'spells', message: 'This class prepares no spells.' });
  }
  return out;
}

/** Ability scores after the Ability Score Improvements in the history. */
export function applyAsis(
  scores: Record<Ability, number>,
  history: LevelEntry[],
): Record<Ability, number> {
  const out = { ...scores };
  for (const h of history) {
    const a = h.asi;
    if (!a) continue;
    if (a.mode === 'plus-two') out[a.ability] = Math.min(20, out[a.ability] + 2);
    else {
      out[a.first] = Math.min(20, out[a.first] + 1);
      out[a.second] = Math.min(20, out[a.second] + 1);
    }
  }
  return out;
}
