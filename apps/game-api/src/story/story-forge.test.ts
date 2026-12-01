import { describe, expect, it } from 'vitest';
import { keeperLine } from './story-forge.js';

describe('keeperLine (what the Keeper says aloud)', () => {
  it('ends at the question', () => {
    expect(keeperLine('A fine mood. What is it about? Perhaps a ghost ship.', [])).toBe(
      'A fine mood. What is it about?',
    );
  });

  it('drops sentences that repeat an example answer', () => {
    const choices = [
      'A light in the fog leads to a drowned house',
      'The dead will not stay buried',
    ];
    const said = keeperLine(
      'Splendid. Perhaps a light in the fog leads to a drowned house. Who is the main threat?',
      choices,
    );
    expect(said).toBe('Splendid. Who is the main threat?');
  });

  it('keeps a line with no question as it is', () => {
    expect(keeperLine('Farewell, Traveler.', ['anything at all here'])).toBe('Farewell, Traveler.');
  });
});
