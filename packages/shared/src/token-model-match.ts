import { TOKEN_MODEL_CATALOG } from './token-model-catalog';

/**
 * Monster tokens wear a matching 3D figure without anyone choosing one (owner request
 * 2026-12-16): a token that is not a player's character and has no figure of its own gets
 * the figure its NAME suggests, e.g. "Goblin 2" or "Skeleton Archer". Choosing a figure, or
 * NO_FIGURE (a flat token), on the token always wins.
 *
 * Some names use the closest figure there is (a troll is the ogre, a bugbear the orc).
 * Names that match nothing stay flat.
 */

/** Stored as the token's modelId to mean "flat token, do not match by name". */
export const NO_FIGURE = 'none';

/** First match wins, so the more specific words come first. Each word is matched whole. */
const RULES: readonly (readonly [readonly string[], string])[] = [
  // Bosses and dragons
  [['mushroom king', 'myconid sovereign', 'fungal king'], 'boss-mushroom-king'],
  [
    ['wyrmling', 'pseudodragon', 'faerie dragon', 'dragonet', 'drake', 'kobold'],
    'enemy-dragon-wyrmling',
  ],
  [['dragon', 'wyvern', 'wyrm', 'dracolich'], 'boss-dragon'],
  // Undead
  [
    ['skeleton mage', 'skeletal mage', 'skeleton caster', 'lich', 'necromancer'],
    'enemy-skeleton-mage',
  ],
  [
    ['skeleton archer', 'skeletal archer', 'skeleton rogue', 'skeleton scout'],
    'enemy-skeleton-rogue',
  ],
  [
    ['skeleton minion', 'zombie', 'ghoul', 'ghast', 'mummy', 'wight', 'crawling claw'],
    'enemy-skeleton-minion',
  ],
  [['skeleton', 'skeletal', 'bone', 'death knight', 'undead'], 'enemy-skeleton-warrior'],
  [
    ['ghost', 'specter', 'spectre', 'wraith', 'shadow', 'banshee', 'poltergeist', 'will-o'],
    'enemy-shadow-imp',
  ],
  // Fiends
  [['imp', 'quasit', 'mephit', 'gremlin', 'sprite'], 'enemy-shadow-imp'],
  [
    ['balor', 'pit fiend', 'glabrezu', 'hezrou', 'vrock', 'horned devil', 'barbed devil'],
    'enemy-blue-demon',
  ],
  [
    ['demon', 'devil', 'fiend', 'hell hound', 'dretch', 'cambion', 'succubus', 'incubus'],
    'enemy-demon',
  ],
  // Giants and big brutes
  [['yeti', 'abominable', 'sasquatch', 'owlbear', 'bear'], 'enemy-yeti'],
  [['ogre', 'ogrillon', 'troll', 'ettin'], 'enemy-ogre'],
  [
    [
      'cyclops',
      'minotaur',
      'oni',
      'fomorian',
      'hill giant',
      'stone giant',
      'frost giant',
      'fire giant',
      'cloud giant',
      'storm giant',
    ],
    'enemy-blue-demon',
  ],
  // Constructs and elementals
  [
    ['gargoyle', 'golem', 'elemental', 'animated armor', 'construct', 'statue', 'galeb duhr'],
    'enemy-crowned-gargoyle',
  ],
  // Beasts
  [['spider', 'ettercap', 'phase spider', 'drider'], 'enemy-spider'],
  [
    ['wolf', 'dire wolf', 'worg', 'winter wolf', 'warg', 'jackal', 'hyena', 'mastiff'],
    'enemy-wolf',
  ],
  [['rat', 'rat swarm', 'swarm of rats', 'wererat', 'giant rat'], 'enemy-rat'],
  // Humanoids
  [['goblin', 'goblin boss', 'nilbog'], 'enemy-goblin'],
  [
    ['orc', 'hobgoblin', 'bugbear', 'gnoll', 'half-orc', 'grimlock', 'lizardfolk', 'troglodyte'],
    'enemy-orc',
  ],
  [
    ['bandit captain', 'assassin', 'spy', 'thief', 'cutpurse', 'rogue', 'scout'],
    'hero-rogue-hooded',
  ],
  [['bandit', 'thug', 'brigand', 'pirate', 'cultist', 'raider', 'outlaw'], 'hero-rogue'],
  [['berserker', 'barbarian', 'gladiator', 'warlord', 'champion'], 'hero-barbarian'],
  [
    ['knight', 'guard', 'soldier', 'veteran', 'captain', 'paladin', 'warrior', 'sentry'],
    'hero-knight',
  ],
  [['archer', 'hunter', 'ranger', 'tracker'], 'hero-ranger'],
  [
    [
      'mage',
      'wizard',
      'sorcerer',
      'warlock',
      'witch',
      'priest',
      'acolyte',
      'cult fanatic',
      'druid',
      'shaman',
      'hag',
      'archmage',
      'apprentice',
    ],
    'hero-mage',
  ],
  // Beasts and oddities
  [['frog', 'toad', 'bullywug', 'froghemoth'], 'enemy-giant-frog'],
  [['bat', 'flying skull', 'flameskull', 'stirge'], 'enemy-skull-bat'],
  [['spiked', 'spiky'], 'enemy-spiked-slime'],
  [['slime', 'ooze', 'jelly', 'pudding', 'gelatinous', 'blob'], 'enemy-slime'],
  [['myconid', 'mushroom', 'fungus', 'shrieker', 'violet fungus', 'spore'], 'enemy-myconid'],
];

const words = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9-]+/g, ' ')
    .trim()} `;

/** The library figure a creature's name suggests, or null. Plural and numbered names match. */
export function figureForName(name: string): string | null {
  const w = words(name);
  for (const [keys, modelId] of RULES) {
    for (const k of keys) {
      // Whole words, allowing a plural "s"/"es" ("Goblins", "Skeletons").
      if (w.includes(` ${k} `) || w.includes(` ${k}s `) || w.includes(` ${k}es `)) {
        return TOKEN_MODEL_CATALOG[modelId] ? modelId : null;
      }
    }
  }
  return null;
}

/**
 * Heroes wear the figure of their class (owner request 2026-12-16). The library has no
 * cleric, druid, monk or bard figure yet, so those borrow the closest one.
 */
const CLASS_FIGURES: readonly (readonly [string, string])[] = [
  ['barbarian', 'hero-barbarian'],
  ['rogue', 'hero-rogue'],
  ['wizard', 'hero-mage'],
  ['sorcerer', 'hero-mage'],
  ['warlock', 'hero-mage'],
  ['ranger', 'hero-ranger'],
  ['fighter', 'hero-knight'],
  ['paladin', 'hero-knight'],
  ['cleric', 'hero-knight'],
  ['druid', 'hero-ranger'],
  ['monk', 'hero-rogue-hooded'],
  ['bard', 'hero-rogue-hooded'],
];

/** The hero figure for a class ("Barbarian", "Rogue 3", "Fighter / Wizard" takes the first). */
export function figureForClass(classLabel: string | null | undefined): string | null {
  if (!classLabel) return null;
  const w = words(classLabel);
  let best: { at: number; id: string } | null = null;
  for (const [cls, id] of CLASS_FIGURES) {
    const at = w.indexOf(` ${cls} `);
    if (at >= 0 && (!best || at < best.at)) best = { at, id };
  }
  return best && TOKEN_MODEL_CATALOG[best.id] ? best.id : null;
}

/**
 * The figure a token shows: its own choice; none when it chose a flat token; a player's
 * character wears its class figure; any other token the one its name suggests.
 */
export function effectiveFigure(
  chosen: string | null | undefined,
  label: string,
  isPlayerCharacter: boolean,
  classLabel?: string | null,
): string | null {
  if (chosen === NO_FIGURE) return null;
  if (chosen) return chosen;
  return isPlayerCharacter ? figureForClass(classLabel) : figureForName(label);
}
