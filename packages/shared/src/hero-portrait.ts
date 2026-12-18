import { z } from 'zod';

/**
 * Paint my hero (owner request 2026-12-18): an AI-painted portrait made from the character's
 * choices. The web builds a plain description with `heroPortraitPrompt`, the player may edit it,
 * and `POST …/actors/:actorId/portrait/paint` returns a picture. Nothing is saved by painting:
 * the player keeps a picture through the normal private portrait upload.
 */
export const HERO_PROMPT_MAX = 1000;

export const HeroPortraitRequest = z
  .object({ description: z.string().trim().min(1).max(HERO_PROMPT_MAX) })
  .strict();
export type HeroPortraitRequest = z.infer<typeof HeroPortraitRequest>;

export const HeroPortraitReply = z
  .object({
    data: z
      .object({
        imageBase64: z.string().min(1),
        mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      })
      .strict(),
    meta: z.object({ requestId: z.string() }).strict(),
  })
  .strict();
export type HeroPortraitReply = z.infer<typeof HeroPortraitReply>;

export type HeroDescriptionInput = {
  species?: string | null | undefined;
  /** e.g. "Barbarian"; a subclass or option may follow in `classDetail`. */
  className?: string | null | undefined;
  classDetail?: string | null | undefined;
  background?: string | null | undefined;
  size?: 'small' | 'medium' | null | undefined;
  /** "Chain Mail + Shield", "Unarmored Defense", "No armor". */
  armor?: string | null | undefined;
  weapons?: readonly string[] | undefined;
  /** Other notable gear: a holy symbol, an arcane focus, a lute. */
  gear?: readonly string[] | undefined;
  alignment?: string | null | undefined;
  /** The player's own words about the character's looks. Used first, as written. */
  appearance?: string | null | undefined;
  /** Final ability scores: standout ones (14+ or 8-) shape the body and face. */
  scores?: Partial<Record<AbilityKey, number | null>> | undefined;
  /** The player's backstory; its opening is added as context. */
  backstory?: string | null | undefined;
};

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const article = (w: string) => (/^[aeiou]/i.test(w) ? 'An' : 'A');
const list = (xs: readonly string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/**
 * One short visual hint per choice (owner request 2026-12-18): the painter only needs a nudge
 * for each, so every species, class, background and standout ability score adds a few words.
 * Original wording, not rules text. Keys are names in lower case.
 */
const SPECIES_HINT: Record<string, string> = {
  forged: 'a mechanical being of riveted metal, not flesh',
  dragonborn: 'a scaled, dragon-headed humanoid',
  dwarf: 'short, stocky and broad',
  elf: 'slender, with long pointed ears',
  gnome: 'tiny, with a big nose and bright eyes',
  goliath: 'towering, with grey stone-like skin',
  halfling: 'small and round-faced',
  orc: 'grey-green skin and small tusks',
  tiefling: 'curling horns and a long tail',
};
const VARIANT_HINT: Record<string, string> = {
  drow: 'dark grey skin and white hair',
  'high elf': 'an elegant bearing',
  'wood elf': 'a woodland-weathered look',
  "cloud's jaunt": 'stormy blue-grey skin',
  "fire's burn": 'faintly glowing ember markings',
  "frost's chill": 'frost-rimed, icy skin',
  "hill's tumble": 'earthy brown skin',
  "stone's endurance": 'granite-rough skin',
  "storm's thunder": 'skin crackling with faint lightning',
  abyssal: 'jagged, wild horns',
  chthonic: 'a pale, ghostly look',
  infernal: 'deep red skin',
};
const CLASS_HINT: Record<string, string> = {
  barbarian: 'rugged, battle-scarred and wild',
  bard: 'charming, with a musical instrument',
  cleric: 'devout, bearing a holy symbol',
  druid: 'earthy, adorned with leaves and bone',
  fighter: 'battle-ready and disciplined',
  monk: 'calm and lean, in simple robes',
  paladin: 'a noble, resolute holy warrior',
  ranger: 'a weathered wilderness hunter',
  rogue: 'sly, in dark hooded clothes',
  sorcerer: 'raw magic flickering around their hands',
  warlock: 'an eerie, otherworldly air',
  wizard: 'robed and scholarly, carrying a spellbook',
  tinkerer: 'an inventor with goggles and a tool belt',
};
const BACKGROUND_HINT: Record<string, string> = {
  acolyte: 'a serene, temple-trained calm',
  artisan: 'work-roughened hands',
  charlatan: 'a sly, too-charming smile',
  criminal: 'a hard, watchful look',
  entertainer: 'a performer’s flair',
  farmer: 'sun-weathered and sturdy',
  guard: 'an alert, upright stance',
  guide: 'road-weathered, with a traveller’s pack',
  hermit: 'a quiet, far-off gaze',
  merchant: 'well-dressed and sharp-eyed',
  noble: 'fine clothes and a proud bearing',
  sage: 'ink-stained and studious',
  sailor: 'salt-weathered skin',
  scribe: 'neat, ink-stained fingers',
  soldier: 'a veteran’s discipline',
  wayfarer: 'patched, road-worn clothes',
};

export type AbilityKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
/** [very high 17+, high 14+, low 8-]. Average scores (9–13) add nothing. */
const ABILITY_HINT: Record<AbilityKey, readonly [string, string, string]> = {
  str: ['hugely muscular and powerfully built', 'strong and muscular', 'slight of frame'],
  dex: ['lithe and quick', 'lean and agile', 'a little clumsy-looking'],
  con: ['broad, tough and rugged', 'sturdy and hardy', 'frail-looking'],
  int: ['piercingly clever eyes', 'sharp, intelligent eyes', 'a simple, honest face'],
  wis: ['a deep, knowing gaze', 'a calm, perceptive expression', 'a distracted look'],
  cha: [
    'a magnetic, commanding presence',
    'a striking, confident presence',
    'plain and unassuming',
  ],
};
const ABILITY_ORDER: readonly AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export function abilityHints(scores: Partial<Record<AbilityKey, number | null>> | undefined): string[] {
  const out: string[] = [];
  for (const a of ABILITY_ORDER) {
    const v = scores?.[a];
    if (typeof v !== 'number') continue;
    const [veryHigh, high, low] = ABILITY_HINT[a];
    if (v >= 17) out.push(veryHigh);
    else if (v >= 14) out.push(high);
    else if (v <= 8) out.push(low);
  }
  return out;
}

/** "Elf (Drow)" → the elf hint plus the drow touch; "Dragonborn (Red (Fire))" → red scales. */
function speciesHint(label: string): string {
  const m = /^([^(]+?)\s*(?:\((.*)\))?$/.exec(label);
  const base = (m?.[1] ?? label).trim().toLowerCase();
  const variant = (m?.[2] ?? '').trim().toLowerCase().replace(/’/g, "'");
  const hint = SPECIES_HINT[base] ?? '';
  if (!hint || !variant) return hint;
  if (base === 'dragonborn') {
    const colour = variant.split(/[\s(]/)[0] ?? '';
    return colour ? hint.replace('a scaled', `a ${colour}-scaled`) : hint;
  }
  const touch = VARIANT_HINT[variant];
  return touch ? `${hint}, ${touch}` : hint;
}

/** The start of the backstory, cut at a sentence end where possible. */
function backstoryGist(text: string): string {
  const t = clean(text);
  if (t.length <= BACKSTORY_GIST) return t;
  const cut = t.slice(0, BACKSTORY_GIST);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 60 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
}
const BACKSTORY_GIST = 240;

/**
 * A plain, editable description of the hero for the painter, built from the builder's choices:
 * "A Forged Barbarian: a mechanical being of riveted metal, not flesh; rugged, battle-scarred
 * and wild; a hard, watchful look; strong and muscular. Armed with a Greataxe." The painter
 * adds the art style itself.
 */
export function heroPortraitPrompt(h: HeroDescriptionInput): string {
  const species = clean(h.species);
  const cls = clean(h.className);
  // "Elf (Drow)" reads as "An Elf"; the variant goes into the hint.
  const speciesName = species.replace(/\s*\(.*\)$/, '');
  const who = [speciesName, cls].filter(Boolean).join(' ') || 'adventurer';
  const detail = clean(h.classDetail);
  const bgKey = clean(h.background).toLowerCase();
  const hints = [
    speciesHint(species),
    CLASS_HINT[cls.toLowerCase()] ?? '',
    BACKGROUND_HINT[bgKey] ?? (bgKey ? `the look of a former ${bgKey}` : ''),
    ...abilityHints(h.scores),
  ].filter(Boolean);
  const parts: string[] = [];
  parts.push(
    `${article(who)} ${who}${detail ? ` (${detail})` : ''}${hints.length ? `: ${hints.join('; ')}` : ''}.`,
  );
  if (h.size === 'small') parts.push('Small in stature.');
  const appearance = clean(h.appearance);
  if (appearance) parts.push(/[.!?]$/.test(appearance) ? appearance : `${appearance}.`);
  const armor = clean(h.armor)
    .replace(/\s*\+\s*Shield$/, '')
    .replace(/,\s*Defense$/, '');
  const shield = /\+\s*Shield/.test(clean(h.armor));
  if (armor && !/^(No armor|Unarmored Defense)$/i.test(armor)) {
    parts.push(`Wearing ${armor.toLowerCase()}${shield ? ' and carrying a shield' : ''}.`);
  } else if (/^Unarmored Defense$/i.test(armor)) {
    parts.push('Wearing no armour.');
  } else if (shield) {
    parts.push('Carrying a shield.');
  }
  const weapons = (h.weapons ?? []).map(clean).filter(Boolean);
  if (weapons.length) parts.push(`Armed with ${list(weapons)}.`);
  const gear = (h.gear ?? []).map(clean).filter(Boolean).slice(0, 3);
  if (gear.length) parts.push(`Also carrying ${list(gear)}.`);
  const alignment = clean(h.alignment);
  if (alignment) parts.push(`Their manner suggests someone ${alignment.toLowerCase()}.`);
  const story = backstoryGist(h.backstory ?? '');
  if (story) parts.push(`Backstory: ${story}`);
  return parts.join(' ').slice(0, HERO_PROMPT_MAX);
}
