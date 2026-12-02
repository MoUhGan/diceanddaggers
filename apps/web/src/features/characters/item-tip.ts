import { ARMOR, WEAPONS } from '@vtt/game-engine';
import type { MagicItemDef } from '@vtt/game-engine/magic-items';
import type { BackpackItem } from '@vtt/shared';
import type { ActionTipInfo } from '../combat/action-tip';

/**
 * What a backpack item is, for its hover card (owner request 2026-12-02): the SRD's
 * description for a magic item, damage for a weapon, AC for armor, and the notes the DM or
 * player wrote. Nothing is invented: an item the rules do not know shows only its notes.
 */

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

/** The SRD magic item this backpack item is, if any ("Potion of Healing (Greater)" too). */
export function findMagicItem(
  name: string,
  items: readonly MagicItemDef[] | null,
): MagicItemDef | null {
  if (!items) return null;
  const n = norm(name);
  const exact = items.find((m) => norm(m.name) === n);
  if (exact) return exact;
  // "+1 Longsword", "Longsword +2": the SRD's "Weapon, +1, +2, or +3" (and armor, ammunition).
  if (/(^|\s)\+[123](\s|$)/.test(n)) {
    const generic = /\b(arrow|bolt|bullet|needle|ammunition)s?\b/.test(n)
      ? 'ammunition-1-2-or-3'
      : /\bshield\b/.test(n)
        ? 'shield-1-2-or-3'
        : ARMOR.some((a) => n.includes(norm(a.name))) || /\barmor\b/.test(n)
          ? 'armor-1-2-or-3'
          : 'weapon-1-2-or-3';
    const g = items.find((m) => m.id === generic);
    if (g) return g;
  }
  // The longest SRD name the item's name starts with ("Bag of Holding (worn)").
  let best: MagicItemDef | null = null;
  for (const m of items) {
    const mn = norm(m.name);
    if (mn.length >= 6 && n.startsWith(mn) && (!best || mn.length > best.name.length)) best = m;
  }
  return best;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function itemTip(
  item: Pick<BackpackItem, 'name' | 'kind' | 'notes' | 'weightLb' | 'valueCp'>,
  magicItems: readonly MagicItemDef[] | null,
): ActionTipInfo | null {
  const n = norm(item.name);
  const magic = findMagicItem(item.name, magicItems);
  const weapon = WEAPONS.find((w) => n === norm(w.name) || n.endsWith(` ${norm(w.name)}`));
  const armor = ARMOR.find((a) => n === norm(a.name) || n.endsWith(` ${norm(a.name)}`));
  const facts: [string, string][] = [];
  if (weapon) {
    facts.push(['Damage', `${weapon.damage} ${weapon.damageType.toLowerCase()}`]);
    facts.push(['Type', `${cap(weapon.category)} ${weapon.kind}`]);
    const props = [weapon.finesse ? 'Finesse' : null, weapon.light ? 'Light' : null].filter(
      (x): x is string => !!x,
    );
    if (props.length) facts.push(['Properties', props.join(', ')]);
  }
  if (armor) {
    facts.push([
      'Armor Class',
      armor.category === 'shield'
        ? `+${armor.ac}`
        : armor.category === 'light'
          ? `${armor.ac} + Dex`
          : armor.category === 'medium'
            ? `${armor.ac} + Dex (max 2)`
            : `${armor.ac}`,
    ]);
    if (armor.category !== 'shield') facts.push(['Type', `${cap(armor.category)} armor`]);
  }
  if (item.weightLb !== null) facts.push(['Weight', `${item.weightLb} lb`]);
  const notes = item.notes.trim();
  const text = [magic?.description, notes && notes !== magic?.description ? notes : '']
    .filter(Boolean)
    .join('\n\n');
  if (!facts.length && !text && !magic) return null;
  return {
    title: item.name,
    kind: magic
      ? magic.type
      : weapon
        ? 'Weapon'
        : armor
          ? armor.category === 'shield'
            ? 'Shield'
            : 'Armor'
          : undefined,
    facts: facts.length ? facts : undefined,
    tags: magic?.attunement
      ? [`Needs attunement${magic.attunementNote ? ` ${magic.attunementNote}` : ''}`]
      : undefined,
    text: text || undefined,
  };
}
