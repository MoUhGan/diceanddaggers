import type { Ability, ClassDef, SkillId, SpeciesDef } from './data';
import type { ClassFeatureDef, SubclassDef } from './features';
import { FULL_SLOTS, HALF_SLOTS, PREP_FULL, PREP_HALF } from './spell-tables';

/**
 * Campaign homebrew (owner request 2026-11-17): classes and species the DM writes for one
 * campaign. The engine sees them next to the SRD and original content while they are
 * ACTIVE: the browser sets them for the campaign page (`setHomebrew`), the server wraps a
 * synchronous check in `withHomebrew` (no awaits inside, so requests never mix).
 */

export type HomebrewFeature = { level: number; name: string; text: string };
export type HomebrewClassData = {
  id: string;
  name: string;
  primary: Ability;
  hitDie: 6 | 8 | 10 | 12;
  saves: Ability[];
  skillCount: number;
  skills: string[];
  armor: { light: boolean; medium: boolean; heavy: boolean; shield: boolean };
  weapons: string;
  tools: string;
  /** Level 1 features. */
  features: { name: string; summary: string }[];
  spellcasting: null | {
    ability: Ability;
    /** The class spell list it uses (e.g. 'wizard', 'cleric', 'tinkerer'). */
    list: string;
    progression: 'full' | 'half';
    cantrips: number;
  };
  /** Features gained at levels 2–20. */
  levelFeatures: HomebrewFeature[];
  /** Chosen at level 3. */
  subclasses: { id: string; name: string; summary: string; features: HomebrewFeature[] }[];
  startingItems: string[];
  startingGold: number;
};
export type HomebrewSpeciesData = {
  id: string;
  name: string;
  size: 'small' | 'medium';
  speed: number;
  darkvision: number;
  traits: { name: string; summary: string }[];
  skillChoice: string[];
  hpPerLevel: 0 | 1;
};
export type HomebrewContent = { classes: HomebrewClassData[]; species: HomebrewSpeciesData[] };

const EMPTY: HomebrewContent = { classes: [], species: [] };
let active: HomebrewContent = EMPTY;

/** Browser: the campaign page's homebrew (null clears). */
export function setHomebrew(c: HomebrewContent | null | undefined): void {
  active = c ?? EMPTY;
}
/** Server: run a SYNCHRONOUS check with this campaign's homebrew active. */
export function withHomebrew<T>(c: HomebrewContent | null | undefined, fn: () => T): T {
  const prev = active;
  active = c ?? EMPTY;
  try {
    return fn();
  } finally {
    active = prev;
  }
}

/** `page: -1` marks homebrew in the builder. */
const toClassDef = (c: HomebrewClassData): ClassDef => ({
  id: c.id,
  name: c.name,
  page: -1,
  primary: c.primary.toUpperCase(),
  hitDie: c.hitDie,
  saves: [c.saves[0] ?? 'con', c.saves[1] ?? 'wis'],
  skills: { count: c.skillCount, from: c.skills.length ? (c.skills as SkillId[]) : 'any' },
  weapons: c.weapons || 'Simple weapons',
  armor: {
    ...(c.armor.light ? { light: true as const } : {}),
    ...(c.armor.medium ? { medium: true as const } : {}),
    ...(c.armor.heavy ? { heavy: true as const } : {}),
    ...(c.armor.shield ? { shield: true as const } : {}),
  },
  tools: c.tools || null,
  equipment: [
    { id: 'A', items: c.startingItems, gp: 0 },
    { id: 'B', items: [], gp: c.startingGold },
  ],
  features: c.features,
  spellcasting: c.spellcasting
    ? {
        ability: c.spellcasting.ability,
        cantrips: c.spellcasting.cantrips,
        prepared: 2 + (c.spellcasting.progression === 'full' ? 2 : 0),
        slots: 2,
      }
    : null,
  notes: [],
});

const toSpeciesDef = (s: HomebrewSpeciesData): SpeciesDef => ({
  id: s.id,
  name: s.name,
  page: -1,
  size: s.size,
  speed: s.speed,
  darkvision: s.darkvision,
  traits: s.traits,
  ...(s.skillChoice.length ? { skillChoice: s.skillChoice as SkillId[] } : {}),
  ...(s.hpPerLevel ? { hpPerLevel: s.hpPerLevel } : {}),
});

export const homebrewClassDefs = (): ClassDef[] => active.classes.map(toClassDef);
export const homebrewSpeciesDefs = (): SpeciesDef[] => active.species.map(toSpeciesDef);
export const homebrewFeatures = (): ClassFeatureDef[] =>
  active.classes.flatMap((c) => [
    ...c.levelFeatures.map((f) => ({ classId: c.id, subclass: null, ...f })),
    ...c.subclasses.flatMap((s) =>
      s.features.map((f) => ({ classId: c.id, subclass: s.id, ...f })),
    ),
  ]);
export const homebrewSubclasses = (): SubclassDef[] =>
  active.classes.flatMap((c) =>
    c.subclasses.map((s) => ({ id: s.id, classId: c.id, name: s.name, summary: s.summary })),
  );
/** The spell list a homebrew class uses, if `classId` is one. */
export const homebrewSpellList = (classId: string) =>
  active.classes.find((c) => c.id === classId)?.spellcasting?.list;

/** Spell progression (levels 1..20) of a homebrew caster. */
export function homebrewProgression(classId: string) {
  const sc = active.classes.find((c) => c.id === classId)?.spellcasting;
  if (!sc) return undefined;
  const c = sc.cantrips;
  // Like the SRD casters: one more cantrip at levels 4 and 10.
  const cantrips = Array.from({ length: 20 }, (_, i) =>
    c > 0 ? c + (i >= 3 ? 1 : 0) + (i >= 9 ? 1 : 0) : 0,
  );
  return sc.progression === 'full'
    ? { cantrips, prepared: PREP_FULL, slots: FULL_SLOTS }
    : { cantrips, prepared: PREP_HALF, slots: HALF_SLOTS };
}
