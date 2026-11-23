/** Magic items in AI stories (owner request 2026-11-22): one per player, kept by old files. */
import { STORY_TEMPLATE, StoryDoc } from '@vtt/shared';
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

  it('encounters carry their loot; older encounters without loot still load', () => {
    const doc = StoryDoc.parse({
      title: 'T',
      chapters: [
        {
          title: 'One',
          locations: [
            {
              name: 'Deck',
              encounters: [
                { name: 'Old fight', monsters: '2 Wolf' },
                {
                  name: 'Boarders',
                  monsters: '4 Bandit, 1 Bandit Captain',
                  loot: [
                    { name: 'Gold pieces', amount: '3d6 gp', droppedBy: 'the Bandits' },
                    { name: 'Cloak of Gusts', droppedBy: 'the Bandit Captain', magic: true },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const [old, boarders] = doc.chapters[0]?.locations[0]?.encounters ?? [];
    expect(old?.loot).toEqual([]);
    expect(boarders?.loot[1]).toMatchObject({ name: 'Cloak of Gusts', magic: true, amount: '' });
  });

  it('chapters have one meeting; older chapters load without one', () => {
    const old = StoryDoc.parse({ title: 'T', chapters: [{ title: 'One' }] });
    expect(old.chapters[0]?.meeting).toEqual({
      npc: '',
      where: '',
      setup: '',
      wants: '',
      knows: '',
      gives: '',
      howToGet: '',
    });
    const { _instructions, ...doc } = STORY_TEMPLATE;
    expect(_instructions.length).toBeGreaterThan(0);
    const tpl = StoryDoc.parse(doc);
    expect(tpl.chapters[0]?.meeting.npc).toBe('Old Mags');
    expect(tpl.chapters[0]?.locations.flatMap((l) => l.encounters)).toHaveLength(1);
  });
});
