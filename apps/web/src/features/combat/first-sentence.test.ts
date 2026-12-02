import { describe, expect, it } from 'vitest';
import { firstSentence } from './turn-panel';

describe("a spell's short description", () => {
  it('keeps the first sentence', () => {
    expect(
      firstSentence('A bright streak flashes toward a target.\nIt explodes. Each creature…'),
    ).toBe('A bright streak flashes toward a target.');
  });
  it('does not stop at a decimal or abbreviation without a space', () => {
    expect(firstSentence('Range 1.5 miles away. More.')).toBe('Range 1.5 miles away.');
  });
  it('shortens a very long sentence at a word', () => {
    const out = firstSentence(`${'word '.repeat(80)}end.`, 60);
    expect(out.length).toBeLessThanOrEqual(61);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/wor…$/);
  });
});
