import { MAGIC_ITEMS } from '@vtt/game-engine/magic-items';
import { describe, expect, it } from 'vitest';
import { findMagicItem, itemTip } from './item-tip';

const item = (name: string, notes = '') => ({
  name,
  kind: 'gear' as const,
  notes,
  weightLb: null,
  valueCp: null,
});

describe('backpack hover cards', () => {
  it('finds SRD magic items by name, with extra words, and +1 gear', () => {
    expect(findMagicItem('bag of holding', MAGIC_ITEMS)?.id).toBe('bag-of-holding');
    expect(findMagicItem('Bag of Holding (worn)', MAGIC_ITEMS)?.id).toBe('bag-of-holding');
    expect(findMagicItem('+1 Longsword', MAGIC_ITEMS)?.id).toBe('weapon-1-2-or-3');
    expect(findMagicItem('Chain Mail +2', MAGIC_ITEMS)?.id).toBe('armor-1-2-or-3');
    expect(findMagicItem('Dagger', MAGIC_ITEMS)).toBeNull();
  });
  it('a magic item shows its SRD text and attunement; the notes follow', () => {
    const t = itemTip(item('Cloak of Elvenkind', 'Found in the crypt.'), MAGIC_ITEMS);
    expect(t?.kind).toMatch(/Wondrous Item/);
    expect(t?.tags?.[0]).toMatch(/attunement/i);
    expect(t?.text).toMatch(/^While you wear this cloak/);
    expect(t?.text).toMatch(/Found in the crypt\.$/);
  });
  it('a weapon shows damage; armor its AC; unknown gear only its notes', () => {
    expect(itemTip(item('Dagger'), null)?.facts).toContainEqual(['Damage', '1d4 piercing']);
    expect(itemTip(item('Leather Armor'), null)?.facts).toContainEqual(['Armor Class', '11 + Dex']);
    expect(itemTip(item('Robe'), null)).toBeNull();
    expect(itemTip(item('Robe', 'Smells of smoke.'), null)?.text).toBe('Smells of smoke.');
  });
});
