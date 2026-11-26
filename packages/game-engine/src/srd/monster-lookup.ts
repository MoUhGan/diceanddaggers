import { MONSTERS, type MonsterDef } from './monsters';

/**
 * Find SRD creatures by the names people (and the AI) write in encounters, e.g.
 * "4 Bandits, 1 Bandit Captain" or "2 wolves and a Goblin Boss". Unknown names stay as
 * plain text; nothing is guessed beyond simple plurals.
 */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const BY_NAME = new Map(MONSTERS.map((m) => [norm(m.name), m]));
// Older (2014) names people and AIs still use → their SRD 5.2.1 creature.
for (const [old, now] of [
  ['thug', 'tough'],
  ['veteran', 'warrior veteran'],
  ['acolyte', 'priest acolyte'],
  ['cult fanatic', 'cultist fanatic'],
  ['tribal warrior', 'warrior infantry'],
  ['soldier', 'warrior infantry'],
  ['bandit leader', 'bandit captain'],
  ['thug boss', 'tough boss'],
] as const) {
  const m = BY_NAME.get(now);
  if (m && !BY_NAME.has(old)) BY_NAME.set(old, m);
}

/** Singular forms to try for a plural word ("wolves" → "wolf", "bandits" → "bandit"). */
function singulars(word: string): string[] {
  const out = [word];
  if (word.endsWith('ves')) out.push(`${word.slice(0, -3)}f`, `${word.slice(0, -3)}fe`);
  if (word.endsWith('ies')) out.push(`${word.slice(0, -3)}y`);
  if (word.endsWith('es')) out.push(word.slice(0, -2));
  if (word.endsWith('s')) out.push(word.slice(0, -1));
  if (word === 'men') out.push('man');
  return out;
}

export function findMonster(name: string): MonsterDef | null {
  const n = norm(name);
  if (!n) return null;
  const exact = BY_NAME.get(n);
  if (exact) return exact;
  // Try singularizing the last word, then every word.
  const words = n.split(' ');
  const last = words[words.length - 1] ?? '';
  for (const s of singulars(last)) {
    const hit = BY_NAME.get([...words.slice(0, -1), s].join(' '));
    if (hit) return hit;
  }
  const all = words.map((w) => singulars(w).at(-1) ?? w).join(' ');
  // SRD 5.2.1 renamed the plain folk creatures: "Goblin" is now "Goblin Warrior" (also
  // Kobold, Gnoll, Bugbear, Hobgoblin, Sahuagin).
  return BY_NAME.get(all) ?? BY_NAME.get(`${n} warrior`) ?? BY_NAME.get(`${all} warrior`) ?? null;
}

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export type EncounterMonster = {
  label: string;
  count: number;
  monster: MonsterDef | null;
  /**
   * The creature is not in the SRD and `monster` is a stand-in: a similar SRD creature (named
   * in brackets, sharing its name, or of the same kind at a fitting challenge rating).
   */
  standIn: boolean;
};

/**
 * Split an encounter's monster text into counted entries, each matched to an SRD creature.
 * Invented creatures ("2 Clockwork Hounds", "flying swords") get a similar SRD creature's stats
 * (owner request 2026-11-22), chosen for the party level when it is known.
 */
export function parseMonsterList(text: string, partyLevel?: number): EncounterMonster[] {
  return text
    .split(/,|;|\band\b|\+/i)
    .map((raw) => {
      // "(as Mastiff)", "(use Mastiff)", "(stats: Mastiff)", "(like a Mastiff)": the stand-in.
      const hint = /\((?:as|use|uses|stats(?: of| as)?|like)\s*:?\s*(?:an?\s+)?([^)]+)\)/i.exec(
        raw,
      );
      const part = raw.replace(/\(.*?\)/g, '').trim();
      return { part, hint: hint?.[1]?.trim() ?? '' };
    })
    .filter((x) => x.part)
    .map(({ part, hint }) => {
      // "4 Bandits", "4x Bandit", or a number word followed by a SPACE ("two wolves") — so
      // names that merely start with "a"/"an" (Aboleth, Animated Armor) are left alone.
      // A range ("4-6 bandits") prepares for the most.
      const digits = /^(\d+)(?:\s*[-–]\s*(\d+))?\s*(?:x\s+)?(.+)$/i.exec(part);
      const words = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(.+)$/i.exec(part);
      const count = digits
        ? Number(digits[2] ?? digits[1]) || 1
        : words
          ? (WORD_NUMBERS[(words[1] ?? '').toLowerCase()] ?? 1)
          : 1;
      // "bandits with steam-vent hazards" → "bandits": the creature, not the scene around it.
      const label = (digits?.[3] ?? words?.[2] ?? part)
        .replace(/\s+(?:with|plus|led by|replaced by|who|that|riding|carrying)\b.*$/i, '')
        .trim();
      const n = Math.min(count, 50);
      // A note rather than a name: "use bandits", "for SRD use animated armor or flying sword
      // if needed" → that creature itself.
      const use =
        /^(?:for (?:the )?srd,?\s*)?(?:use|uses|using)\s+(?:an?\s+)?(.+?)(?:\s+(?:if|as|for|when)\b.*)?$/i.exec(
          label,
        );
      for (const alt of use?.[1]?.split(/\s+or\s+|\s*\/\s*/i) ?? []) {
        const m = findMonster(alt);
        if (m) return { label: m.name, count: n, monster: m, standIn: false };
      }
      // "Bandit Captain or Veteran": the first that is an SRD creature.
      const exact = label
        .split(/\s+or\s+/i)
        .map((alt) => findMonster(alt))
        .find((m) => m !== null);
      if (exact && /\s+or\s+/i.test(label)) {
        return { label: exact.name, count: n, monster: exact, standIn: false };
      }
      if (exact) return { label, count: n, monster: exact, standIn: false };
      const named = hint ? findMonster(hint) : null;
      const similar = named ?? similarMonster(label, targetCr(partyLevel ?? 3, n));
      return { label, count: n, monster: similar, standIn: !!similar };
    });
}

/** A challenge rating as a number ("1/4" → 0.25). */
export function crValue(cr: string): number {
  const [a, b] = cr.split('/');
  return b ? Number(a) / Number(b) : Number(a) || 0;
}

/**
 * A fair challenge rating for one creature of a group facing a party of about four at this
 * level: a lone foe near the party level, pairs about half, bigger groups less.
 */
export function targetCr(level: number, count: number): number {
  const l = Math.max(1, Math.min(20, level));
  const cr = count <= 1 ? l : count === 2 ? l / 2 : count <= 4 ? l / 4 : l / 8;
  return Math.max(0.125, cr);
}

/** Words that say nothing about what a creature is. */
const STOP = new Set(
  'of the a an and with in on at from small big large huge tiny young old elder lesser greater ancient dire mad wild evil dark black red blue green white grey gray'.split(
    ' ',
  ),
);

/** Not a creature at all: no stats to borrow. */
const NOT_A_CREATURE =
  /\b(hazards?|traps?|challenge|no combat|crowd|complications?|puzzle|chase|social|negotiation|weather|environment)\b/i;

/** Words that tell what kind of creature an invented one is. */
const KIND_WORDS: [RegExp, string][] = [
  [
    /\b(clockwork|automaton|mechanical|gear|cog|steam|golem|construct|animated|sword|armou?r|statue|scarecrow|drone|robot|machine)/i,
    'construct',
  ],
  [
    /\b(zombie|skeleton|ghost|ghoul|wraith|spectre|specter|wight|mummy|lich|undead|spirit|shade|revenant|bone|corpse|vampire|banshee)/i,
    'undead',
  ],
  [/\b(imp|devil|demon|fiend|hellhound|hell|infernal|abyssal)/i, 'fiend'],
  [
    /\b(elemental|flame|fire|ember|storm|lightning|water|earth|stone|magma|mephit|wind|air)/i,
    'elemental',
  ],
  [/\b(dragon|drake|wyrm|wyvern|kobold-?dragon)/i, 'dragon'],
  [/\b(ooze|slime|jelly|pudding|blob)/i, 'ooze'],
  [/\b(vine|plant|fungus|fungal|mushroom|shrub|tree|thorn|blight|moss)/i, 'plant'],
  [/\b(fey|sprite|pixie|dryad|satyr|hag|fairy|faerie)/i, 'fey'],
  [/\b(angel|celestial|holy|divine|seraph)/i, 'celestial'],
  [/\b(giant|ogre|troll|ettin|cyclops)/i, 'giant'],
  [
    /\b(kraken|chimera|basilisk|manticore|owlbear|hydra|griff?on|harpy|mimic|worg|minotaur|medusa|gorgon|monster|abomination|mutant|mutated)/i,
    'monstrosity',
  ],
  [/\b(tentacle|aberration|eye|mind|brain|void|star-?spawn|horror)/i, 'aberration'],
  [
    /\b(rat|wolf|wolves|hound|dog|bear|boar|cat|panther|lion|tiger|spider|snake|serpent|bat|hawk|eagle|crow|raven|shark|crab|beetle|wasp|bee|centipede|scorpion|lizard|croc|ape|horse|elk|beast|swarm|gull|octopus|eel)/i,
    'beast',
  ],
  [
    /\b(cultist|thug|guard|pirate|bandit|soldier|thief|mercenary|agent|saboteur|smuggler|sailor|officer|captain|knight|mage|priest|assassin|scout|spy|noble|enforcer|goon|brute|raider|deckhand|crew|thug|veteran|gladiator|warrior|archer|sniper|duelist|bruiser|henchm[ae]n|lackey|minion|guildsm[ae]n|engineer|tinker|inventor|alchemist|doctor|nurse|merchant|villager|commoner|noble|bounty|hunter|witch|warlock|sorcerer|wizard|druid|monk|paladin|ranger|bard|cleric|rogue|fighter|barbarian|goblin|orc|hobgoblin|bugbear|gnoll|kobold|lizardfolk|human|elf|dwarf|gnome|halfling)/i,
    'humanoid',
  ],
];

const BY_CR = (target: number) => (a: MonsterDef, b: MonsterDef) =>
  Math.abs(crValue(a.cr) - target) - Math.abs(crValue(b.cr) - target) ||
  crValue(a.cr) - crValue(b.cr);

const kindOf = (m: MonsterDef) =>
  m.type
    .toLowerCase()
    .replace(/^swarm of tiny /, '')
    .split(' (')[0] ?? '';

/**
 * The SRD creature that best stands in for an invented one: first one that shares its main
 * word ("flying swords" → Animated Flying Sword), then one of the same kind (clockwork →
 * Construct, ghost → Undead…) with the challenge rating closest to `cr`. Null for things that
 * are not creatures (hazards, traps, skill challenges) or plain prose.
 */
export function similarMonster(label: string, cr: number): MonsterDef | null {
  const n = norm(label);
  if (!n || n.length > 40 || n.split(' ').length > 5 || NOT_A_CREATURE.test(label)) return null;
  const words = n.split(' ').filter((w) => w.length > 2 && !STOP.has(w));
  const head = words[words.length - 1] ?? '';
  // What kind it is: the head noun says most ("saboteur" → humanoid), but what it is made of
  // wins over an animal or person shape ("clockwork hound" → construct, "thorn beast" → plant).
  const kinds = KIND_WORDS.filter(([re]) => words.some((w) => re.test(w))).map(([, k]) => k);
  const headKind = KIND_WORDS.find(([re]) => re.test(head))?.[1] ?? null;
  const material = kinds.find((k) => MATERIAL.has(k)) ?? null;
  const kind =
    headKind && !(material && (headKind === 'beast' || headKind === 'humanoid'))
      ? headKind
      : (material ?? headKind ?? kinds[0] ?? null);
  // 1. An SRD creature sharing its words ("flying swords" → Animated Flying Sword), when it is
  //    the same kind of creature (a clockwork hound is not a Hell Hound).
  let best: { m: MonsterDef; score: number } | null = null;
  for (const m of MONSTERS) {
    if (kind && kindOf(m) !== kind) continue;
    const mw = nameWords(m);
    let score = 0;
    for (const w of words) if (singulars(w).some((x) => mw.has(x))) score += w === head ? 2 : 1;
    if (score === 0) continue;
    if (!best || score > best.score || (score === best.score && BY_CR(cr)(m, best.m) < 0)) {
      best = { m, score };
    }
  }
  if (best && (best.score >= 2 || !kind)) return best.m;
  // 2. The same kind of creature at a fitting challenge rating (people when nothing says).
  const pool = MONSTERS.filter((m) => kindOf(m) === (kind ?? 'humanoid'));
  return [...pool].sort(BY_CR(cr))[0] ?? best?.m ?? null;
}

/** Kinds that say what a creature is made of, not its shape. */
const MATERIAL = new Set([
  'construct',
  'undead',
  'elemental',
  'plant',
  'ooze',
  'fiend',
  'celestial',
]);

const NAME_WORDS = new Map<string, Set<string>>();
/** An SRD name's words, each with its singular forms ("Swarm of Rats" → swarm, rats, rat…). */
function nameWords(m: MonsterDef): Set<string> {
  let set = NAME_WORDS.get(m.id);
  if (!set) {
    set = new Set(
      norm(m.name)
        .split(' ')
        .flatMap((w) => singulars(w)),
    );
    NAME_WORDS.set(m.id, set);
  }
  return set;
}

/** "flying swords" → "Flying Sword", "scrap wolves" → "Scrap Wolf": one combatant's name. */
export function creatureName(label: string): string {
  const one = label
    .trim()
    .replace(/ies$/i, 'y')
    .replace(/(wol|el|dwar|thie)ves$/i, '$1f')
    .replace(/([^s])s$/i, '$1');
  return one.replace(/(^|[\s-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}
