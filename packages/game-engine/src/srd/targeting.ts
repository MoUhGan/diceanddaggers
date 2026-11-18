import type { SpellDef } from './spells';

/**
 * How far an attack or spell reaches, and what area it covers (owner request 2026-11-18:
 * aim on the map). Distances are in feet; the map turns them into squares.
 *   Weapons: SRD 5.2.1 weapon table (Reach, Thrown / Ammunition ranges).
 *   Monsters: "reach 5 ft." / "range 80/320 ft." in the action text.
 *   Spells: the Range line, and the area named in the description
 *           ("20-foot-radius Sphere", "15-foot Cone", "100-foot-long, 5-foot-wide Line").
 */

export type AreaShape = 'sphere' | 'cube' | 'cone' | 'line' | 'emanation';
export type Targeting = {
  /** Normal reach or range in feet (0 = self). Null when there is no fixed range. */
  rangeFt: number | null;
  /** Long range (attacks at disadvantage), when the weapon has one. */
  longFt?: number | undefined;
  /** Melee reach when the weapon can also be thrown. */
  reachFt?: number | undefined;
  area?: { shape: AreaShape; feet: number; widthFt?: number | undefined } | undefined;
};

/** SRD 5.2.1 weapons: [reach ft, normal range, long range] (range only for thrown/ammunition). */
const WEAPONS: Record<string, [number, number?, number?]> = {
  Club: [5],
  Dagger: [5, 20, 60],
  Greatclub: [5],
  Handaxe: [5, 20, 60],
  Javelin: [5, 30, 120],
  'Light Hammer': [5, 20, 60],
  Mace: [5],
  Quarterstaff: [5],
  Sickle: [5],
  Spear: [5, 20, 60],
  Dart: [0, 20, 60],
  'Light Crossbow': [0, 80, 320],
  Shortbow: [0, 80, 320],
  Sling: [0, 30, 120],
  Battleaxe: [5],
  Flail: [5],
  Glaive: [10],
  Greataxe: [5],
  Greatsword: [5],
  Halberd: [10],
  Lance: [10],
  Longsword: [5],
  Maul: [5],
  Morningstar: [5],
  Pike: [10],
  Rapier: [5],
  Scimitar: [5],
  Shortsword: [5],
  Trident: [5, 20, 60],
  Warhammer: [5],
  'War Pick': [5],
  Whip: [10],
  Blowgun: [0, 25, 100],
  'Hand Crossbow': [0, 30, 120],
  'Heavy Crossbow': [0, 100, 400],
  Longbow: [0, 150, 600],
  Musket: [0, 40, 120],
  Pistol: [0, 30, 90],
};

export function weaponTargeting(name: string): Targeting | null {
  const key = Object.keys(WEAPONS).find((k) => name === k || name.startsWith(`${k} `));
  const w = key ? WEAPONS[key] : undefined;
  if (!w) return null;
  const [reach, range, long] = w;
  // A ranged (or thrown) weapon shows its range; the melee reach rides along for thrown ones.
  if (range) return { rangeFt: range, longFt: long, reachFt: reach || undefined };
  return { rangeFt: reach };
}

const REACH = /reach (\d+) ft/i;
const RANGE = /range (\d+)(?:\/(\d+))? ft/i;

/** A monster action: its reach or range, from the stat-block text. */
export function monsterActionTargeting(text: string): Targeting | null {
  const range = RANGE.exec(text);
  const reach = REACH.exec(text);
  if (range) {
    return {
      rangeFt: Number(range[1]),
      longFt: range[2] ? Number(range[2]) : undefined,
      reachFt: reach ? Number(reach[1]) : undefined,
    };
  }
  if (reach) return { rangeFt: Number(reach[1]) };
  // Breath weapons and the like: "15-foot Cone", "60-foot-long, 5-foot-wide Line".
  const area = areaFrom(text);
  return area ? { rangeFt: 0, area } : null;
}

function areaFrom(text: string): Targeting['area'] {
  const line =
    /(\d+)-foot-long, (\d+)-foot-wide Line/i.exec(text) ??
    /(\d+)-foot-wide, (\d+)-foot-long Line/i.exec(text);
  if (line) {
    const a = Number(line[1]);
    const b = Number(line[2]);
    const longFirst = /-foot-long, /i.test(line[0]);
    return { shape: 'line', feet: longFirst ? a : b, widthFt: longFirst ? b : a };
  }
  const radius = /(\d+)-foot-radius[^.]{0,30}?(Sphere|Cylinder)/i.exec(text);
  if (radius) return { shape: 'sphere', feet: Number(radius[1]) };
  const plain = /(\d+)-foot (Cube|Cone|Emanation|Sphere)/i.exec(text);
  if (plain) {
    const shape = (plain[2] ?? '').toLowerCase() as AreaShape;
    return { shape, feet: Number(plain[1]) };
  }
  return undefined;
}

export function spellTargeting(spell: Pick<SpellDef, 'range' | 'description'>): Targeting {
  const r = spell.range.trim();
  const feet = /^(\d+) (?:feet|foot)/i.exec(r);
  const miles = /^(\d+) miles?/i.exec(r);
  const rangeFt = /^self/i.test(r)
    ? 0
    : /^touch/i.test(r)
      ? 5
      : feet
        ? Number(feet[1])
        : miles
          ? Number(miles[1]) * 5280
          : null;
  // "Self (15-foot Cone)" style ranges name the area themselves.
  const area = areaFrom(r) ?? areaFrom(spell.description);
  return { rangeFt, area };
}
