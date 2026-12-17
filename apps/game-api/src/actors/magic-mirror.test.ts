import { describe, expect, it } from 'vitest';
import { checkHero, mirrorLine } from './magic-mirror';

const ok = {
  name: 'Wren',
  classId: 'rogue',
  backgroundId: 'criminal',
  speciesId: 'halfling',
  appearance: 'Small, quick, muddy boots.',
  backstory: 'Grew up on the docks.',
  why: 'Wren sneaks rather than fights.',
};

describe('the Magic Mirror on the server', () => {
  it('keeps a hero whose class, background and species are real rules options', () => {
    expect(checkHero(ok)).toMatchObject({ name: 'Wren', classId: 'rogue' });
  });
  it('refuses made-up options rather than saving them', () => {
    expect(checkHero({ ...ok, classId: 'ninja' })).toBeNull();
    expect(checkHero({ ...ok, speciesId: 'robot' })).toBeNull();
    expect(checkHero(null)).toBeNull();
  });
  it('trims long text and fills a missing name', () => {
    const h = checkHero({ ...ok, name: '', backstory: 'x'.repeat(5000) });
    expect(h?.name).toBe('Nameless');
    expect(h?.backstory.length).toBe(1500);
  });
  it('the spoken line stops at its question', () => {
    expect(mirrorLine('I see boots. Where did you grow up? Perhaps a farm.')).toBe(
      'I see boots. Where did you grow up?',
    );
  });
});
