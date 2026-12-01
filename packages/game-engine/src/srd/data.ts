/**
 * Level-1 character-building data from the System Reference Document 5.2.1.
 *
 * This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by
 * Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is
 * licensed under the Creative Commons Attribution 4.0 International License, available at
 * https://creativecommons.org/licenses/by/4.0/legalcode.
 *
 * Built from the official PDF (reference/srd-5.2.1, not committed); `page` = SRD page.
 * Owner decision: level 1 only; no weight/encumbrance or similar small bookkeeping.
 * Feature `summary` texts are short summaries, not the full rules text.
 */

import { homebrewClassDefs, homebrewSpeciesDefs } from './homebrew';
import { FORGED, TINKERER } from './original';

export const RULESET_ID = 'srd-5.2.1';

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
export type Ability = (typeof ABILITIES)[number];
export const ABILITY_NAMES: Record<Ability, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
};

export const SKILLS = [
  { id: 'acrobatics', name: 'Acrobatics', ability: 'dex' },
  { id: 'animal-handling', name: 'Animal Handling', ability: 'wis' },
  { id: 'arcana', name: 'Arcana', ability: 'int' },
  { id: 'athletics', name: 'Athletics', ability: 'str' },
  { id: 'deception', name: 'Deception', ability: 'cha' },
  { id: 'history', name: 'History', ability: 'int' },
  { id: 'insight', name: 'Insight', ability: 'wis' },
  { id: 'intimidation', name: 'Intimidation', ability: 'cha' },
  { id: 'investigation', name: 'Investigation', ability: 'int' },
  { id: 'medicine', name: 'Medicine', ability: 'wis' },
  { id: 'nature', name: 'Nature', ability: 'int' },
  { id: 'perception', name: 'Perception', ability: 'wis' },
  { id: 'performance', name: 'Performance', ability: 'cha' },
  { id: 'persuasion', name: 'Persuasion', ability: 'cha' },
  { id: 'religion', name: 'Religion', ability: 'int' },
  { id: 'sleight-of-hand', name: 'Sleight of Hand', ability: 'dex' },
  { id: 'stealth', name: 'Stealth', ability: 'dex' },
  { id: 'survival', name: 'Survival', ability: 'wis' },
] as const satisfies readonly { id: string; name: string; ability: Ability }[];
export type SkillId = (typeof SKILLS)[number]['id'];
export const SKILL_IDS = SKILLS.map((s) => s.id) as SkillId[];

/** p. 20 */
export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8] as const;
/** p. 21: 27 points; scores 8–15. */
export const POINT_BUY_BUDGET = 27;
export const POINT_BUY_COST: Record<number, number> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 7,
  15: 9,
};
/** p. 22: every PC knows Common plus two languages. */
export const STANDARD_LANGUAGES = [
  'Common Sign Language',
  'Draconic',
  'Dwarvish',
  'Elvish',
  'Giant',
  'Gnomish',
  'Goblin',
  'Halfling',
  'Orc',
] as const;
export const ALIGNMENTS = [
  'Lawful Good',
  'Neutral Good',
  'Chaotic Good',
  'Lawful Neutral',
  'Neutral',
  'Chaotic Neutral',
  'Lawful Evil',
  'Neutral Evil',
  'Chaotic Evil',
] as const;

// ---- equipment (pp. 89–92; weight and cost deliberately left out) -------------------------

export type ArmorDef = {
  id: string;
  name: string;
  category: 'light' | 'medium' | 'heavy' | 'shield';
  /** Base AC; light adds Dex, medium adds Dex (max 2), heavy adds nothing; shield adds +2. */
  ac: number;
};
export const ARMOR: ArmorDef[] = [
  { id: 'padded', name: 'Padded Armor', category: 'light', ac: 11 },
  { id: 'leather', name: 'Leather Armor', category: 'light', ac: 11 },
  { id: 'studded-leather', name: 'Studded Leather Armor', category: 'light', ac: 12 },
  { id: 'hide', name: 'Hide Armor', category: 'medium', ac: 12 },
  { id: 'chain-shirt', name: 'Chain Shirt', category: 'medium', ac: 13 },
  { id: 'scale-mail', name: 'Scale Mail', category: 'medium', ac: 14 },
  { id: 'breastplate', name: 'Breastplate', category: 'medium', ac: 14 },
  { id: 'half-plate', name: 'Half Plate Armor', category: 'medium', ac: 15 },
  { id: 'ring-mail', name: 'Ring Mail', category: 'heavy', ac: 14 },
  { id: 'chain-mail', name: 'Chain Mail', category: 'heavy', ac: 16 },
  { id: 'splint', name: 'Splint Armor', category: 'heavy', ac: 17 },
  { id: 'plate', name: 'Plate Armor', category: 'heavy', ac: 18 },
  { id: 'shield', name: 'Shield', category: 'shield', ac: 2 },
];

export type WeaponDef = {
  id: string;
  name: string;
  category: 'simple' | 'martial';
  kind: 'melee' | 'ranged';
  damage: string;
  damageType: 'Bludgeoning' | 'Piercing' | 'Slashing';
  /** Finesse: use the better of Str and Dex. Thrown melee weapons still use Str. */
  finesse?: true;
  /** Light (SRD 5.2.1): after attacking with one, an extra Bonus Action attack with another. */
  light?: true;
};
export const WEAPONS: WeaponDef[] = [
  {
    id: 'club',
    name: 'Club',
    category: 'simple',
    kind: 'melee',
    light: true,
    damage: '1d4',
    damageType: 'Bludgeoning',
  },
  {
    id: 'dagger',
    name: 'Dagger',
    category: 'simple',
    kind: 'melee',
    light: true,
    damage: '1d4',
    damageType: 'Piercing',
    finesse: true,
  },
  {
    id: 'greatclub',
    name: 'Greatclub',
    category: 'simple',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Bludgeoning',
  },
  {
    id: 'handaxe',
    name: 'Handaxe',
    category: 'simple',
    kind: 'melee',
    light: true,
    damage: '1d6',
    damageType: 'Slashing',
  },
  {
    id: 'javelin',
    name: 'Javelin',
    category: 'simple',
    kind: 'melee',
    damage: '1d6',
    damageType: 'Piercing',
  },
  {
    id: 'light-hammer',
    name: 'Light Hammer',
    category: 'simple',
    kind: 'melee',
    light: true,
    damage: '1d4',
    damageType: 'Bludgeoning',
  },
  {
    id: 'mace',
    name: 'Mace',
    category: 'simple',
    kind: 'melee',
    damage: '1d6',
    damageType: 'Bludgeoning',
  },
  {
    id: 'quarterstaff',
    name: 'Quarterstaff',
    category: 'simple',
    kind: 'melee',
    damage: '1d6',
    damageType: 'Bludgeoning',
  },
  {
    id: 'sickle',
    name: 'Sickle',
    category: 'simple',
    kind: 'melee',
    light: true,
    damage: '1d4',
    damageType: 'Slashing',
  },
  {
    id: 'spear',
    name: 'Spear',
    category: 'simple',
    kind: 'melee',
    damage: '1d6',
    damageType: 'Piercing',
  },
  {
    id: 'dart',
    name: 'Dart',
    category: 'simple',
    kind: 'ranged',
    damage: '1d4',
    damageType: 'Piercing',
    finesse: true,
  },
  {
    id: 'light-crossbow',
    name: 'Light Crossbow',
    category: 'simple',
    kind: 'ranged',
    damage: '1d8',
    damageType: 'Piercing',
  },
  {
    id: 'shortbow',
    name: 'Shortbow',
    category: 'simple',
    kind: 'ranged',
    damage: '1d6',
    damageType: 'Piercing',
  },
  {
    id: 'sling',
    name: 'Sling',
    category: 'simple',
    kind: 'ranged',
    damage: '1d4',
    damageType: 'Bludgeoning',
  },
  {
    id: 'battleaxe',
    name: 'Battleaxe',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Slashing',
  },
  {
    id: 'flail',
    name: 'Flail',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Bludgeoning',
  },
  {
    id: 'glaive',
    name: 'Glaive',
    category: 'martial',
    kind: 'melee',
    damage: '1d10',
    damageType: 'Slashing',
  },
  {
    id: 'greataxe',
    name: 'Greataxe',
    category: 'martial',
    kind: 'melee',
    damage: '1d12',
    damageType: 'Slashing',
  },
  {
    id: 'greatsword',
    name: 'Greatsword',
    category: 'martial',
    kind: 'melee',
    damage: '2d6',
    damageType: 'Slashing',
  },
  {
    id: 'halberd',
    name: 'Halberd',
    category: 'martial',
    kind: 'melee',
    damage: '1d10',
    damageType: 'Slashing',
  },
  {
    id: 'lance',
    name: 'Lance',
    category: 'martial',
    kind: 'melee',
    damage: '1d10',
    damageType: 'Piercing',
  },
  {
    id: 'longsword',
    name: 'Longsword',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Slashing',
  },
  {
    id: 'maul',
    name: 'Maul',
    category: 'martial',
    kind: 'melee',
    damage: '2d6',
    damageType: 'Bludgeoning',
  },
  {
    id: 'morningstar',
    name: 'Morningstar',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Piercing',
  },
  {
    id: 'pike',
    name: 'Pike',
    category: 'martial',
    kind: 'melee',
    damage: '1d10',
    damageType: 'Piercing',
  },
  {
    id: 'rapier',
    name: 'Rapier',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Piercing',
    finesse: true,
  },
  {
    id: 'scimitar',
    name: 'Scimitar',
    category: 'martial',
    kind: 'melee',
    light: true,
    damage: '1d6',
    damageType: 'Slashing',
    finesse: true,
  },
  {
    id: 'shortsword',
    name: 'Shortsword',
    category: 'martial',
    kind: 'melee',
    light: true,
    damage: '1d6',
    damageType: 'Piercing',
    finesse: true,
  },
  {
    id: 'trident',
    name: 'Trident',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Piercing',
  },
  {
    id: 'warhammer',
    name: 'Warhammer',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Bludgeoning',
  },
  {
    id: 'war-pick',
    name: 'War Pick',
    category: 'martial',
    kind: 'melee',
    damage: '1d8',
    damageType: 'Piercing',
  },
  {
    id: 'whip',
    name: 'Whip',
    category: 'martial',
    kind: 'melee',
    damage: '1d4',
    damageType: 'Slashing',
    finesse: true,
  },
  {
    id: 'blowgun',
    name: 'Blowgun',
    category: 'martial',
    kind: 'ranged',
    damage: '1',
    damageType: 'Piercing',
  },
  {
    id: 'hand-crossbow',
    name: 'Hand Crossbow',
    category: 'martial',
    kind: 'ranged',
    light: true,
    damage: '1d6',
    damageType: 'Piercing',
  },
  {
    id: 'heavy-crossbow',
    name: 'Heavy Crossbow',
    category: 'martial',
    kind: 'ranged',
    damage: '1d10',
    damageType: 'Piercing',
  },
  {
    id: 'longbow',
    name: 'Longbow',
    category: 'martial',
    kind: 'ranged',
    damage: '1d8',
    damageType: 'Piercing',
  },
];

// ---- feats (pp. 87–88) --------------------------------------------------------------------

export type Feature = { name: string; summary: string };

export const ORIGIN_FEATS = [
  {
    id: 'alert',
    name: 'Alert',
    summary:
      'Add your Proficiency Bonus to Initiative; you may swap Initiative with a willing ally.',
  },
  {
    id: 'magic-initiate',
    name: 'Magic Initiate',
    summary:
      'Two cantrips and one level 1 spell from the Cleric, Druid or Wizard list (cast the spell once per Long Rest without a slot).',
  },
  {
    id: 'savage-attacker',
    name: 'Savage Attacker',
    summary:
      'Once per turn when you hit with a weapon, roll its damage dice twice and use either roll.',
  },
  {
    id: 'skilled',
    name: 'Skilled',
    summary: 'Proficiency in any three skills or tools of your choice.',
  },
] as const;
export type OriginFeatId = (typeof ORIGIN_FEATS)[number]['id'];
/** Magic Initiate: two cantrips and one level 1 spell from one of these lists (p. 87). */
export const MAGIC_INITIATE_LISTS = ['cleric', 'druid', 'wizard'] as const;
export type MagicInitiateList = (typeof MAGIC_INITIATE_LISTS)[number];

export const FIGHTING_STYLES = [
  { id: 'archery', name: 'Archery', summary: '+2 to attack rolls with Ranged weapons.' },
  { id: 'defense', name: 'Defense', summary: '+1 AC while wearing Light, Medium or Heavy armor.' },
  {
    id: 'great-weapon-fighting',
    name: 'Great Weapon Fighting',
    summary: 'Treat 1s and 2s on damage dice as 3 with two-handed melee weapons.',
  },
  {
    id: 'two-weapon-fighting',
    name: 'Two-Weapon Fighting',
    summary: 'Add your ability modifier to the damage of your Light-weapon extra attack.',
  },
] as const;
export type FightingStyleId = (typeof FIGHTING_STYLES)[number]['id'];

// ---- classes (pp. 28–82) ------------------------------------------------------------------

export type EquipmentOption = { id: 'A' | 'B' | 'C'; items: string[]; gp: number };
export type ClassChoice = {
  id: 'divineOrder' | 'primalOrder';
  label: string;
  options: {
    id: string;
    name: string;
    summary: string;
    /** Extra training this option grants. */
    armor?: ('medium' | 'heavy')[];
    martialWeapons?: true;
    extraCantrip?: true;
  }[];
};
export type ClassDef = {
  id: string;
  name: string;
  page: number;
  primary: string;
  hitDie: 6 | 8 | 10 | 12;
  saves: [Ability, Ability];
  skills: { count: number; from: SkillId[] | 'any' };
  weapons: string;
  armor: { light?: true; medium?: true; heavy?: true; shield?: true };
  tools: string | null;
  equipment: EquipmentOption[];
  features: Feature[];
  /** Level 1 numbers only. */
  spellcasting: null | {
    ability: Ability;
    cantrips: number;
    prepared: number;
    slots: number;
    pact?: true;
  };
  /** Unarmored Defense: 10 + Dex + this ability. Monks lose it with a Shield. */
  unarmoredDefense?: { ability: Ability; shieldAllowed: boolean };
  choice?: ClassChoice;
  fightingStyle?: true;
  /** Rogue: Expertise in this many of their skill proficiencies. */
  expertise?: number;
  /** Notes the player fills in on their own (weapon masteries, invocations, spells…). */
  notes: string[];
};

const ALL = 'any' as const;

export const CLASSES: ClassDef[] = [
  {
    id: 'barbarian',
    name: 'Barbarian',
    page: 28,
    primary: 'Strength',
    hitDie: 12,
    saves: ['str', 'con'],
    skills: {
      count: 2,
      from: ['animal-handling', 'athletics', 'intimidation', 'nature', 'perception', 'survival'],
    },
    weapons: 'Simple and Martial weapons',
    armor: { light: true, medium: true, shield: true },
    tools: null,
    equipment: [
      { id: 'A', items: ['Greataxe', '4 Handaxes', "Explorer's Pack"], gp: 15 },
      { id: 'B', items: [], gp: 75 },
    ],
    features: [
      {
        name: 'Rage',
        summary:
          'Bonus Action, not in Heavy armor: resistance to Bludgeoning/Piercing/Slashing, +2 Strength damage, Advantage on Strength checks and saves. 2 uses per Long Rest (regain one on a Short Rest).',
      },
      {
        name: 'Unarmored Defense',
        summary: 'Without armor, AC = 10 + Dex + Con (a Shield still works).',
      },
      {
        name: 'Weapon Mastery',
        summary: 'Use the mastery properties of two kinds of Simple or Martial melee weapons.',
      },
    ],
    spellcasting: null,
    unarmoredDefense: { ability: 'con', shieldAllowed: true },
    notes: ['Choose 2 weapon masteries (e.g. Greataxe, Handaxe).'],
  },
  {
    id: 'bard',
    name: 'Bard',
    page: 31,
    primary: 'Charisma',
    hitDie: 8,
    saves: ['dex', 'cha'],
    skills: { count: 3, from: ALL },
    weapons: 'Simple weapons',
    armor: { light: true },
    tools: 'Three Musical Instruments of your choice',
    equipment: [
      {
        id: 'A',
        items: ['Leather Armor', '2 Daggers', 'Musical Instrument', "Entertainer's Pack"],
        gp: 19,
      },
      { id: 'B', items: [], gp: 90 },
    ],
    features: [
      {
        name: 'Bardic Inspiration',
        summary:
          'Bonus Action: give a creature within 60 ft a d6 to add to a failed D20 Test. Uses = Charisma modifier (min 1) per Long Rest.',
      },
      {
        name: 'Spellcasting',
        summary: 'Charisma spellcasting: 2 cantrips, 4 prepared level 1 spells, 2 level 1 slots.',
      },
    ],
    spellcasting: { ability: 'cha', cantrips: 2, prepared: 4, slots: 2 },
    notes: ['Pick 2 Bard cantrips and 4 level 1 Bard spells.'],
  },
  {
    id: 'cleric',
    name: 'Cleric',
    page: 36,
    primary: 'Wisdom',
    hitDie: 8,
    saves: ['wis', 'cha'],
    skills: { count: 2, from: ['history', 'insight', 'medicine', 'persuasion', 'religion'] },
    weapons: 'Simple weapons',
    armor: { light: true, medium: true, shield: true },
    tools: null,
    equipment: [
      { id: 'A', items: ['Chain Shirt', 'Shield', 'Mace', 'Holy Symbol', "Priest's Pack"], gp: 7 },
      { id: 'B', items: [], gp: 110 },
    ],
    features: [
      {
        name: 'Spellcasting',
        summary: 'Wisdom spellcasting: 3 cantrips, 4 prepared level 1 spells, 2 level 1 slots.',
      },
      {
        name: 'Divine Order',
        summary:
          'Protector (Martial weapons, Heavy armor) or Thaumaturge (extra cantrip, bonus to Arcana/Religion).',
      },
    ],
    spellcasting: { ability: 'wis', cantrips: 3, prepared: 4, slots: 2 },
    choice: {
      id: 'divineOrder',
      label: 'Divine Order',
      options: [
        {
          id: 'protector',
          name: 'Protector',
          summary: 'Proficiency with Martial weapons and training with Heavy armor.',
          armor: ['heavy'],
          martialWeapons: true,
        },
        {
          id: 'thaumaturge',
          name: 'Thaumaturge',
          summary:
            'One extra Cleric cantrip; add your Wisdom modifier (min +1) to Intelligence (Arcana or Religion) checks.',
          extraCantrip: true,
        },
      ],
    },
    notes: ['Pick Cleric cantrips and 4 level 1 Cleric spells.'],
  },
  {
    id: 'druid',
    name: 'Druid',
    page: 41,
    primary: 'Wisdom',
    hitDie: 8,
    saves: ['int', 'wis'],
    skills: {
      count: 2,
      from: [
        'animal-handling',
        'arcana',
        'insight',
        'medicine',
        'nature',
        'perception',
        'religion',
        'survival',
      ],
    },
    weapons: 'Simple weapons',
    armor: { light: true, shield: true },
    tools: 'Herbalism Kit',
    equipment: [
      {
        id: 'A',
        items: [
          'Leather Armor',
          'Shield',
          'Sickle',
          'Druidic Focus (Quarterstaff)',
          "Explorer's Pack",
          'Herbalism Kit',
        ],
        gp: 9,
      },
      { id: 'B', items: [], gp: 50 },
    ],
    features: [
      {
        name: 'Spellcasting',
        summary: 'Wisdom spellcasting: 2 cantrips, 4 prepared level 1 spells, 2 level 1 slots.',
      },
      { name: 'Druidic', summary: 'You know Druidic and always have Speak with Animals prepared.' },
      {
        name: 'Primal Order',
        summary:
          'Magician (extra cantrip, bonus to Arcana/Nature) or Warden (Martial weapons, Medium armor).',
      },
    ],
    spellcasting: { ability: 'wis', cantrips: 2, prepared: 4, slots: 2 },
    choice: {
      id: 'primalOrder',
      label: 'Primal Order',
      options: [
        {
          id: 'magician',
          name: 'Magician',
          summary:
            'One extra Druid cantrip; add your Wisdom modifier (min +1) to Intelligence (Arcana or Nature) checks.',
          extraCantrip: true,
        },
        {
          id: 'warden',
          name: 'Warden',
          summary: 'Proficiency with Martial weapons and training with Medium armor.',
          armor: ['medium'],
          martialWeapons: true,
        },
      ],
    },
    notes: ['Pick Druid cantrips and 4 level 1 Druid spells.'],
  },
  {
    id: 'fighter',
    name: 'Fighter',
    page: 47,
    primary: 'Strength or Dexterity',
    hitDie: 10,
    saves: ['str', 'con'],
    skills: {
      count: 2,
      from: [
        'acrobatics',
        'animal-handling',
        'athletics',
        'history',
        'insight',
        'intimidation',
        'persuasion',
        'perception',
        'survival',
      ],
    },
    weapons: 'Simple and Martial weapons',
    armor: { light: true, medium: true, heavy: true, shield: true },
    tools: null,
    equipment: [
      {
        id: 'A',
        items: ['Chain Mail', 'Greatsword', 'Flail', '8 Javelins', "Dungeoneer's Pack"],
        gp: 4,
      },
      {
        id: 'B',
        items: [
          'Studded Leather Armor',
          'Scimitar',
          'Shortsword',
          'Longbow',
          '20 Arrows',
          'Quiver',
          "Dungeoneer's Pack",
        ],
        gp: 11,
      },
      { id: 'C', items: [], gp: 155 },
    ],
    features: [
      { name: 'Fighting Style', summary: 'Gain a Fighting Style feat of your choice.' },
      {
        name: 'Second Wind',
        summary:
          'Bonus Action: regain 1d10 + Fighter level HP. 2 uses (regain one on a Short Rest, all on a Long Rest).',
      },
      {
        name: 'Weapon Mastery',
        summary: 'Use the mastery properties of three kinds of Simple or Martial weapons.',
      },
    ],
    spellcasting: null,
    fightingStyle: true,
    notes: ['Choose 3 weapon masteries.'],
  },
  {
    id: 'monk',
    name: 'Monk',
    page: 49,
    primary: 'Dexterity and Wisdom',
    hitDie: 8,
    saves: ['str', 'dex'],
    skills: {
      count: 2,
      from: ['acrobatics', 'athletics', 'history', 'insight', 'religion', 'stealth'],
    },
    weapons: 'Simple weapons and Martial weapons that have the Light property',
    armor: {},
    tools: "One type of Artisan's Tools or Musical Instrument",
    equipment: [
      {
        id: 'A',
        items: ['Spear', '5 Daggers', "Artisan's Tools or Musical Instrument", "Explorer's Pack"],
        gp: 11,
      },
      { id: 'B', items: [], gp: 50 },
    ],
    features: [
      {
        name: 'Martial Arts',
        summary:
          'Unarmed Strikes and Monk weapons can use Dex, deal 1d6, and you can make an Unarmed Strike as a Bonus Action.',
      },
      { name: 'Unarmored Defense', summary: 'Without armor or a Shield, AC = 10 + Dex + Wis.' },
    ],
    spellcasting: null,
    unarmoredDefense: { ability: 'wis', shieldAllowed: false },
    notes: [],
  },
  {
    id: 'paladin',
    name: 'Paladin',
    page: 53,
    primary: 'Strength and Charisma',
    hitDie: 10,
    saves: ['wis', 'cha'],
    skills: {
      count: 2,
      from: ['athletics', 'insight', 'intimidation', 'medicine', 'persuasion', 'religion'],
    },
    weapons: 'Simple and Martial weapons',
    armor: { light: true, medium: true, heavy: true, shield: true },
    tools: null,
    equipment: [
      {
        id: 'A',
        items: ['Chain Mail', 'Shield', 'Longsword', '6 Javelins', 'Holy Symbol', "Priest's Pack"],
        gp: 9,
      },
      { id: 'B', items: [], gp: 150 },
    ],
    features: [
      {
        name: 'Lay On Hands',
        summary:
          'Bonus Action: restore HP from a pool of 5 × Paladin level, refreshed on a Long Rest.',
      },
      {
        name: 'Spellcasting',
        summary: 'Charisma spellcasting: 2 prepared level 1 spells, 2 level 1 slots.',
      },
      {
        name: 'Weapon Mastery',
        summary: 'Use the mastery properties of two kinds of weapons you are proficient with.',
      },
    ],
    spellcasting: { ability: 'cha', cantrips: 0, prepared: 2, slots: 2 },
    notes: ['Choose 2 weapon masteries. Pick 2 level 1 Paladin spells.'],
  },
  {
    id: 'ranger',
    name: 'Ranger',
    page: 57,
    primary: 'Dexterity and Wisdom',
    hitDie: 10,
    saves: ['str', 'dex'],
    skills: {
      count: 3,
      from: [
        'animal-handling',
        'athletics',
        'insight',
        'investigation',
        'nature',
        'perception',
        'stealth',
        'survival',
      ],
    },
    weapons: 'Simple and Martial weapons',
    armor: { light: true, medium: true, shield: true },
    tools: null,
    equipment: [
      {
        id: 'A',
        items: [
          'Studded Leather Armor',
          'Scimitar',
          'Shortsword',
          'Longbow',
          '20 Arrows',
          'Quiver',
          'Druidic Focus (sprig of mistletoe)',
          "Explorer's Pack",
        ],
        gp: 7,
      },
      { id: 'B', items: [], gp: 150 },
    ],
    features: [
      {
        name: 'Spellcasting',
        summary: 'Wisdom spellcasting: 2 prepared level 1 spells, 2 level 1 slots.',
      },
      {
        name: 'Favored Enemy',
        summary: "Hunter's Mark is always prepared; cast it twice per Long Rest without a slot.",
      },
      {
        name: 'Weapon Mastery',
        summary: 'Use the mastery properties of two kinds of weapons you are proficient with.',
      },
    ],
    spellcasting: { ability: 'wis', cantrips: 0, prepared: 2, slots: 2 },
    notes: ['Choose 2 weapon masteries. Pick 2 level 1 Ranger spells.'],
  },
  {
    id: 'rogue',
    name: 'Rogue',
    page: 61,
    primary: 'Dexterity',
    hitDie: 8,
    saves: ['dex', 'int'],
    skills: {
      count: 4,
      from: [
        'acrobatics',
        'athletics',
        'deception',
        'insight',
        'intimidation',
        'investigation',
        'perception',
        'persuasion',
        'sleight-of-hand',
        'stealth',
      ],
    },
    weapons: 'Simple weapons and Martial weapons that have the Finesse or Light property',
    armor: { light: true },
    tools: "Thieves' Tools",
    equipment: [
      {
        id: 'A',
        items: [
          'Leather Armor',
          '2 Daggers',
          'Shortsword',
          'Shortbow',
          '20 Arrows',
          'Quiver',
          "Thieves' Tools",
          "Burglar's Pack",
        ],
        gp: 8,
      },
      { id: 'B', items: [], gp: 100 },
    ],
    features: [
      {
        name: 'Expertise',
        summary: 'Double your Proficiency Bonus for two of your skill proficiencies.',
      },
      {
        name: 'Sneak Attack',
        summary:
          'Once per turn, +1d6 damage with a Finesse or Ranged weapon when you have Advantage or an ally is next to the target.',
      },
      {
        name: "Thieves' Cant",
        summary: "You know Thieves' Cant and one more language of your choice.",
      },
      {
        name: 'Weapon Mastery',
        summary: 'Use the mastery properties of two kinds of weapons you are proficient with.',
      },
    ],
    spellcasting: null,
    expertise: 2,
    notes: ['Choose 2 weapon masteries and 1 extra language.'],
  },
  {
    id: 'sorcerer',
    name: 'Sorcerer',
    page: 64,
    primary: 'Charisma',
    hitDie: 6,
    saves: ['con', 'cha'],
    skills: {
      count: 2,
      from: ['arcana', 'deception', 'insight', 'intimidation', 'persuasion', 'religion'],
    },
    weapons: 'Simple weapons',
    armor: {},
    tools: null,
    equipment: [
      {
        id: 'A',
        items: ['Spear', '2 Daggers', 'Arcane Focus (crystal)', "Dungeoneer's Pack"],
        gp: 28,
      },
      { id: 'B', items: [], gp: 50 },
    ],
    features: [
      {
        name: 'Spellcasting',
        summary: 'Charisma spellcasting: 4 cantrips, 2 prepared level 1 spells, 2 level 1 slots.',
      },
      {
        name: 'Innate Sorcery',
        summary:
          'Bonus Action, twice per Long Rest: for 1 minute your spell save DC rises by 1 and your Sorcerer spell attacks have Advantage.',
      },
    ],
    spellcasting: { ability: 'cha', cantrips: 4, prepared: 2, slots: 2 },
    notes: ['Pick 4 Sorcerer cantrips and 2 level 1 Sorcerer spells.'],
  },
  {
    id: 'warlock',
    name: 'Warlock',
    page: 70,
    primary: 'Charisma',
    hitDie: 8,
    saves: ['wis', 'cha'],
    skills: {
      count: 2,
      from: [
        'arcana',
        'deception',
        'history',
        'intimidation',
        'investigation',
        'nature',
        'religion',
      ],
    },
    weapons: 'Simple weapons',
    armor: { light: true },
    tools: null,
    equipment: [
      {
        id: 'A',
        items: [
          'Leather Armor',
          'Sickle',
          '2 Daggers',
          'Arcane Focus (orb)',
          'Book (occult lore)',
          "Scholar's Pack",
        ],
        gp: 15,
      },
      { id: 'B', items: [], gp: 100 },
    ],
    features: [
      {
        name: 'Eldritch Invocations',
        summary: 'You gain one Eldritch Invocation of your choice, such as Pact of the Tome.',
      },
      {
        name: 'Pact Magic',
        summary:
          'Charisma spellcasting: 2 cantrips, 2 prepared level 1 spells, 1 Pact slot (regained on a Short or Long Rest).',
      },
    ],
    spellcasting: { ability: 'cha', cantrips: 2, prepared: 2, slots: 1, pact: true },
    notes: ['Choose 1 Eldritch Invocation. Pick 2 Warlock cantrips and 2 level 1 Warlock spells.'],
  },
  {
    id: 'wizard',
    name: 'Wizard',
    page: 77,
    primary: 'Intelligence',
    hitDie: 6,
    saves: ['int', 'wis'],
    skills: {
      count: 2,
      from: ['arcana', 'history', 'insight', 'investigation', 'medicine', 'nature', 'religion'],
    },
    weapons: 'Simple weapons',
    armor: {},
    tools: null,
    equipment: [
      {
        id: 'A',
        items: ['2 Daggers', 'Arcane Focus (Quarterstaff)', 'Robe', 'Spellbook', "Scholar's Pack"],
        gp: 5,
      },
      { id: 'B', items: [], gp: 55 },
    ],
    features: [
      {
        name: 'Spellcasting',
        summary:
          'Intelligence spellcasting: 3 cantrips; a spellbook of six level 1 spells, 4 prepared; 2 level 1 slots.',
      },
      {
        name: 'Ritual Adept',
        summary: 'Cast any Ritual spell in your spellbook as a Ritual without preparing it.',
      },
      {
        name: 'Arcane Recovery',
        summary:
          'Once a day after a Short Rest, regain expended slots totalling up to half your Wizard level (rounded up).',
      },
    ],
    spellcasting: { ability: 'int', cantrips: 3, prepared: 4, slots: 2 },
    notes: ['Pick 3 Wizard cantrips, 6 spellbook spells, and prepare 4.'],
  },
  TINKERER,
];

// ---- backgrounds (p. 83) ------------------------------------------------------------------

export type BackgroundDef = {
  id: string;
  name: string;
  page: number;
  abilities: [Ability, Ability, Ability];
  feat: {
    id: OriginFeatId;
    label: string;
    /** Magic Initiate: its fixed spell list. */ list?: MagicInitiateList;
  };
  skills: [SkillId, SkillId];
  tool: string;
  equipment: EquipmentOption[];
};
export const BACKGROUNDS: BackgroundDef[] = [
  {
    id: 'acolyte',
    name: 'Acolyte',
    page: 83,
    abilities: ['int', 'wis', 'cha'],
    feat: { id: 'magic-initiate', label: 'Magic Initiate (Cleric)', list: 'cleric' },
    skills: ['insight', 'religion'],
    tool: "Calligrapher's Supplies",
    equipment: [
      {
        id: 'A',
        items: [
          "Calligrapher's Supplies",
          'Book (prayers)',
          'Holy Symbol',
          'Parchment (10 sheets)',
          'Robe',
        ],
        gp: 8,
      },
      { id: 'B', items: [], gp: 50 },
    ],
  },
  {
    id: 'criminal',
    name: 'Criminal',
    page: 83,
    abilities: ['dex', 'con', 'int'],
    feat: { id: 'alert', label: 'Alert' },
    skills: ['sleight-of-hand', 'stealth'],
    tool: "Thieves' Tools",
    equipment: [
      {
        id: 'A',
        items: ['2 Daggers', "Thieves' Tools", 'Crowbar', '2 Pouches', "Traveler's Clothes"],
        gp: 16,
      },
      { id: 'B', items: [], gp: 50 },
    ],
  },
  {
    id: 'sage',
    name: 'Sage',
    page: 83,
    abilities: ['con', 'int', 'wis'],
    feat: { id: 'magic-initiate', label: 'Magic Initiate (Wizard)', list: 'wizard' },
    skills: ['arcana', 'history'],
    tool: "Calligrapher's Supplies",
    equipment: [
      {
        id: 'A',
        items: [
          'Quarterstaff',
          "Calligrapher's Supplies",
          'Book (history)',
          'Parchment (8 sheets)',
          'Robe',
        ],
        gp: 8,
      },
      { id: 'B', items: [], gp: 50 },
    ],
  },
  {
    id: 'soldier',
    name: 'Soldier',
    page: 83,
    abilities: ['str', 'dex', 'con'],
    feat: { id: 'savage-attacker', label: 'Savage Attacker' },
    skills: ['athletics', 'intimidation'],
    tool: 'One kind of Gaming Set',
    equipment: [
      {
        id: 'A',
        items: [
          'Spear',
          'Shortbow',
          '20 Arrows',
          'Gaming Set',
          "Healer's Kit",
          'Quiver',
          "Traveler's Clothes",
        ],
        gp: 14,
      },
      { id: 'B', items: [], gp: 50 },
    ],
  },
];

// ---- species (pp. 84–86) ------------------------------------------------------------------

export type SpeciesChoice = {
  label: string;
  options: {
    id: string;
    name: string;
    summary: string;
    speed?: number;
    darkvision?: number;
  }[];
};
export type SpeciesDef = {
  id: string;
  name: string;
  page: number;
  /** `choice`: Small or Medium, chosen by the player. */
  size: 'medium' | 'small' | 'choice';
  speed: number;
  darkvision: number;
  traits: Feature[];
  choice?: SpeciesChoice;
  /** A skill granted by a trait: from a short list, or any skill. */
  skillChoice?: SkillId[] | 'any';
  /** Human: an Origin feat of the player's choice. */
  originFeat?: true;
  /** Dwarven Toughness: +1 HP per level. */
  hpPerLevel?: number;
};
export const SPECIES: SpeciesDef[] = [
  {
    id: 'dragonborn',
    name: 'Dragonborn',
    page: 84,
    size: 'medium',
    speed: 30,
    darkvision: 60,
    traits: [
      {
        name: 'Breath Weapon',
        summary:
          'Replace an attack with a 15-ft Cone or 30-ft Line: Dex save (DC 8 + Con + PB), 1d10 damage of your ancestry type. Uses = PB per Long Rest.',
      },
      { name: 'Damage Resistance', summary: 'Resistance to your ancestry’s damage type.' },
      { name: 'Darkvision', summary: '60 feet.' },
    ],
    choice: {
      label: 'Draconic Ancestry',
      options: [
        { id: 'black', name: 'Black (Acid)', summary: 'Acid' },
        { id: 'blue', name: 'Blue (Lightning)', summary: 'Lightning' },
        { id: 'brass', name: 'Brass (Fire)', summary: 'Fire' },
        { id: 'bronze', name: 'Bronze (Lightning)', summary: 'Lightning' },
        { id: 'copper', name: 'Copper (Acid)', summary: 'Acid' },
        { id: 'gold', name: 'Gold (Fire)', summary: 'Fire' },
        { id: 'green', name: 'Green (Poison)', summary: 'Poison' },
        { id: 'red', name: 'Red (Fire)', summary: 'Fire' },
        { id: 'silver', name: 'Silver (Cold)', summary: 'Cold' },
        { id: 'white', name: 'White (Cold)', summary: 'Cold' },
      ],
    },
  },
  {
    id: 'dwarf',
    name: 'Dwarf',
    page: 84,
    size: 'medium',
    speed: 30,
    darkvision: 120,
    traits: [
      { name: 'Darkvision', summary: '120 feet.' },
      {
        name: 'Dwarven Resilience',
        summary: 'Resistance to Poison damage; Advantage on saves against being Poisoned.',
      },
      { name: 'Dwarven Toughness', summary: '+1 HP maximum per level (already included).' },
      {
        name: 'Stonecunning',
        summary:
          'Bonus Action: Tremorsense 60 ft for 10 minutes while touching stone. Uses = PB per Long Rest.',
      },
    ],
    hpPerLevel: 1,
  },
  {
    id: 'elf',
    name: 'Elf',
    page: 84,
    size: 'medium',
    speed: 30,
    darkvision: 60,
    traits: [
      { name: 'Fey Ancestry', summary: 'Advantage on saves against being Charmed.' },
      { name: 'Keen Senses', summary: 'Proficiency in Insight, Perception or Survival.' },
      { name: 'Trance', summary: 'No sleep needed; a Long Rest takes 4 hours of meditation.' },
    ],
    choice: {
      label: 'Elven Lineage',
      options: [
        {
          id: 'drow',
          name: 'Drow',
          summary: 'Darkvision 120 ft; Dancing Lights cantrip.',
          darkvision: 120,
        },
        {
          id: 'high-elf',
          name: 'High Elf',
          summary: 'Prestidigitation cantrip (swap for another Wizard cantrip on a Long Rest).',
        },
        {
          id: 'wood-elf',
          name: 'Wood Elf',
          summary: 'Speed 35 ft; Druidcraft cantrip.',
          speed: 35,
        },
      ],
    },
    skillChoice: ['insight', 'perception', 'survival'],
  },
  {
    id: 'gnome',
    name: 'Gnome',
    page: 85,
    size: 'small',
    speed: 30,
    darkvision: 60,
    traits: [
      { name: 'Darkvision', summary: '60 feet.' },
      {
        name: 'Gnomish Cunning',
        summary: 'Advantage on Intelligence, Wisdom and Charisma saving throws.',
      },
    ],
    choice: {
      label: 'Gnomish Lineage',
      options: [
        {
          id: 'forest',
          name: 'Forest Gnome',
          summary: 'Minor Illusion cantrip; Speak with Animals PB times per Long Rest.',
        },
        {
          id: 'rock',
          name: 'Rock Gnome',
          summary: 'Mending and Prestidigitation cantrips; build tiny clockwork devices.',
        },
      ],
    },
  },
  {
    id: 'goliath',
    name: 'Goliath',
    page: 85,
    size: 'medium',
    speed: 35,
    darkvision: 0,
    traits: [
      { name: 'Large Form', summary: 'From level 5.' },
      { name: 'Powerful Build', summary: 'Advantage on checks to end the Grappled condition.' },
    ],
    choice: {
      label: 'Giant Ancestry',
      options: [
        {
          id: 'cloud',
          name: "Cloud's Jaunt",
          summary: 'Bonus Action: teleport up to 30 ft. Uses = PB per Long Rest.',
        },
        {
          id: 'fire',
          name: "Fire's Burn",
          summary: 'On a hit, +1d10 Fire damage. Uses = PB per Long Rest.',
        },
        {
          id: 'frost',
          name: "Frost's Chill",
          summary: 'On a hit, +1d6 Cold damage and −10 ft Speed. Uses = PB per Long Rest.',
        },
        {
          id: 'hill',
          name: "Hill's Tumble",
          summary: 'On a hit, knock a Large or smaller target Prone. Uses = PB per Long Rest.',
        },
        {
          id: 'stone',
          name: "Stone's Endurance",
          summary: 'Reaction: reduce damage by 1d12 + Con. Uses = PB per Long Rest.',
        },
        {
          id: 'storm',
          name: "Storm's Thunder",
          summary:
            'Reaction: 1d8 Thunder damage to an attacker within 60 ft. Uses = PB per Long Rest.',
        },
      ],
    },
  },
  {
    id: 'halfling',
    name: 'Halfling',
    page: 86,
    size: 'small',
    speed: 30,
    darkvision: 0,
    traits: [
      { name: 'Brave', summary: 'Advantage on saves against being Frightened.' },
      { name: 'Halfling Nimbleness', summary: 'Move through the space of a larger creature.' },
      { name: 'Luck', summary: 'Reroll a 1 on the d20 of a D20 Test.' },
      { name: 'Naturally Stealthy', summary: 'Hide behind a creature at least one size larger.' },
    ],
  },
  {
    id: 'human',
    name: 'Human',
    page: 86,
    size: 'choice',
    speed: 30,
    darkvision: 0,
    traits: [
      { name: 'Resourceful', summary: 'Gain Heroic Inspiration whenever you finish a Long Rest.' },
      { name: 'Skillful', summary: 'Proficiency in one skill of your choice.' },
      { name: 'Versatile', summary: 'An Origin feat of your choice.' },
    ],
    skillChoice: 'any',
    originFeat: true,
  },
  {
    id: 'orc',
    name: 'Orc',
    page: 86,
    size: 'medium',
    speed: 30,
    darkvision: 120,
    traits: [
      {
        name: 'Adrenaline Rush',
        summary:
          'Dash as a Bonus Action and gain PB temporary HP. Uses = PB per Short or Long Rest.',
      },
      { name: 'Darkvision', summary: '120 feet.' },
      { name: 'Relentless Endurance', summary: 'Once per Long Rest, drop to 1 HP instead of 0.' },
    ],
  },
  {
    id: 'tiefling',
    name: 'Tiefling',
    page: 86,
    size: 'choice',
    speed: 30,
    darkvision: 60,
    traits: [
      { name: 'Darkvision', summary: '60 feet.' },
      { name: 'Otherworldly Presence', summary: 'You know the Thaumaturgy cantrip.' },
    ],
    choice: {
      label: 'Fiendish Legacy',
      options: [
        { id: 'abyssal', name: 'Abyssal', summary: 'Resistance to Poison; Poison Spray cantrip.' },
        {
          id: 'chthonic',
          name: 'Chthonic',
          summary: 'Resistance to Necrotic; Chill Touch cantrip.',
        },
        { id: 'infernal', name: 'Infernal', summary: 'Resistance to Fire; Fire Bolt cantrip.' },
      ],
    },
  },
  FORGED,
];

export const classById = (id: string) =>
  CLASSES.find((c) => c.id === id) ?? homebrewClassDefs().find((c) => c.id === id);
/** SRD + original classes, then the campaign's homebrew. */
export const allClasses = (): ClassDef[] => [...CLASSES, ...homebrewClassDefs()];
export const backgroundById = (id: string) => BACKGROUNDS.find((b) => b.id === id);
export const speciesById = (id: string) =>
  SPECIES.find((s) => s.id === id) ?? homebrewSpeciesDefs().find((s) => s.id === id);
export const allSpecies = (): SpeciesDef[] => [...SPECIES, ...homebrewSpeciesDefs()];
export const skillById = (id: string) => SKILLS.find((s) => s.id === id);
