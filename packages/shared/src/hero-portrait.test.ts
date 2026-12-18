import { describe, expect, it } from 'vitest';
import { HERO_PROMPT_MAX, heroPortraitPrompt } from './hero-portrait';

describe('heroPortraitPrompt', () => {
  it('describes the hero from the builder choices', () => {
    const p = heroPortraitPrompt({
      species: 'Human',
      className: 'Barbarian',
      background: 'Criminal',
      armor: 'Unarmored Defense',
      weapons: ['a Greataxe', 'two Handaxes'],
      appearance: 'Shaved head, a burn scar across one cheek',
    });
    expect(p).toBe(
      'A Human Barbarian with a hard, watchful look and the scars of a criminal past. ' +
        'Shaved head, a burn scar across one cheek. ' +
        'Wearing no armour, relying on toughness and speed. ' +
        'Armed with a Greataxe and two Handaxes.',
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
    expect(p).toContain('An Elf Cleric (Life Domain) with the look of a former lighthouse keeper.');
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
});

describe('species and classes the painter does not know (owner request 2026-12-18)', () => {
  it('a Forged is painted as a mechanical construct, not a human', () => {
    const p = heroPortraitPrompt({ species: 'Forged', className: 'Barbarian' });
    expect(p).toMatch(/^A Forged Barbarian\./);
    expect(p).toContain('not a human but an artificial, mechanical person');
    expect(p).toContain('riveted metal plates');
    expect(p).toContain('steam vents');
  });

  it('variants add their own touch, and the name stays short', () => {
    const drow = heroPortraitPrompt({ species: 'Elf (Drow)', className: 'Rogue' });
    expect(drow).toMatch(/^An Elf Rogue\./);
    expect(drow).toContain('pointed ears');
    expect(drow).toContain('dark grey skin and white hair');
    const red = heroPortraitPrompt({ species: 'Dragonborn (Red (Fire))', className: 'Paladin' });
    expect(red).toMatch(/^A Dragonborn Paladin\./);
    expect(red).toContain('covered in red scales');
    expect(heroPortraitPrompt({ species: 'Goliath (Stone’s Endurance)' })).toContain('towering');
  });

  it('the Tinkerer class gets its look; a human or homebrew species adds nothing odd', () => {
    expect(heroPortraitPrompt({ species: 'Gnome', className: 'Tinkerer' })).toContain(
      'goggles, a tool belt',
    );
    expect(heroPortraitPrompt({ species: 'Human', className: 'Fighter' })).toBe('A Human Fighter.');
    expect(heroPortraitPrompt({ species: 'Moonkin', className: 'Druid' })).toBe('A Moonkin Druid.');
  });
});
