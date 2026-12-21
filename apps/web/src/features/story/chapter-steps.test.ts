import { StoryDoc } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { chapterSteps } from './chapter-steps';

const chapter = (c: object) => {
  const doc = StoryDoc.parse({ title: 'T', chapters: [{ title: 'One', ...c }] });
  const first = doc.chapters[0];
  if (!first) throw new Error('no chapter');
  return first;
};
const fight = (monsters: string) => /skeleton/i.test(monsters);
const view = (c: object) =>
  chapterSteps(chapter(c), fight).map((s) => ({
    scene: s.scene?.title,
    place: s.place?.name,
    same: s.samePlace,
    people: s.people.map((p) => p.name),
    meeting: s.meeting,
    battles: s.battles.map((b) => b.name),
  }));

describe('chapterSteps (a chapter in reading order)', () => {
  it('puts each scene with its place, people, meeting and fight', () => {
    const steps = view({
      scenes: [
        {
          title: 'Broken Steps',
          description: 'Rain drums on the cliff path. Mara Vell waits; Old Jorren coughs.',
        },
        { title: 'The Keeper’s Hall and Stairs', description: 'Wet rope and cold ash.' },
        { title: 'The Dead Glow', place: 'The Lamp Chamber', description: 'Broken glass.' },
      ],
      locations: [
        { name: 'The Rain-Slick Cliff Path' },
        { name: 'The Keeper’s Hall' },
        { name: 'The Lamp Chamber', encounters: [{ name: 'Beacon', monsters: '2 Skeleton' }] },
      ],
      npcs: [{ name: 'Mara Vell' }, { name: 'Old Jorren' }],
      meeting: { npc: 'Mara Vell', where: 'The Keeper’s Hall, beside the table' },
    });
    expect(steps).toEqual([
      {
        scene: 'Broken Steps',
        place: 'The Rain-Slick Cliff Path',
        same: false,
        people: ['Mara Vell', 'Old Jorren'],
        meeting: false,
        battles: [],
      },
      {
        scene: 'The Keeper’s Hall and Stairs',
        place: 'The Keeper’s Hall',
        same: false,
        people: [],
        meeting: true,
        battles: [],
      },
      {
        scene: 'The Dead Glow',
        place: 'The Lamp Chamber',
        same: false,
        people: [],
        meeting: false,
        battles: ['Beacon'],
      },
    ]);
  });

  it('a fight comes in the last scene at its place, and a place is described once', () => {
    const steps = view({
      scenes: [
        { title: 'Arrive', place: 'Dock' },
        { title: 'Ambush', place: 'dock' },
      ],
      locations: [{ name: 'Dock', encounters: [{ name: 'Fight', monsters: '1 Skeleton' }] }],
    });
    expect(steps.map((s) => [s.same, s.battles])).toEqual([
      [false, []],
      [true, ['Fight']],
    ]);
  });

  it('loses nothing when no scene fits a place, or there are no scenes', () => {
    const c = {
      locations: [
        { name: 'Main deck', encounters: [{ name: 'Boarders', monsters: '1 Skeleton' }] },
        { name: 'Galley' },
      ],
      meeting: { npc: 'Mags', where: 'Somewhere' },
    };
    const alone = view(c);
    expect(alone.map((s) => [s.place, s.battles, s.meeting])).toEqual([
      ['Main deck', ['Boarders'], true],
      ['Galley', [], false],
    ]);
    const withScene = view({ ...c, scenes: [{ title: 'A quiet dawn' }] });
    expect(withScene.map((s) => s.place)).toEqual([undefined, 'Main deck', 'Galley']);
  });
});
