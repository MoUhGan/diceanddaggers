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
  'acid-splash',
  'dancing-lights',
  'message',
  'poison-spray',
  'resistance',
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
  'alter-self',
  'continual-flame',
  'darkvision',
  'enlarge-reduce',
  'lesser-restoration',
  'magic-mouth',
  'protection-from-poison',
  // level 3
  'dispel-magic',
  'haste',
  'protection-from-energy',
  'revivify',
  'fly',
  'glyph-of-warding',
  'water-breathing',
  'tiny-hut',
  'blink',
  'create-food-and-water',
  'water-walk',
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
    summary:
      'You build and command a loyal machine: a sturdy guard that fights beside you, or a tiny scout that flies ahead.',
  },
  {
    // Shown as Sparkslinger (owner rename 2026-11-23); the id stays so saved characters keep it.
    id: 'boomsmith',
    classId: 'tinkerer',
    name: 'Sparkslinger',
    summary:
      'You throw volatile charges and fire crackling bolts through a charged focus — damage is your trade.',
  },
  {
    id: 'ironclad',
    classId: 'tinkerer',
    name: 'Ironclad',
    summary:
      'You build a powered suit around yourself, with a weapon built in and modules you swap.',
  },
  {
    id: 'brewwright',
    classId: 'tinkerer',
    name: 'Brewwright',
    summary: 'You brew bubbling elixirs that heal, toughen, speed up or lift your friends.',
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
    text: 'Your companion’s AC increases by 1 and it has Resistance to Poison and Psychic damage. A guard’s Hit Points become 7 × your Tinkerer level; a scout’s become 4 × your Tinkerer level and its flying speed becomes 60 ft.',
  },
  {
    classId: 'tinkerer',
    subclass: 'clockwork-companion',
    level: 15,
    name: 'Twin Engines',
    text: 'A guard makes two attacks when you command it to attack, and once per turn one of its hits can push the target 10 ft or knock it Prone. A scout can turn Invisible as a Bonus Action until it attacks or you command it to deliver a spell, and you can cast a Tinkerer spell through it from any distance while you share its senses.',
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
    text: 'You build a clockwork creature and choose its frame (you can rebuild it as the other frame during a Long Rest). Guard: Small, AC 13 + your Proficiency Bonus, HP 5 × your Tinkerer level, Speed 30 ft, climb 20 ft; as a Bonus Action you command it to make a melee attack (your spell attack bonus, 1d8 + your Proficiency Bonus Force damage). Scout: Tiny, AC 13 + your Proficiency Bonus, HP 2 × your Tinkerer level, Speed 20 ft, fly 30 ft; it does not attack, but as a Bonus Action you can see and hear through it until the start of your next turn, and when you cast a Tinkerer spell with a range of Touch it can deliver the spell if it is within 120 ft of you. Either frame acts on your turn and can Dodge, Help or move on its own. If it is destroyed, rebuild it during a Long Rest, or spend a level 1+ spell slot as a Magic action to rebuild it at full HP.',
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
  {
    classId: 'tinkerer',
    subclass: 'boomsmith',
    level: 3,
    name: 'Charged Focus',
    text: 'You rewire a wand, rod or light crossbow into a charged focus and can cast Tinkerer spells through it. Once on each of your turns, when a Tinkerer cantrip or spell you cast through it hits a creature or the creature fails its save, that creature takes an extra 1d6 Fire or Thunder damage (your choice). The extra damage becomes 2d6 at level 9. If you lose the focus, you can rewire another during a Long Rest.',
  },

  // Ironclad: a powered suit you build and wear.
  {
    classId: 'tinkerer',
    subclass: 'ironclad',
    level: 3,
    name: 'Powered Suit',
    text: 'During a Long Rest you rebuild armor you are proficient with (or a set of Heavy armor, which you become proficient with) into a powered suit. While you wear it, it is your spellcasting focus, it cannot be removed against your will, and it has one built-in weapon you choose when you build it: a Piston Fist (melee, 1d8 Bludgeoning, and once per turn on a hit you can push a Large or smaller target 5 ft) or a Wrist Bolter (ranged, 60/240 ft, 1d6 Piercing). You are proficient with the built-in weapon and use Intelligence for its attack and damage rolls.',
  },
  {
    classId: 'tinkerer',
    subclass: 'ironclad',
    level: 3,
    name: 'Bonus Gadget Spells',
    text: 'You always have Thunderwave and Jump prepared (at level 5 also Enlarge/Reduce and Magic Weapon); they do not count against your prepared spells.',
  },
  {
    classId: 'tinkerer',
    subclass: 'ironclad',
    level: 5,
    name: 'Servo Boost',
    text: 'You can attack twice instead of once when you take the Attack action on your turn, and your Speed increases by 10 ft while you wear your suit.',
  },
  {
    classId: 'tinkerer',
    subclass: 'ironclad',
    level: 9,
    name: 'Swap Module',
    text: 'When you finish a Long Rest, fit one module to your suit until your next Long Rest. Thrusters: Bonus Action, gain a flying speed equal to your Speed for 1 minute (uses = your Proficiency Bonus per Long Rest). Extra Plating: +1 AC. Sealed Hull: you can breathe in any environment and have Resistance to Cold and Fire damage.',
  },
  {
    classId: 'tinkerer',
    subclass: 'ironclad',
    level: 15,
    name: 'Overcharged Core',
    text: 'Reaction when you take damage while wearing your suit: reduce the damage by 1d10 + your Intelligence modifier + your Tinkerer level. Uses = your Intelligence modifier (min 1) per Long Rest. Your built-in weapon’s damage die also increases by one size (d8 becomes d10, d6 becomes d8).',
  },

  // Brewwright: elixirs.
  {
    classId: 'tinkerer',
    subclass: 'brewwright',
    level: 3,
    name: 'Field Elixirs',
    text: 'When you finish a Long Rest, brew two elixirs (three at level 9, four at level 15); they go flat at your next Long Rest. You can also spend a level 1+ spell slot as a Magic action to brew one more. Drinking or feeding an elixir to a willing creature within 5 ft is a Bonus Action. Choose each elixir’s kind when you brew it: Mend (regain 2d4 + your Intelligence modifier Hit Points), Quickstep (Speed +10 ft for 1 hour), Updraft (flying speed 10 ft for 10 minutes), Ironhide (+1 AC for 10 minutes) or Clear Head (Advantage on the next Intelligence or Wisdom check or saving throw within 1 hour).',
  },
  {
    classId: 'tinkerer',
    subclass: 'brewwright',
    level: 3,
    name: 'Bonus Gadget Spells',
    text: 'You always have Cure Wounds and False Life prepared (at level 5 also Lesser Restoration and Aid); they do not count against your prepared spells.',
  },
  {
    classId: 'tinkerer',
    subclass: 'brewwright',
    level: 5,
    name: 'Potent Brew',
    text: 'When one of your elixirs or Tinkerer spells restores Hit Points or grants Temporary Hit Points, add your Intelligence modifier (min +1) to one creature’s total.',
  },
  {
    classId: 'tinkerer',
    subclass: 'brewwright',
    level: 9,
    name: 'Cleansing Brews',
    text: 'A creature that drinks one of your elixirs also ends the Poisoned condition on itself and gains Temporary Hit Points equal to your Tinkerer level. An Updraft elixir now gives a flying speed of 30 ft.',
  },
  {
    classId: 'tinkerer',
    subclass: 'brewwright',
    level: 15,
    name: 'Last-Gasp Tonic',
    text: 'Once per Long Rest, as a Magic action you pour a tonic into a creature that died within the last minute: it returns to life with Hit Points equal to your Tinkerer level. You also regain one expended elixir when you finish a Short Rest, and you have Resistance to Acid and Poison damage.',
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
