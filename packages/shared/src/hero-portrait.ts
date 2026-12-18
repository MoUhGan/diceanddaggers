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
};

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const article = (w: string) => (/^[aeiou]/i.test(w) ? 'An' : 'A');
const list = (xs: readonly string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** How a background tends to show in someone's look (original wording, not rules text). */
const BACKGROUND_LOOK: Record<string, string> = {
  acolyte: 'with the calm bearing of a temple servant',
  artisan: 'with the strong, ink-and-soot-marked hands of a craftsperson',
  charlatan: 'with a sly, too-charming smile',
  criminal: 'with a hard, watchful look and the scars of a criminal past',
  entertainer: 'with a performer’s flair and bright, eye-catching touches',
  farmer: 'sun-weathered and sturdy from years of farm work',
  guard: 'with the upright, alert stance of a guard',
  guide: 'weathered by wild roads, with a traveller’s pack',
  hermit: 'with the quiet, far-off gaze of a hermit',
  merchant: 'well-dressed, with a trader’s sharp eye',
  noble: 'with fine clothes and a proud, noble bearing',
  sage: 'with an ink-stained, studious air',
  sailor: 'salt-weathered, with a sailor’s rolling stance',
  scribe: 'neat and precise, with ink-stained fingers',
  soldier: 'with a veteran soldier’s scars and discipline',
  wayfarer: 'in patched, road-worn clothes, scrappy and resourceful',
};

/**
 * What each species looks like (owner request 2026-12-18: the painter does not know the
 * game's own species, e.g. Forged, and paints a human). Original wording, not rules text.
 * Keyed by the species name, lower case; variants ("Elf (Drow)") add their own touch.
 */
const SPECIES_LOOK: Record<string, string> = {
  forged:
    'a Forged: not a human but an artificial, mechanical person built from riveted metal plates and dark wood, with a sculpted metal face, glowing eyes, visible joints, gears and pistons, and small brass steam vents on the shoulders',
  dragonborn:
    'a dragonborn: a tall, dragon-like humanoid covered in scales, with a draconic head, snout and frills, clawed hands and no tail',
  dwarf: 'a dwarf: short, stocky and broad-shouldered, about four and a half feet tall',
  elf: 'an elf: tall and slender with long pointed ears and fine, ageless features',
  gnome: 'a gnome: very small, about three feet tall, with a large nose and bright, curious eyes',
  goliath:
    'a goliath: a towering humanoid seven to eight feet tall, powerfully built, with grey, stone-like skin marked with dark patterns',
  halfling: 'a halfling: small, about three feet tall, round-faced, nimble and barefoot',
  orc: 'an orc: tall and muscular, with grey-green skin, small tusks and a strong jaw',
  tiefling:
    'a tiefling: humanlike, with large curling horns, a long thin tail and unusually coloured skin and eyes',
};
const VARIANT_LOOK: Record<string, string> = {
  drow: 'dark grey skin and white hair',
  'high elf': 'an elegant, scholarly bearing',
  'wood elf': 'a weathered, woodland look with leaves and earthy tones',
  "cloud's jaunt": 'pale blue-grey skin like a stormy sky',
  "fire's burn": 'ember-red markings that glow faintly',
  "frost's chill": 'icy blue-white skin rimed with frost',
  "hill's tumble": 'earthy brown skin and a heavy build',
  "stone's endurance": 'rough grey skin like weathered granite',
  "storm's thunder": 'dark skin crackling with faint lightning',
  abyssal: 'a wild, fiendish look with jagged horns',
  chthonic: 'a pale, ghostly look with dark, shadowed eyes',
  infernal: 'deep red skin and swept-back horns',
};
/** The game's own classes, which the painter does not know. */
const CLASS_LOOK: Record<string, string> = {
  tinkerer:
    'an inventor, with goggles, a tool belt and small clockwork gadgets, holding a wrench-like tool',
};

/** "Elf (Drow)" → the elf look plus the drow touch; "Dragonborn (Red (Fire))" → red scales. */
function speciesLook(label: string): string {
  const m = /^([^(]+?)\s*(?:\((.*)\))?$/.exec(label);
  const base = (m?.[1] ?? label).trim().toLowerCase();
  const variant = (m?.[2] ?? '').trim();
  const look = SPECIES_LOOK[base];
  if (!look) return '';
  if (!variant) return look;
  if (base === 'dragonborn') {
    const colour = variant.split(/[\s(]/)[0]?.toLowerCase() ?? '';
    return colour ? look.replace('covered in scales', `covered in ${colour} scales`) : look;
  }
  const touch = VARIANT_LOOK[variant.toLowerCase()];
  return touch ? `${look}, with ${touch}` : look;
}

/**
 * A plain, editable description of the hero for the painter, built from the builder's choices:
 * "A Human Barbarian with a hard, watchful look and the scars of a criminal past. Wearing hide
 * armour. Carrying a Greataxe and two Handaxes." The painter adds the art style itself.
 */
export function heroPortraitPrompt(h: HeroDescriptionInput): string {
  const species = clean(h.species);
  const cls = clean(h.className);
  // "Elf (Drow)" reads as "An Elf"; the variant goes into the look below.
  const speciesName = species.replace(/\s*\(.*\)$/, '');
  const who = [speciesName, cls].filter(Boolean).join(' ') || 'adventurer';
  const detail = clean(h.classDetail);
  const bgKey = clean(h.background).toLowerCase();
  const bgLook = BACKGROUND_LOOK[bgKey] ?? (bgKey ? `with the look of a former ${bgKey}` : '');
  const parts: string[] = [];
  parts.push(`${article(who)} ${who}${detail ? ` (${detail})` : ''}${bgLook ? ` ${bgLook}` : ''}.`);
  const look = speciesLook(species);
  if (look) parts.push(`They are ${look}.`);
  const clsLook = CLASS_LOOK[cls.toLowerCase()];
  if (clsLook) parts.push(`As a ${cls}, they look like ${clsLook}.`);
  if (h.size === 'small') parts.push('Small in stature.');
  const appearance = clean(h.appearance);
  if (appearance) parts.push(appearance.endsWith('.') ? appearance : `${appearance}.`);
  const armor = clean(h.armor)
    .replace(/\s*\+\s*Shield$/, '')
    .replace(/,\s*Defense$/, '');
  const shield = /\+\s*Shield/.test(clean(h.armor));
  if (armor && !/^(No armor|Unarmored Defense)$/i.test(armor)) {
    parts.push(`Wearing ${armor.toLowerCase()}${shield ? ' and carrying a shield' : ''}.`);
  } else if (/^Unarmored Defense$/i.test(armor)) {
    parts.push('Wearing no armour, relying on toughness and speed.');
  } else if (shield) {
    parts.push('Carrying a shield.');
  }
  const weapons = (h.weapons ?? []).map(clean).filter(Boolean);
  if (weapons.length) parts.push(`Armed with ${list(weapons)}.`);
  const gear = (h.gear ?? []).map(clean).filter(Boolean).slice(0, 3);
  if (gear.length) parts.push(`Also carrying ${list(gear)}.`);
  const alignment = clean(h.alignment);
  if (alignment) parts.push(`Their manner suggests someone ${alignment.toLowerCase()}.`);
  return parts.join(' ').slice(0, HERO_PROMPT_MAX);
}
