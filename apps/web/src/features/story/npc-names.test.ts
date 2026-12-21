import { describe, expect, it } from 'vitest';
import { nameForms, splitNames } from './npc-names';

const marked = (text: string, names: string[]) =>
  splitNames(text, names).filter((_, i) => i % 2 === 1);

describe('NPC names in the story text', () => {
  it('finds the whole name, and the first or last name alone', () => {
    const text = 'Mara Vell waits. Mara’s keys rattle; old Jorren coughs.';
    expect(marked(text, ['Mara Vell', 'Old Jorren'])).toEqual(['Mara Vell', 'Mara', 'Jorren']);
    expect(splitNames(text, ['Mara Vell', 'Old Jorren']).join('')).toBe(text);
  });

  it('does not mark titles, parts of words, or everyday words from a described name', () => {
    expect(marked('The captain met Captain Ada. Adamant!', ['Captain Ada Voss'])).toEqual(['Ada']);
    expect(
      marked('A drowned Captain. The Drowned Captain rises.', ['The Drowned Captain']),
    ).toEqual(['The Drowned Captain']);
    expect(nameForms('')).toEqual([]);
    expect(splitNames('No one here.', [])).toEqual(['No one here.']);
  });
});
