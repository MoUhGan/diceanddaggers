import type { ClassDef, SpeciesDef } from './data';
import type { ClassFeatureDef, SubclassDef } from './features';
import { homebrewSpellList } from './homebrew';

/**
 * ORIGINAL content written for this project (owner request 2026-11-17): a gadget-building
 * class and a constructed species. This is NOT from the SRD or any published book; names,
 * mechanics and wording are our own. `page: 0` marks original content in the builder.
 */

export const TINKERER: ClassDef = {
  id: 'tinkerer',
  name: 'Tinkerer',
  page: 0,
  primary: 'Intelligence',
  hitDie: 8,
  saves: ['con', 'int'],
  skills: {
    count: 2,
    from: [
      'arcana',
      'history',
      'investigation',
      'medicine',
      'nature',
      'perception',
      'sleight-of-hand',
    ],
  },
  weapons: 'Simple weapons',
  armor: { light: true, medium: true, shield: true },
  tools: "Tinker's Tools and one Artisan's Tools of your choice",
  equipment: [
    {
      id: 'A',
      items: [
        'Leather Armor',
        'Dagger',
        'Light Crossbow',
        '20 Bolts',
        "Tinker's Tools",
        "Dungeoneer's Pack",
      ],
      gp: 12,
    },
    { id: 'B', items: [], gp: 140 },
  ],
  features: [
    {
      name: 'Gadget Magic',
      summary:
        'Intelligence spellcasting worked through your tools (they are your focus): 2 cantrips, 2 prepared level 1 spells, 2 level 1 slots. Change your prepared list after a Long Rest.',
    },
    {
      name: 'Pocket Contraptions',
      summary:
        'Magic action: assemble a Tiny gadget that works until your next Long Rest — a hand lamp (bright light 20 ft), a clicker that makes any sound you set, a spring grapnel (30 ft line), or a smoke puff (5-ft cube, 1 minute). Gadgets at once = Intelligence modifier (min 1).',
    },
  ],
  spellcasting: { ability: 'int', cantrips: 2, prepared: 2, slots: 2 },
  notes: ['Pick 2 Tinkerer cantrips and 2 level 1 Tinkerer spells.', 'Note your Artisan’s Tools.'],
};

/** Tinkerer spell list: SRD spells our gadgeteers can cast. */
export const TINKERER_SPELLS = [
  // cantrips
  'mending',
  'light',
  'fire-bolt',
  'guidance',
  'mage-hand',
  'prestidigitation',
  'ray-of-frost',
  'shocking-grasp',
  'spare-the-dying',
  // level 1
  'cure-wounds',
  'detect-magic',
  'disguise-self',
  'expeditious-retreat',
  'faerie-fire',
  'false-life',
  'feather-fall',
  'grease',
  'identify',
  'jump',
  'longstrider',
  'sanctuary',
  'thunderwave',
  // level 2
  'aid',
  'arcane-lock',
  'blur',
  'enhance-ability',
  'heat-metal',
  'invisibility',
  'levitate',
  'magic-weapon',
  'see-invisibility',
  'spider-climb',
  'web',
  'rope-trick',
  // level 3
  'dispel-magic',
  'haste',
  'protection-from-energy',
  'revivify',
  'fly',
  'glyph-of-warding',
  'water-breathing',
  'tiny-hut',
];

/** Is this spell on that class's list (SRD lists plus our original classes)? */
export const onSpellList = (spell: { id: string; classes: string[] }, list: string): boolean => {
  const hb = homebrewSpellList(list);
  if (hb && hb !== list) return onSpellList(spell, hb);
  return (
    spell.classes.includes(list) || (list === 'tinkerer' && TINKERER_SPELLS.includes(spell.id))
  );
};

export const ORIGINAL_SUBCLASSES: SubclassDef[] = [
  {
    id: 'clockwork-companion',
    classId: 'tinkerer',
    name: 'Clockwork Companion',
    summary: 'You build and command a loyal little machine that fights and scouts beside you.',
  },
  {
    id: 'boomsmith',
    classId: 'tinkerer',
    name: 'Boomsmith',
    summary: 'You mix volatile charges and throw them where they will do the most good (or harm).',
  },
];

export const ORIGINAL_FEATURES: ClassFeatureDef[] = [
  {
    classId: 'tinkerer',
    subclass: null,
    level: 2,
    name: 'Overclock',
    text: 'When you finish a Long Rest, tune up to two nonmagical items you touch; each stays tuned until your next Long Rest. A tuned weapon gets +1 to attack and damage rolls; tuned armor or a Shield gives +1 AC; tuned tools give a +2 bonus to checks made with them. An item can hold one tune at a time.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 3,
    name: 'Field Repair',
    text: 'Bonus Action: touch a creature or object and patch it up, restoring 1d6 + your Intelligence modifier Hit Points (2d6 + Int to a construct or a Forged). Uses = your Proficiency Bonus per Long Rest.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 5,
    name: 'Bigger Toolbox',
    text: 'Overclock now tunes up to three items, and you can have one more Pocket Contraption working at once.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 6,
    name: 'Reinforced Plating',
    text: 'When you finish a Long Rest, bolt spare plating onto one willing creature (you included): it has Temporary Hit Points equal to your Tinkerer level until it loses them or you finish another Long Rest.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 7,
    name: 'Clutch Adjustment',
    text: 'Reaction when a creature you can see within 30 ft fails an ability check or saving throw: shout a quick fix and add your Intelligence modifier (min +1) to the roll, possibly turning it into a success. Uses = your Intelligence modifier (min 1) per Long Rest.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 9,
    name: 'Expanded Toolbox',
    text: 'Overclock now tunes up to four items, and a tuned weapon or armor gives +2 instead of +1.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 11,
    name: 'Stored Charge',
    text: 'When you finish a Long Rest, store one level 1 or 2 Tinkerer spell you have prepared in a trinket. Whoever holds it can cast that spell with your spellcasting ability, without a slot, a number of times equal to your Intelligence modifier (min 1) before your next Long Rest.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 14,
    name: 'Overdrive',
    text: 'Bonus Action, once per Long Rest: for 1 minute your gadgets run hot — you and your companion or charges have Advantage on attack rolls, and your Overclocked items give an extra +1.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 18,
    name: 'Masterwork',
    text: 'Overclock tunes up to six items, and a tuned weapon or armor gives +3.',
  },
  {
    classId: 'tinkerer',
    subclass: null,
    level: 20,
    name: 'Grand Design',
    text: 'When you would drop to 0 Hit Points, your failsafe kicks in: you drop to 1 Hit Point instead and regain Hit Points equal to twice your Tinkerer level. Once per Long Rest.',
  },
  {
    classId: 'tinkerer',
    subclass: 'clockwork-companion',
    level: 9,
    name: 'Reinforced Frame',
    text: 'Your companion’s Hit Points become 7 × your Tinkerer level and its AC increases by 1. It has Resistance to Poison and Psychic damage.',
  },
  {
    classId: 'tinkerer',
    subclass: 'clockwork-companion',
    level: 15,
    name: 'Twin Engines',
    text: 'Your companion makes two attacks when you command it to attack, and once per turn one of its hits can push the target 10 ft or knock it Prone.',
  },
  {
    classId: 'tinkerer',
    subclass: 'boomsmith',
    level: 9,
    name: 'Shaped Charges',
    text: 'Your Blast Charges can fill a 10-ft-radius Sphere or a 30-ft Line, and creatures that fail the save are also Deafened until the end of your next turn.',
  },
  {
    classId: 'tinkerer',
    subclass: 'boomsmith',
    level: 15,
    name: 'Grand Finale',
    text: 'Your Blast Charges deal 5d6 damage, and you regain all expended charges when you finish a Short Rest.',
  },
  {
    classId: 'tinkerer',
    subclass: 'clockwork-companion',
    level: 3,
    name: 'Clockwork Companion',
    text: 'You build a Small clockwork creature (AC 13 + your Proficiency Bonus, HP 5 × your Tinkerer level, Speed 30 ft, climb 20 ft). It acts on your turn: it can Dodge, Help or move on its own; as a Bonus Action you command it to make a melee attack (your spell attack bonus, 1d8 + your Proficiency Bonus Force damage). If it is destroyed, you can rebuild it during a Long Rest, or spend a level 1+ spell slot as a Magic action to rebuild it at full HP.',
  },
  {
    classId: 'tinkerer',
    subclass: 'clockwork-companion',
    level: 3,
    name: 'Bonus Gadget Spells',
    text: 'You always have Faerie Fire and Longstrider prepared (at level 5 also Aid and Spider Climb); they do not count against your prepared spells.',
  },
  {
    classId: 'tinkerer',
    subclass: 'clockwork-companion',
    level: 5,
    name: 'Linked Gears',
    text: 'When you take the Attack action or cast a cantrip, your companion can make its attack as part of the same action. It also adds your Intelligence modifier to its saving throws.',
  },
  {
    classId: 'tinkerer',
    subclass: 'boomsmith',
    level: 3,
    name: 'Blast Charges',
    text: 'Bonus Action: throw a charge at a point within 30 ft. Each creature in a 5-ft-radius Sphere there makes a Dexterity save against your spell save DC, taking 2d6 Fire or Thunder damage (your choice) on a failure, or half on a success. Uses = your Intelligence modifier (min 1) per Long Rest; you can also spend a level 1+ spell slot to make another charge.',
  },
  {
    classId: 'tinkerer',
    subclass: 'boomsmith',
    level: 3,
    name: 'Bonus Gadget Spells',
    text: 'You always have Thunderwave and Grease prepared (at level 5 also Heat Metal and Web); they do not count against your prepared spells.',
  },
  {
    classId: 'tinkerer',
    subclass: 'boomsmith',
    level: 5,
    name: 'Bigger Bang',
    text: 'Your Blast Charges deal 3d6 damage, and you can choose one creature in the blast to be spared automatically.',
  },
];

export const FORGED: SpeciesDef = {
  id: 'forged',
  name: 'Forged',
  page: 0,
  size: 'medium',
  speed: 30,
  darkvision: 0,
  traits: [
    {
      name: 'Made, Not Born',
      summary:
        'You don’t need to eat, drink or breathe (you still enjoy it). You can’t catch diseases, and magic can’t make you fall asleep.',
    },
    {
      name: 'Riveted Frame',
      summary: 'Resistance to Poison damage, and Advantage on saves against being Poisoned.',
    },
    {
      name: 'Watchful Idle',
      summary:
        'A Long Rest takes 6 hours of standing still with your senses fully alert; you can see and hear normally during it.',
    },
    {
      name: 'Pressure Valve',
      summary:
        'Reaction when you take damage: vent scalding steam — each creature of your choice within 5 ft takes Fire damage equal to your Proficiency Bonus. Uses = your Proficiency Bonus per Long Rest.',
    },
    {
      name: 'Purpose-Built',
      summary:
        'You were made for a job: proficiency in one of Athletics, Insight, Investigation or Perception.',
    },
  ],
  skillChoice: ['athletics', 'insight', 'investigation', 'perception'],
};
