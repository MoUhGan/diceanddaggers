import { describe, expect, it } from 'vitest';
import { noteLines } from './keeper-panel';

describe('noteLines (Ask the Keeper, owner request 2026-12-18)', () => {
  it('keeps line-by-line notes, without their bullets or numbers', () => {
    expect(noteLines('Name: Tilda\n- Look: one-eyed\n2. Wants: her boat')).toEqual([
      'Name: Tilda',
      'Look: one-eyed',
      'Wants: her boat',
    ]);
  });

  it('splits one long paragraph into its sentences', () => {
    expect(
      noteLines('They shoot from cover. The ditch is difficult ground! They flee at half. "Run!"'),
    ).toEqual([
      'They shoot from cover.',
      'The ditch is difficult ground!',
      'They flee at half.',
      '"Run!"',
    ]);
  });

  it('splits at sentence ends, never inside numbers like 2d6', () => {
    expect(noteLines('Deals 2d6 fire damage. DC 13 to spot.')).toEqual([
      'Deals 2d6 fire damage.',
      'DC 13 to spot.',
    ]);
    expect(noteLines('')).toEqual([]);
  });
});
