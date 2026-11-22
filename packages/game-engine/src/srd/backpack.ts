import { ARMOR, WEAPONS } from './data';

/** What a backpack item is, for its icon and grouping (owner request 2026-11-22). */
export const ITEM_KINDS = [
  'weapon',
  'armor',
  'shield',
  'magic',
  'potion',
  'gear',
  'tool',
  'ammo',
  'treasure',
  'other',
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** A character can be attuned to at most this many magic items (SRD 5.2.1). */
export const MAX_ATTUNED = 3;

export type StartingItem = { name: string; kind: ItemKind; quantity: number; equipped: boolean };

const AMMO = /^(Arrows?|Bolts?|Crossbow Bolts?|Needles?|Sling Bullets?|Bullets?)$/i;
const TOOL =
  /(Tools|Kit|Supplies|Set|Instrument|Utensils|Lute|Flute|Drum|Lyre|Horn|Bagpipes|Viol|Shawm|Pan Flute|Dulcimer)$/i;

const singular = (name: string) =>
  name.replace(/(Handaxes|Daggers|Javelins|Darts|Arrows|Bolts|Needles|Bullets)$/, (w) =>
    w.slice(0, -1),
  );

/** Guess what kind of item a name is (the player or DM can change it). */
export function guessItemKind(name: string): ItemKind {
  const n = singular(name.trim());
  const armor = ARMOR.find((a) => a.name.toLowerCase() === n.toLowerCase());
  if (armor) return armor.category === 'shield' ? 'shield' : 'armor';
  if (WEAPONS.some((w) => w.name.toLowerCase() === n.toLowerCase())) return 'weapon';
  if (AMMO.test(n) || AMMO.test(name.trim())) return 'ammo';
  if (/^potion|^elixir|^oil of/i.test(n)) return 'potion';
  if (/^(\+\d|ring of|wand of|staff of|cloak of|bag of holding)/i.test(n)) return 'magic';
  if (TOOL.test(n)) return 'tool';
  if (/^(gem|jewel|art object|pearl|diamond|ruby)/i.test(n)) return 'treasure';
  return 'gear';
}

/**
 * The builder's starting equipment ("6 Javelins", "Chain Mail", …) as backpack items.
 * Body armour, a shield and the first weapon start equipped.
 */
export function startingBackpack(equipment: readonly string[]): StartingItem[] {
  const out: StartingItem[] = [];
  let wearing = false;
  let shield = false;
  let wielding = false;
  for (const raw of equipment) {
    const m = /^(\d+) (.+)$/.exec(raw.trim());
    const quantity = m ? Number(m[1]) : 1;
    const written = (m ? (m[2] ?? raw) : raw).trim().slice(0, 120);
    if (!written) continue;
    const kind = guessItemKind(written);
    const name = kind === 'weapon' ? singular(written) : written;
    let equipped = false;
    if (kind === 'armor' && !wearing) equipped = wearing = true;
    else if (kind === 'shield' && !shield) equipped = shield = true;
    else if (kind === 'weapon' && !wielding) equipped = wielding = true;
    const same = out.find((i) => i.name === name);
    if (same) same.quantity += quantity;
    else out.push({ name, kind, quantity, equipped });
  }
  return out;
}
