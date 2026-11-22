import { describe, expect, it } from 'vitest';
import { MAGIC_ITEMS } from './magic-items';

describe('SRD 5.2.1 magic items', () => {
  it('has the whole A-Z list with clean entries', () => {
    expect(MAGIC_ITEMS.length).toBe(258);
    expect(new Set(MAGIC_ITEMS.map((i) => i.id)).size).toBe(MAGIC_ITEMS.length);
    for (const i of MAGIC_ITEMS) {
      expect(i.rarities.length, i.name).toBeGreaterThan(0);
      expect(i.description.length, i.name).toBeGreaterThan(20);
    }
  });
  it('reads type, rarity and attunement', () => {
    const cloak = MAGIC_ITEMS.find((i) => i.id === 'cloak-of-elvenkind');
    expect(cloak).toMatchObject({
      category: 'wondrous item',
      rarities: ['uncommon'],
      attunement: true,
    });
    const weapon = MAGIC_ITEMS.find((i) => i.id === 'weapon-1-2-or-3');
    expect(weapon?.rarities).toEqual(['uncommon', 'rare', 'very rare']);
    expect(MAGIC_ITEMS.find((i) => i.id === 'bag-of-holding')?.attunement).toBe(false);
  });
});
