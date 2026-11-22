import { describe, expect, it } from 'vitest';
import { guessItemKind, startingBackpack } from './backpack';

describe('backpack starting gear', () => {
  it('turns builder equipment into items, armour/shield/first weapon equipped', () => {
    const items = startingBackpack([
      'Chain Mail',
      'Shield',
      'Longsword',
      '6 Javelins',
      "Priest's Pack",
      '20 Arrows',
      "Healer's Kit",
    ]);
    expect(items).toEqual([
      { name: 'Chain Mail', kind: 'armor', quantity: 1, equipped: true },
      { name: 'Shield', kind: 'shield', quantity: 1, equipped: true },
      { name: 'Longsword', kind: 'weapon', quantity: 1, equipped: true },
      { name: 'Javelin', kind: 'weapon', quantity: 6, equipped: false },
      { name: "Priest's Pack", kind: 'gear', quantity: 1, equipped: false },
      { name: '20 Arrows'.slice(3), kind: 'ammo', quantity: 20, equipped: false },
      { name: "Healer's Kit", kind: 'tool', quantity: 1, equipped: false },
    ]);
  });
  it('guesses potions and magic items', () => {
    expect(guessItemKind('Potion of Healing')).toBe('potion');
    expect(guessItemKind('+1 Longsword')).toBe('magic');
    expect(guessItemKind('Rope')).toBe('gear');
  });
});
