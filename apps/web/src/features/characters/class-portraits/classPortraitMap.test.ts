import { describe, expect, it } from 'vitest';
import { DEFAULT_PORTRAIT, portraitClass, portraitSources } from './classPortraitMap';

describe('class portrait map', () => {
  it('maps ids, names and aliases; falls back step by step', () => {
    expect(portraitClass('Wizard (Evoker)')).toBe('wizard');
    expect(portraitClass('tinkerer')).toBe('artificer');
    expect(portraitClass('hb-1234')).toBeNull();
    expect(portraitSources('Fighter')).toEqual([
      '/assets/class/fighter.webp',
      '/assets/class/drawn/fighter.webp',
      DEFAULT_PORTRAIT,
    ]);
    expect(portraitSources('Tinkerer')[0]).toBe('/assets/class/artificer.webp');
    expect(portraitSources(null)).toEqual([DEFAULT_PORTRAIT]);
  });
});
