/**
 * Class → portrait image mapping (owner request 2026-11-18).
 *
 * Each class tries, in order:
 *   1. the owner's portrait art: /public/assets/class-portraits/<class>.webp
 *      (imported from the owner's PNGs by scripts/art/import-class-portraits.mjs)
 *   2. our generated portrait:   /public/assets/classes/<class>.webp (scripts/art/class-icons.mjs)
 *   3. the default portrait:     /public/assets/classes/placeholder.webp
 * New or updated art: put the PNGs in a folder and run the import script.
 */

export const CLASS_PORTRAIT_DIR = '/assets/class-portraits';
const GENERATED_DIR = '/assets/classes';
export const DEFAULT_PORTRAIT = `${GENERATED_DIR}/placeholder.webp`;

/** Classes with owner art (others use the generated portrait directly). */
const OWNER_ART = new Set([
  'artificer',
  'barbarian',
  'bard',
  'cleric',
  'druid',
  'fighter',
  'monk',
  'paladin',
  'ranger',
  'rogue',
  'sorcerer',
  'warlock',
  'wizard',
]);

/** Every class with a portrait, keyed by class id. */
export const CLASS_PORTRAITS = {
  barbarian: 'Barbarian',
  bard: 'Bard',
  cleric: 'Cleric',
  druid: 'Druid',
  fighter: 'Fighter',
  monk: 'Monk',
  paladin: 'Paladin',
  ranger: 'Ranger',
  rogue: 'Rogue',
  sorcerer: 'Sorcerer',
  warlock: 'Warlock',
  wizard: 'Wizard',
  artificer: 'Artificer',
} as const;
export type PortraitClass = keyof typeof CLASS_PORTRAITS;

/** Other names that share a portrait (our original Tinkerer uses the artificer art). */
const ALIASES: Record<string, PortraitClass> = { tinkerer: 'artificer' };

/** Turn a class id or a display name ("Fighter", "Wizard (Evoker)") into a portrait key. */
export function portraitClass(classIdOrName: string | null | undefined): PortraitClass | null {
  const key =
    (classIdOrName ?? '')
      .trim()
      .toLowerCase()
      .split(/[\s(]+/)[0] ?? '';
  const id = ALIASES[key] ?? key;
  return id in CLASS_PORTRAITS ? (id as PortraitClass) : null;
}

/** The image URLs to try for a class, best first; always ends with the default. */
export function portraitSources(classIdOrName: string | null | undefined): string[] {
  const id = portraitClass(classIdOrName);
  if (!id) return [DEFAULT_PORTRAIT];
  return [
    ...(OWNER_ART.has(id) ? [`${CLASS_PORTRAIT_DIR}/${id}.webp`] : []),
    `${GENERATED_DIR}/${id}.webp`,
    DEFAULT_PORTRAIT,
  ];
}
