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
import { FULL_SLOTS, HALF_SLOTS, PREP_FULL, PREP_HALF } from './spell-tables';

/**
 * Leveling rules for levels 1–20 (SRD 5.2.1 class tables).
 *
 * Each level gained is recorded as a LevelEntry: HP (decided by the server), and — for a
 * builder-made character — the choices that level asks for: subclass (level 3), Ability
 * Score Improvement (4, 8, 12, 16; Fighter also 6 and 14, Rogue also 10; level 19's Epic
 * Boon is taken the same way), new cantrips, the prepared spell list, Wizard spellbook
 * spells, and the Warlock's Mystic Arcanum (11, 13, 15, 17).
 */

export const MAX_SUPPORTED_LEVEL = 20;

const ASI_LEVELS: Record<string, number[]> = {
  fighter: [4, 6, 8, 12, 14, 16, 19],
  rogue: [4, 8, 10, 12, 16, 19],
};
const DEFAULT_ASI_LEVELS = [4, 8, 12, 16, 19];
/** Levels at which this class takes an Ability Score Improvement (or Epic Boon at 19). */
export const asiLevels = (classId: string) => ASI_LEVELS[classId] ?? DEFAULT_ASI_LEVELS;
/** Warlock Mystic Arcanum: character level → spell level. */
export const ARCANUM: Record<number, number> = { 11: 6, 13: 7, 15: 8, 17: 9 };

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
/** Spell progression of a class for levels 1..20, if it casts. */
export const progressionFor = (classId: string): Progression | undefined =>
  SPELL_PROGRESSION[classId] ?? homebrewProgression(classId);

/** Spell progression for levels 1..20 (index 0 = level 1). */
export type Progression = {
  cantrips: number[];
  prepared: number[];
  /** Spell slots by spell level for each character level. */
  slots: number[][];
};
/** Warlock Pact Magic: [slot count, slot level] per character level. */
const PACT: [number, number][] = [
  [1, 1],
  [2, 1],
  [2, 2],
  [2, 2],
  [2, 3],
  [2, 3],
  [2, 4],
  [2, 4],
  [2, 5],
  [2, 5],
  [3, 5],
  [3, 5],
  [3, 5],
  [3, 5],
  [3, 5],
  [3, 5],
  [4, 5],
  [4, 5],
  [4, 5],
  [4, 5],
];
const run = (...pairs: [number, number][]) => pairs.flatMap(([v, n]) => Array<number>(n).fill(v));
export const SPELL_PROGRESSION: Record<string, Progression> = {
  bard: { cantrips: run([2, 3], [3, 6], [4, 11]), prepared: PREP_FULL, slots: FULL_SLOTS },
  cleric: { cantrips: run([3, 3], [4, 6], [5, 11]), prepared: PREP_FULL, slots: FULL_SLOTS },
  druid: { cantrips: run([2, 3], [3, 6], [4, 11]), prepared: PREP_FULL, slots: FULL_SLOTS },
  sorcerer: {
    cantrips: run([4, 3], [5, 6], [6, 11]),
    prepared: [2, 4, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22],
    slots: FULL_SLOTS,
  },
  wizard: {
    cantrips: run([3, 3], [4, 6], [5, 11]),
    prepared: [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25],
    slots: FULL_SLOTS,
  },
  paladin: { cantrips: run([0, 20]), prepared: PREP_HALF, slots: HALF_SLOTS },
  ranger: { cantrips: run([0, 20]), prepared: PREP_HALF, slots: HALF_SLOTS },
  // Original Tinkerer: half caster with cantrips from level 1.
  tinkerer: { cantrips: run([2, 4], [3, 9], [4, 7]), prepared: PREP_HALF, slots: HALF_SLOTS },
  warlock: {
    cantrips: run([2, 3], [3, 6], [4, 11]),
    prepared: [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15],
    slots: PACT.map(([count, level]) => [...Array<number>(level - 1).fill(0), count]),
  },
};
/** Warlock Pact Magic at a level (for the sheet). */
export const pactAt = (level: number) => {
  const p = PACT[Math.min(20, Math.max(1, level)) - 1] ?? [1, 1];
  return { count: p[0], level: p[1] };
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
  /** Warlock: the Mystic Arcanum spell gained at this level (11, 13, 15, 17). */
  arcanum?: string | undefined;
};

export type LevelChoices = Pick<
  LevelEntry,
  'subclass' | 'asi' | 'cantrips' | 'spells' | 'spellbook' | 'arcanum'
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
  /** Warlock Mystic Arcanum: the spell level to pick one spell of (0 = none). */
  arcanumLevel: number;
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
    asi: asiLevels(build.classId).includes(toLevel),
    newCantrips:
      prog && i >= 1 ? Math.max(0, (prog.cantrips[i] ?? 0) - (prog.cantrips[i - 1] ?? 0)) : 0,
    prepared: prog ? (prog.prepared[i] ?? 0) : 0,
    maxSpellLevel: prog ? maxSpellLevel(prog.slots[i] ?? []) : 0,
    spellbookAdd: cls?.id === 'wizard' ? 2 : 0,
    arcanumLevel: build.classId === 'warlock' ? (ARCANUM[toLevel] ?? 0) : 0,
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
  if (need.arcanumLevel > 0) {
    const s = c.arcanum ? spell(c.arcanum) : undefined;
    if (!s || s.level !== need.arcanumLevel || !onSpellList(s, list)) {
      out.push({
        field: 'arcanum',
        message: `Mystic Arcanum: choose one level ${need.arcanumLevel} Warlock spell.`,
      });
    }
  } else if (c.arcanum) {
    out.push({ field: 'arcanum', message: 'No Mystic Arcanum at this level.' });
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
