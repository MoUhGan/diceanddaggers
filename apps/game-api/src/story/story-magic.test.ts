/** Magic items in AI stories (owner request 2026-11-22): one per player, kept by old files. */
import { StoryDoc } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { GenerateStoryRequest, userPrompt } from './story-ai.js';

describe('story magic items', () => {
  it('asks the model for exactly one magic item per player', () => {
    const p = userPrompt(GenerateStoryRequest.parse({ theme: 'Sky pirates', players: 5 }));
    expect(p).toContain('Party size: 5 players');
    expect(p).toContain(
      'Magic items: exactly 5 in the whole campaign, one for each player character',
    );
  });

  it('reads magic item fields, and older stories without them still load', () => {
    const doc = StoryDoc.parse({
      title: 'T',
      chapters: [
        {
          title: 'One',
          items: [
            { name: 'Old key' },
            {
              name: 'Cloak of Gusts',
              magic: true,
              rarity: 'uncommon',
              attunement: true,
              effect: 'Disengage as a Bonus Action.',
              foundHow: 'In the captain’s chest.',
            },
          ],
        },
      ],
    });
    const [plain, magic] = doc.chapters[0]?.items ?? [];
    expect(plain).toMatchObject({ magic: false, rarity: '', attunement: false, effect: '' });
    expect(magic).toMatchObject({ magic: true, rarity: 'uncommon', attunement: true });
  });
});
