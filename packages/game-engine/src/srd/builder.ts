import {
  allClassFeatures,
  allSubclasses,
  applyAsis,
  proficiencyBonusAt,
  progressionFor,
  type LevelEntry,
} from './leveling';
import { onSpellList } from './original';
import {
  ABILITIES,
  ARMOR,
  backgroundById,
  classById,
  FIGHTING_STYLES,
  MAGIC_INITIATE_LISTS,
  ORIGIN_FEATS,
  POINT_BUY_BUDGET,
  POINT_BUY_COST,
  SKILL_IDS,
  SKILLS,
  speciesById,
  STANDARD_ARRAY,
  STANDARD_LANGUAGES,
  WEAPONS,
  type Ability,
  type BackgroundDef,
  type ClassDef,
  type Feature,
  type FightingStyleId,
  type MagicInitiateList,
  type OriginFeatId,
  type SkillId,
  type SpeciesDef,
} from './data';
import { SPELLS, type SpellDef } from './spells';

/**
 * The level-1 character builder's rules (SRD 5.2.1, pp. 19–22): check a build, then derive
 * every number on the sheet from it. Pure and shared, so the browser previews exactly what
 * the server stores — and the server never trusts a client's numbers.
 */

export type AbilityMethod = 'standard' | 'point-buy' | 'rolled';
export type AbilityBonus =
  { mode: 'two-one'; plus2: Ability; plus1: Ability } | { mode: 'one-one-one' };

export type CharacterBuild = {
  ruleset: 'srd-5.2.1';
  classId: string;
  classSkills: SkillId[];
  classEquipment: 'A' | 'B' | 'C';
  /** Cleric Divine Order / Druid Primal Order option id. */
  classOption?: string | undefined;
  fightingStyle?: FightingStyleId | undefined;
  /** Rogue Expertise: skills you are proficient in. */
  expertise?: SkillId[] | undefined;
  backgroundId: string;
  abilityBonus: AbilityBonus;
  backgroundEquipment: 'A' | 'B';
  speciesId: string;
  speciesOption?: string | undefined;
  size?: 'small' | 'medium' | undefined;
  speciesSkill?: SkillId | undefined;
  /** Human Versatile feat. */
  speciesFeat?: OriginFeatId | undefined;
  /** Skilled feat (from background or Human): three skills. */
  skilledSkills?: SkillId[] | undefined;
  abilityMethod: AbilityMethod;
  /** Scores BEFORE background increases. */
  baseScores: Record<Ability, number>;
  languages: string[];
  alignment?: string | undefined;
  /** Class cantrips (ids from the class's spell list). */
  cantrips?: string[] | undefined;
  /** Prepared level 1 spells; a Wizard prepares them from the spellbook. */
  spells?: string[] | undefined;
  /** Wizard only: the six level 1 spells in the spellbook. */
  spellbook?: string[] | undefined;
  /** Magic Initiate feat (from the background, or a Human's Versatile feat). */
  magicInitiate?:
    | {
        list: MagicInitiateList;
        cantrips: string[];
        spell: string;
        ability: 'int' | 'wis' | 'cha';
      }
    | undefined;
};

const spellById = (id: string) => SPELLS.find((s) => s.id === id);
/** Spells a class (or Magic Initiate list) may pick at this level. */
export const spellsFor = (list: string, level: number) =>
  SPELLS.filter((s) => s.level === level && onSpellList(s, list));

/** How many spells a class picks at level 1 (0s for non-casters). */
export function spellCounts(b: Pick<CharacterBuild, 'classId' | 'classOption'>) {
  const cls = classById(b.classId);
  const sc = cls?.spellcasting;
  if (!cls || !sc) return { cantrips: 0, prepared: 0, spellbook: 0 };
  const extra = cls.choice?.options.find((o) => o.id === b.classOption)?.extraCantrip ? 1 : 0;
  return {
    cantrips: sc.cantrips + extra,
    prepared: sc.prepared,
    spellbook: cls.id === 'wizard' ? 6 : 0,
  };
}

/** The Magic Initiate list this build must use, if it has the feat: fixed by a background, or chosen. */
export function magicInitiateList(b: CharacterBuild): MagicInitiateList | 'choose' | null {
  const bg = backgroundById(b.backgroundId);
  const sp = speciesById(b.speciesId);
  if (bg?.feat.id === 'magic-initiate') return bg.feat.list ?? 'choose';
  if (sp?.originFeat && b.speciesFeat === 'magic-initiate') return 'choose';
  return null;
}

export type BuildProblem = { field: string; message: string };

const mod = (score: number) => Math.floor((score - 10) / 2);
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const PROFICIENCY_BONUS = 2; // level 1

type Ctx = { cls: ClassDef; bg: BackgroundDef; sp: SpeciesDef };

function context(b: CharacterBuild): Ctx | BuildProblem {
  const cls = classById(b.classId);
  if (!cls) return { field: 'classId', message: 'Choose a class.' };
  const bg = backgroundById(b.backgroundId);
  if (!bg) return { field: 'backgroundId', message: 'Choose a background.' };
  const sp = speciesById(b.speciesId);
  if (!sp) return { field: 'speciesId', message: 'Choose a species.' };
  return { cls, bg, sp };
}

/** Feats this build has (background feat + Human's choice). */
const featsOf = (b: CharacterBuild, c: Ctx): OriginFeatId[] => [
  c.bg.feat.id,
  ...(c.sp.originFeat && b.speciesFeat ? [b.speciesFeat] : []),
];

/** Every skill proficiency, in the order granted. */
function proficientSkills(b: CharacterBuild, c: Ctx): SkillId[] {
  return [
    ...c.bg.skills,
    ...b.classSkills,
    ...(c.sp.skillChoice && b.speciesSkill ? [b.speciesSkill] : []),
    ...(featsOf(b, c).includes('skilled') ? (b.skilledSkills ?? []) : []),
  ];
}

/** Every problem with this build; an empty list means it can be applied. */
export function checkBuild(b: CharacterBuild): BuildProblem[] {
  const out: BuildProblem[] = [];
  const c = context(b);
  if ('field' in c) return [c];
  const { cls, bg, sp } = c;

  // Ability scores (p. 20–21).
  const base = ABILITIES.map((a) => b.baseScores[a]);
  if (base.some((s) => !Number.isInteger(s))) {
    out.push({ field: 'baseScores', message: 'Every ability needs a score.' });
  } else if (b.abilityMethod === 'standard') {
    const sorted = [...base].sort((x, y) => y - x);
    if (sorted.join() !== STANDARD_ARRAY.join()) {
      out.push({
        field: 'baseScores',
        message: 'Use each Standard Array score (15, 14, 13, 12, 10, 8) once.',
      });
    }
  } else if (b.abilityMethod === 'point-buy') {
    if (base.some((s) => s < 8 || s > 15)) {
      out.push({ field: 'baseScores', message: 'Point buy scores are between 8 and 15.' });
    } else {
      const cost = base.reduce((t, s) => t + (POINT_BUY_COST[s] ?? 99), 0);
      if (cost > POINT_BUY_BUDGET) {
        out.push({
          field: 'baseScores',
          message: `That costs ${cost} points; you have ${POINT_BUY_BUDGET}.`,
        });
      }
    }
  } else if (base.some((s) => s < 3 || s > 18)) {
    out.push({ field: 'baseScores', message: 'Rolled scores are between 3 and 18.' });
  }

  // Background increases (p. 83): +2/+1 to two different listed abilities, or +1 to all three.
  if (b.abilityBonus.mode === 'two-one') {
    const { plus2, plus1 } = b.abilityBonus;
    if (plus2 === plus1 || !bg.abilities.includes(plus2) || !bg.abilities.includes(plus1)) {
      out.push({
        field: 'abilityBonus',
        message: `Raise two different abilities from: ${bg.abilities.map((a) => a.toUpperCase()).join(', ')}.`,
      });
    }
  }

  // Class skills: the right number, from the class list, not already from the background.
  const from = cls.skills.from === 'any' ? SKILL_IDS : cls.skills.from;
  if (
    new Set(b.classSkills).size !== b.classSkills.length ||
    b.classSkills.length !== cls.skills.count
  ) {
    out.push({
      field: 'classSkills',
      message: `Choose ${cls.skills.count} different ${cls.name} skills.`,
    });
  } else if (b.classSkills.some((s) => !from.includes(s))) {
    out.push({ field: 'classSkills', message: `Those are not all ${cls.name} skills.` });
  } else if (b.classSkills.some((s) => bg.skills.includes(s))) {
    out.push({
      field: 'classSkills',
      message: 'Your background already gives one of those skills; choose another.',
    });
  }

  if (!cls.equipment.some((e) => e.id === b.classEquipment)) {
    out.push({ field: 'classEquipment', message: 'Choose a starting equipment option.' });
  }
  if (!bg.equipment.some((e) => e.id === b.backgroundEquipment)) {
    out.push({ field: 'backgroundEquipment', message: 'Choose your background equipment.' });
  }
  if (cls.choice && !cls.choice.options.some((o) => o.id === b.classOption)) {
    out.push({ field: 'classOption', message: `Choose a ${cls.choice.label}.` });
  }
  if (cls.fightingStyle && !FIGHTING_STYLES.some((f) => f.id === b.fightingStyle)) {
    out.push({ field: 'fightingStyle', message: 'Choose a Fighting Style.' });
  }

  // Species choices.
  if (sp.choice && !sp.choice.options.some((o) => o.id === b.speciesOption)) {
    out.push({ field: 'speciesOption', message: `Choose a ${sp.choice.label}.` });
  }
  if (sp.size === 'choice' && b.size !== 'small' && b.size !== 'medium') {
    out.push({ field: 'size', message: 'Choose Small or Medium.' });
  }
  if (sp.originFeat && !ORIGIN_FEATS.some((f) => f.id === b.speciesFeat)) {
    out.push({ field: 'speciesFeat', message: 'Choose an Origin feat.' });
  }
  const earlier = [...bg.skills, ...b.classSkills];
  if (sp.skillChoice) {
    const allowed = sp.skillChoice === 'any' ? SKILL_IDS : sp.skillChoice;
    if (!b.speciesSkill || !allowed.includes(b.speciesSkill)) {
      out.push({ field: 'speciesSkill', message: 'Choose your species skill.' });
    } else if (earlier.includes(b.speciesSkill)) {
      out.push({ field: 'speciesSkill', message: 'You already have that skill; choose another.' });
    }
  }
  if (featsOf(b, c).includes('skilled')) {
    const picks = b.skilledSkills ?? [];
    const before = [...earlier, ...(b.speciesSkill ? [b.speciesSkill] : [])];
    if (
      picks.length !== 3 ||
      new Set(picks).size !== 3 ||
      picks.some((s) => !SKILL_IDS.includes(s))
    ) {
      out.push({ field: 'skilledSkills', message: 'Skilled: choose three different skills.' });
    } else if (picks.some((s) => before.includes(s))) {
      out.push({ field: 'skilledSkills', message: 'Skilled: choose skills you do not have yet.' });
    }
  }

  // Rogue Expertise: two skills you are proficient in.
  if (cls.expertise) {
    const ex = b.expertise ?? [];
    const prof = proficientSkills(b, c);
    if (
      ex.length !== cls.expertise ||
      new Set(ex).size !== ex.length ||
      ex.some((s) => !prof.includes(s))
    ) {
      out.push({
        field: 'expertise',
        message: `Choose ${cls.expertise} of your skills for Expertise.`,
      });
    }
  }

  // Spells (class features, pp. 28–82): the right number, from the class's own list.
  const counts = spellCounts(b);
  const pick = (ids: string[] | undefined, level: 0 | 1, list: string) =>
    (ids ?? []).every((id) => {
      const s = spellById(id);
      return s?.level === level && onSpellList(s, list);
    });
  const distinct = (ids: string[] | undefined) => new Set(ids ?? []).size === (ids ?? []).length;
  const cantrips = b.cantrips ?? [];
  if (cantrips.length !== counts.cantrips || !distinct(cantrips) || !pick(cantrips, 0, cls.id)) {
    out.push({
      field: 'cantrips',
      message: counts.cantrips
        ? `Choose ${counts.cantrips} ${cls.name} cantrips.`
        : `${cls.name}s do not choose cantrips at level 1.`,
    });
  }
  if (counts.spellbook) {
    const book = b.spellbook ?? [];
    if (book.length !== counts.spellbook || !distinct(book) || !pick(book, 1, cls.id)) {
      out.push({
        field: 'spellbook',
        message: `Choose ${counts.spellbook} level 1 Wizard spells for your spellbook.`,
      });
    }
  } else if ((b.spellbook ?? []).length > 0) {
    out.push({ field: 'spellbook', message: 'Only Wizards keep a spellbook.' });
  }
  const prepared = b.spells ?? [];
  if (
    prepared.length !== counts.prepared ||
    !distinct(prepared) ||
    !pick(prepared, 1, cls.id) ||
    (counts.spellbook > 0 && prepared.some((id) => !(b.spellbook ?? []).includes(id)))
  ) {
    out.push({
      field: 'spells',
      message: counts.prepared
        ? counts.spellbook
          ? `Prepare ${counts.prepared} spells from your spellbook.`
          : `Choose ${counts.prepared} level 1 ${cls.name} spells.`
        : `${cls.name}s do not prepare spells at level 1.`,
    });
  }
  const mi = magicInitiateList(b);
  if (mi) {
    const m = b.magicInitiate;
    const listOk = m && (mi === 'choose' ? MAGIC_INITIATE_LISTS.includes(m.list) : m.list === mi);
    if (
      !m ||
      !listOk ||
      m.cantrips.length !== 2 ||
      !distinct(m.cantrips) ||
      !pick(m.cantrips, 0, m.list) ||
      m.cantrips.some((id) => cantrips.includes(id)) ||
      !pick([m.spell], 1, m.list) ||
      !['int', 'wis', 'cha'].includes(m.ability)
    ) {
      out.push({
        field: 'magicInitiate',
        message:
          'Magic Initiate: choose a list, two of its cantrips you do not already know, one level 1 spell and a spellcasting ability.',
      });
    }
  } else if (b.magicInitiate) {
    out.push({ field: 'magicInitiate', message: 'You do not have the Magic Initiate feat.' });
  }

  // Languages: Common plus two standard ones (p. 20).
  const langs = b.languages ?? [];
  if (
    langs.length !== 2 ||
    new Set(langs).size !== 2 ||
    langs.some((l) => !(STANDARD_LANGUAGES as readonly string[]).includes(l))
  ) {
    out.push({ field: 'languages', message: 'Choose two languages besides Common.' });
  }
  return out;
}

export type DerivedSheet = {
  classLabel: string;
  speciesLabel: string;
  backgroundLabel: string;
  subclassLabel: string | null;
  level: number;
  scores: Record<Ability, number>;
  modifiers: Record<Ability, number>;
  proficiencyBonus: number;
  saves: { ability: Ability; proficient: boolean; bonus: number }[];
  skills: {
    id: SkillId;
    name: string;
    ability: Ability;
    proficient: boolean;
    expertise: boolean;
    bonus: number;
  }[];
  hpMax: number;
  hitDie: string;
  armorClass: number;
  armorClassNote: string;
  initiative: number;
  passivePerception: number;
  speed: number;
  size: 'small' | 'medium';
  darkvision: number;
  attacks: {
    name: string;
    bonus: number;
    damage: string;
    /**
     * Light weapons only (SRD 5.2.1): the damage of the extra Bonus Action attack with it,
     * without a positive ability modifier (Two-Weapon Fighting adds it back).
     */
    offhandDamage?: string;
    /** How many of this weapon the character carries (two daggers: 2). */
    count?: number;
  }[];
  /** The chosen spells, with their full SRD entries. */
  spells: {
    cantrips: SpellDef[];
    prepared: SpellDef[];
    spellbook: SpellDef[];
    /** Warlock Mystic Arcanum spells (one cast each per Long Rest, no slot). */
    arcanum: SpellDef[];
    magicInitiate: null | {
      list: MagicInitiateList;
      ability: Ability;
      saveDc: number;
      attackBonus: number;
      cantrips: SpellDef[];
      spell: SpellDef | null;
    };
  };
  spellcasting: null | {
    ability: Ability;
    saveDc: number;
    attackBonus: number;
    cantrips: number;
    prepared: number;
    slots: number;
    /** Slots per spell level (index 0 = level 1). */
    slotsByLevel: number[];
    pact: boolean;
  };
  armorTraining: string;
  weaponProficiencies: string;
  tools: string[];
  languages: string[];
  features: (Feature & { source: string })[];
  equipment: string[];
  gold: number;
  notes: string[];
};

const parseCount = (item: string): [number, string] => {
  const m = /^(\d+) (.+)$/.exec(item);
  return m ? [Number(m[1]), m[2] ?? item] : [1, item];
};
const singular = (name: string) =>
  name.replace(/(Handaxes|Daggers|Javelins|Arrows)$/, (w) => w.slice(0, -1));

/** Derive the level-1 sheet. Call `checkBuild` first; this assumes a valid build. */
export function deriveSheet(b: CharacterBuild, history: LevelEntry[] = []): DerivedSheet {
  const level = 1 + history.length;
  const c = context(b);
  if ('field' in c) throw new Error(c.message);
  const { cls, bg, sp } = c;
  const option = cls.choice?.options.find((o) => o.id === b.classOption);
  const spOption = sp.choice?.options.find((o) => o.id === b.speciesOption);
  const feats = featsOf(b, c);

  // Ability scores: base + background increases, capped at 20.
  const scores = { ...b.baseScores };
  if (b.abilityBonus.mode === 'two-one') {
    scores[b.abilityBonus.plus2] += 2;
    scores[b.abilityBonus.plus1] += 1;
  } else {
    for (const a of bg.abilities) scores[a] += 1;
  }
  for (const a of ABILITIES) scores[a] = Math.min(20, scores[a]);
  // Ability Score Improvements from levels gained.
  Object.assign(scores, applyAsis(scores, history));
  const m = Object.fromEntries(ABILITIES.map((a) => [a, mod(scores[a])])) as Record<
    Ability,
    number
  >;
  const pb = level > 1 ? proficiencyBonusAt(level) : PROFICIENCY_BONUS;
  const subclassId = history.find((h) => h.subclass)?.subclass;
  const prog = progressionFor(cls.id);

  const saves = ABILITIES.map((a) => {
    const proficient = cls.saves.includes(a);
    return { ability: a, proficient, bonus: m[a] + (proficient ? pb : 0) };
  });
  const prof = new Set(proficientSkills(b, c));
  const expert = new Set(b.expertise ?? []);
  const skills = SKILLS.map((s) => {
    const proficient = prof.has(s.id);
    const expertise = proficient && expert.has(s.id);
    return {
      id: s.id,
      name: s.name,
      ability: s.ability as Ability,
      proficient,
      expertise,
      bonus: m[s.ability] + (expertise ? 2 * pb : proficient ? pb : 0),
    };
  });

  const equipment = [
    ...(cls.equipment.find((e) => e.id === b.classEquipment)?.items ?? []),
    ...(bg.equipment.find((e) => e.id === b.backgroundEquipment)?.items ?? []),
  ];
  const gold =
    (cls.equipment.find((e) => e.id === b.classEquipment)?.gp ?? 0) +
    (bg.equipment.find((e) => e.id === b.backgroundEquipment)?.gp ?? 0);

  // Armor Class (p. 22 + Equipment): the best armor you start with, a Shield, class features.
  const names = equipment.map((i) => singular(parseCount(i)[1]));
  const trained = {
    light: !!cls.armor.light,
    medium: !!cls.armor.medium || !!option?.armor?.includes('medium'),
    heavy: !!cls.armor.heavy || !!option?.armor?.includes('heavy'),
    shield: !!cls.armor.shield,
  };
  const body = ARMOR.filter((a) => a.category !== 'shield' && names.includes(a.name))
    .filter((a) => trained[a.category as 'light' | 'medium' | 'heavy'])
    .sort((x, y) => y.ac - x.ac)[0];
  const shield = names.includes('Shield') && trained.shield;
  let armorClass: number;
  let armorClassNote: string;
  if (body) {
    const dex =
      body.category === 'light' ? m.dex : body.category === 'medium' ? Math.min(2, m.dex) : 0;
    armorClass = body.ac + dex;
    armorClassNote = body.name;
    if (b.fightingStyle === 'defense') {
      armorClass += 1;
      armorClassNote += ', Defense';
    }
  } else if (cls.unarmoredDefense && (cls.unarmoredDefense.shieldAllowed || !shield)) {
    armorClass = 10 + m.dex + m[cls.unarmoredDefense.ability];
    armorClassNote = 'Unarmored Defense';
  } else {
    armorClass = 10 + m.dex;
    armorClassNote = 'No armor';
  }
  if (shield && (body || cls.unarmoredDefense?.shieldAllowed !== false)) {
    armorClass += 2;
    armorClassNote += ' + Shield';
  }

  // Weapon attacks for the weapons you start with (proficiency assumed for class kit).
  const seen = new Set<string>();
  const carried = (w: { name: string }) =>
    equipment.reduce((t, i) => {
      const [n, raw] = parseCount(i);
      const name = singular(raw);
      return name === w.name || name.startsWith(`${w.name} `) || name.includes(`(${w.name})`)
        ? t + n
        : t;
    }, 0);
  const attacks = names.flatMap((n) => {
    const w = WEAPONS.find(
      (x) => x.name === n || n.startsWith(`${x.name} `) || n.includes(`(${x.name})`),
    );
    if (!w || seen.has(w.id)) return [];
    seen.add(w.id);
    const ability = w.finesse ? Math.max(m.str, m.dex) : w.kind === 'ranged' ? m.dex : m.str;
    const archery = b.fightingStyle === 'archery' && w.kind === 'ranged' ? 2 : 0;
    const dmg = w.damage === '1' ? '1' : `${w.damage}${ability !== 0 ? signed(ability) : ''}`;
    const offMod = b.fightingStyle === 'two-weapon-fighting' ? ability : Math.min(0, ability);
    const off = w.damage === '1' ? '1' : `${w.damage}${offMod !== 0 ? signed(offMod) : ''}`;
    return [
      {
        name: w.name,
        bonus: ability + pb + archery,
        damage: `${dmg} ${w.damageType}`,
        ...(w.light ? { offhandDamage: `${off} ${w.damageType}`, count: carried(w) } : {}),
      },
    ];
  });

  const sc = cls.spellcasting;
  const spellcasting =
    sc === null
      ? null
      : {
          ability: sc.ability,
          saveDc: 8 + m[sc.ability] + pb,
          attackBonus: m[sc.ability] + pb,
          cantrips:
            (level > 1 && prog ? (prog.cantrips[level - 1] ?? sc.cantrips) : sc.cantrips) +
            (option?.extraCantrip ? 1 : 0),
          prepared: level > 1 && prog ? (prog.prepared[level - 1] ?? sc.prepared) : sc.prepared,
          slots:
            level > 1 && prog ? (prog.slots[level - 1] ?? []).reduce((t, n) => t + n, 0) : sc.slots,
          slotsByLevel: prog ? (prog.slots[level - 1] ?? [sc.slots]) : [sc.slots],
          pact: !!sc.pact,
        };

  const perception = skills.find((s) => s.id === 'perception')?.bonus ?? m.wis;
  const size = sp.size === 'choice' ? (b.size ?? 'medium') : sp.size;
  const armorTraining =
    [trained.light && 'Light', trained.medium && 'Medium', trained.heavy && 'Heavy']
      .filter(Boolean)
      .join(', ') +
      (trained.shield
        ? trained.light
          ? ' armor and Shields'
          : 'Shields'
        : trained.light
          ? ' armor'
          : '') || 'None';

  const featNames = feats.map((f) => {
    const def = ORIGIN_FEATS.find((x) => x.id === f);
    const label = f === bg.feat.id ? bg.feat.label : (def?.name ?? f);
    return { name: label, summary: def?.summary ?? '', source: 'Feat' };
  });

  return {
    classLabel: cls.name,
    speciesLabel: spOption ? `${sp.name} (${spOption.name})` : sp.name,
    backgroundLabel: bg.name,
    subclassLabel: allSubclasses().find((x) => x.id === subclassId)?.name ?? null,
    level,
    scores,
    modifiers: m,
    proficiencyBonus: pb,
    saves,
    skills,
    hpMax:
      Math.max(1, cls.hitDie + m.con + (sp.hpPerLevel ?? 0)) +
      history.reduce((t, h) => t + h.hpGain, 0),
    hitDie: `${level}d${cls.hitDie}`,
    armorClass,
    armorClassNote,
    initiative: m.dex + (feats.includes('alert') ? pb : 0),
    passivePerception: 10 + perception,
    speed: spOption?.speed ?? sp.speed,
    size,
    darkvision: spOption?.darkvision ?? sp.darkvision,
    attacks,
    spells: {
      cantrips: [...(b.cantrips ?? []), ...history.flatMap((h) => h.cantrips ?? [])].flatMap(
        (id) => spellById(id) ?? [],
      ),
      prepared: ([...history].reverse().find((h) => h.spells)?.spells ?? b.spells ?? []).flatMap(
        (id) => spellById(id) ?? [],
      ),
      spellbook: [...(b.spellbook ?? []), ...history.flatMap((h) => h.spellbook ?? [])].flatMap(
        (id) => spellById(id) ?? [],
      ),
      arcanum: history.flatMap((h) => (h.arcanum ? (spellById(h.arcanum) ?? []) : [])),
      magicInitiate: b.magicInitiate
        ? {
            list: b.magicInitiate.list,
            ability: b.magicInitiate.ability,
            saveDc: 8 + m[b.magicInitiate.ability] + pb,
            attackBonus: m[b.magicInitiate.ability] + pb,
            cantrips: b.magicInitiate.cantrips.flatMap((id) => spellById(id) ?? []),
            spell: spellById(b.magicInitiate.spell) ?? null,
          }
        : null,
    },
    spellcasting,
    armorTraining,
    weaponProficiencies: option?.martialWeapons ? `${cls.weapons}; Martial weapons` : cls.weapons,
    tools: [cls.tools, bg.tool].filter((t): t is string => !!t),
    languages: ['Common', ...b.languages, ...(cls.id === 'rogue' ? ["Thieves' Cant"] : [])],
    features: [
      ...cls.features.map((f) => ({ ...f, source: cls.name })),
      ...(option
        ? [
            {
              name: `${cls.choice?.label}: ${option.name}`,
              summary: option.summary,
              source: cls.name,
            },
          ]
        : []),
      ...(b.fightingStyle
        ? FIGHTING_STYLES.filter((f) => f.id === b.fightingStyle).map((f) => ({
            name: `Fighting Style: ${f.name}`,
            summary: f.summary,
            source: cls.name,
          }))
        : []),
      ...sp.traits.map((f) => ({ ...f, source: sp.name })),
      ...(spOption && sp.choice
        ? [
            {
              name: `${sp.choice.label}: ${spOption.name}`,
              summary: spOption.summary,
              source: sp.name,
            },
          ]
        : []),
      ...featNames,
      ...allClassFeatures()
        .filter(
          (f) =>
            f.classId === cls.id &&
            f.level >= 2 &&
            f.level <= level &&
            (f.subclass === null || f.subclass === subclassId) &&
            !/ Subclass$/.test(f.name) &&
            f.name !== 'Ability Score Improvement',
        )
        .map((f) => ({
          name: `${f.name} (level ${f.level})`,
          summary: f.text,
          source: f.subclass
            ? (allSubclasses().find((x) => x.id === f.subclass)?.name ?? cls.name)
            : cls.name,
        })),
    ],
    equipment,
    gold,
    notes: cls.notes,
  };
}
