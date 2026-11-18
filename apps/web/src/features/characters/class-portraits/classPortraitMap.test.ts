import { describe, expect, it } from 'vitest';
import { DEFAULT_PORTRAIT, portraitClass, portraitSources } from './classPortraitMap';

describe('class portrait map', () => {
  it('maps ids, names and aliases; falls back step by step', () => {
    expect(portraitClass('Wizard (Evoker)')).toBe('wizard');
    expect(portraitClass('tinkerer')).toBe('artificer');
    expect(portraitClass('hb-1234')).toBeNull();
    expect(portraitSources('Fighter')).toEqual([
      '/assets/class-portraits/fighter.png',
      '/assets/classes/fighter.webp',
      DEFAULT_PORTRAIT,
    ]);
    // No owner art for the Ranger: straight to the generated portrait.
    expect(portraitSources('ranger')).toEqual(['/assets/classes/ranger.webp', DEFAULT_PORTRAIT]);
    expect(portraitSources(null)).toEqual([DEFAULT_PORTRAIT]);
  });
});
