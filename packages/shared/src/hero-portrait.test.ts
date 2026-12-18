import { describe, expect, it } from 'vitest';
import { HERO_PROMPT_MAX, abilityHints, heroPortraitPrompt } from './hero-portrait';

describe('heroPortraitPrompt', () => {
  it('describes the hero from the builder choices, one short hint per choice', () => {
    const p = heroPortraitPrompt({
      species: 'Forged',
      className: 'Barbarian',
      background: 'Criminal',
      scores: { str: 16, dex: 12, con: 14, int: 10, wis: 11, cha: 8 },
      armor: 'Unarmored Defense',
      weapons: ['a Greataxe', 'four Handaxes'],
      appearance: 'Shaved head, a burn scar across one cheek',
    });
    expect(p).toBe(
      'A Forged Barbarian: a mechanical being of riveted metal, not flesh; ' +
        'rugged, battle-scarred and wild; a hard, watchful look; strong and muscular; ' +
        'sturdy and hardy; plain and unassuming. ' +
        'Shaved head, a burn scar across one cheek. ' +
        'Wearing no armour. ' +
        'Armed with a Greataxe and four Handaxes.',
    );
  });

  it('handles armour with a shield, subclass, small size, gear and unknown backgrounds', () => {
    const p = heroPortraitPrompt({
      species: 'Elf',
      className: 'Cleric',
      classDetail: 'Life Domain',
      background: 'Lighthouse Keeper',
      size: 'small',
      armor: 'Chain Mail, Defense + Shield',
      weapons: ['a Mace'],
      gear: ['a holy symbol'],
      alignment: 'Lawful Good',
    });
    expect(p).toContain(
      'An Elf Cleric (Life Domain): slender, with long pointed ears; devout, bearing a holy symbol; the look of a former lighthouse keeper.',
    );
    expect(p).toContain('Small in stature.');
    expect(p).toContain('Wearing chain mail and carrying a shield.');
    expect(p).toContain('Armed with a Mace.');
    expect(p).toContain('Also carrying a holy symbol.');
    expect(p).toContain('someone lawful good');
  });

  it('works with almost nothing chosen and stays within the limit', () => {
    expect(heroPortraitPrompt({})).toBe('An adventurer.');
    expect(heroPortraitPrompt({ appearance: 'x'.repeat(5000) }).length).toBe(HERO_PROMPT_MAX);
  });

  it('every class has a hint; a human or homebrew species adds nothing odd', () => {
    for (const c of [
      'Barbarian',
      'Bard',
      'Cleric',
      'Druid',
      'Fighter',
      'Monk',
      'Paladin',
      'Ranger',
      'Rogue',
      'Sorcerer',
      'Warlock',
      'Wizard',
      'Tinkerer',
    ]) {
      expect(heroPortraitPrompt({ className: c })).toMatch(new RegExp(`^An? ${c}: .+\\.$`));
    }
    expect(heroPortraitPrompt({ species: 'Human' })).toBe('A Human.');
    expect(heroPortraitPrompt({ species: 'Moonkin' })).toBe('A Moonkin.');
  });

  it('variants add their own touch, and the name stays short', () => {
    expect(heroPortraitPrompt({ species: 'Elf (Drow)' })).toBe(
      'An Elf: slender, with long pointed ears, dark grey skin and white hair.',
    );
    expect(heroPortraitPrompt({ species: 'Dragonborn (Red (Fire))' })).toBe(
      'A Dragonborn: a red-scaled, dragon-headed humanoid.',
    );
    expect(heroPortraitPrompt({ species: 'Goliath (Stone’s Endurance)' })).toContain(
      'granite-rough skin',
    );
  });

  it('adds the opening of the backstory, cut at a sentence', () => {
    const story =
      'Raised in the smog of the foundry district, he was built to guard a vault that no longer exists. ' +
      'For forty years he stood watch over nothing at all. '.repeat(5);
    const p = heroPortraitPrompt({ species: 'Forged', backstory: story });
    expect(p).toMatch(/Backstory: Raised in the smog .*\.$/);
    expect(p.length).toBeLessThan(400);
    expect(heroPortraitPrompt({ backstory: '   ' })).toBe('An adventurer.');
  });
});

describe('abilityHints', () => {
  it('only standout scores shape the look', () => {
    expect(abilityHints({ str: 10, dex: 13, con: 9, int: 12, wis: 11, cha: 10 })).toEqual([]);
    expect(abilityHints({ str: 15 })).toEqual(['strong and muscular']);
    expect(abilityHints({ str: 18 })).toEqual(['hugely muscular and powerfully built']);
    expect(abilityHints({ str: 8, cha: 17 })).toEqual([
      'slight of frame',
      'a magnetic, commanding presence',
    ]);
    expect(abilityHints(undefined)).toEqual([]);
  });
});
