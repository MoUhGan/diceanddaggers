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
 * A plain, editable description of the hero for the painter, built from the builder's choices:
 * "A Human Barbarian with a hard, watchful look and the scars of a criminal past. Wearing hide
 * armour. Carrying a Greataxe and two Handaxes." The painter adds the art style itself.
 */
export function heroPortraitPrompt(h: HeroDescriptionInput): string {
  const species = clean(h.species);
  const cls = clean(h.className);
  const who = [species, cls].filter(Boolean).join(' ') || 'adventurer';
  const detail = clean(h.classDetail);
  const bgKey = clean(h.background).toLowerCase();
  const bgLook = BACKGROUND_LOOK[bgKey] ?? (bgKey ? `with the look of a former ${bgKey}` : '');
  const parts: string[] = [];
  parts.push(`${article(who)} ${who}${detail ? ` (${detail})` : ''}${bgLook ? ` ${bgLook}` : ''}.`);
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
