/** DM help and the experience answers (owner request 2026-12-20). */
import { EMPTY_BRIEF, STORY_TEMPLATE, StoryDoc, briefToGenerate } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import {
  GenerateStoryRequest,
  expandChapterDraft,
  generateStoryDraft,
  userPrompt,
} from './story-ai.js';

const cfg = { apiKey: 'test', model: 'fake' };
/** A model that answers `json` and records what it was sent. */
const model = (json: unknown) => {
  const sent: string[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    sent.push(String(init?.body));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) } }] }),
    );
  }) as typeof fetch;
  return { sent, fetchImpl };
};
const help = { now: 'Read this aloud.', stuck: 'A gull drops a key.', offTrack: '', rolls: '' };
const story = {
  title: 'T',
  chapters: [
    {
      id: 'c1',
      title: 'One',
      scenes: [{ title: 'Dock', help }],
      locations: [{ name: 'Pier', encounters: [{ name: 'Fight', help: { run: 'Rush.' } }] }],
    },
  ],
};

describe('DM help', () => {
  it('older stories load with empty help', () => {
    const { _instructions, ...doc } = STORY_TEMPLATE;
    expect(_instructions.length).toBeGreaterThan(0);
    const old = StoryDoc.parse({ ...doc, chapters: [{ title: 'A', scenes: [{ title: 'S' }] }] });
    expect(old.dmExperience).toBe('');
    expect(old.chapters[0]?.scenes[0]?.help).toEqual({
      now: '',
      stuck: '',
      offTrack: '',
      rolls: '',
    });
  });

  it('a very long brief never cuts off the experience answers', () => {
    const long = 'x'.repeat(800);
    const req = GenerateStoryRequest.parse(
      briefToGenerate({
        ...EMPTY_BRIEF,
        genre: 'Pirates',
        premise: long,
        villain: long,
        heroHooks: long,
        experience: 'new',
        dmExperience: 'some',
        pace: 'talk',
      }),
    );
    const p = userPrompt(req);
    expect(p).toContain('NEW to the game');
    expect(p).toContain('run a FEW games');
    expect(p).toContain('lean toward talking');
  });

  it('the DM’s own answers reach the writer word for word', () => {
    const p = userPrompt(
      GenerateStoryRequest.parse(
        briefToGenerate({ ...EMPTY_BRIEF, genre: 'Pirates' }, [
          { who: 'keeper', text: 'Splendid. Who is the main threat?' },
          { who: 'dm', text: 'Old Marrow, a lighthouse keeper who eats names' },
        ]),
      ),
    );
    expect(p).toContain(
      '- (Who is the main threat?) Old Marrow, a lighthouse keeper who eats names',
    );
    expect(p).toContain('ALL of them must be in the story');
  });

  it('writes every chapter a second time in full, and keeps the first version if that fails', async () => {
    const chapter = {
      ...story.chapters[0],
      locations: [{ name: 'Pier', encounters: [{ name: 'Fight', monsters: '2 Bandit' }] }],
    };
    let calls = 0;
    const answer = (second: unknown) =>
      (async () => {
        const json = calls++ === 0 ? { title: 'T', chapters: [chapter] } : second;
        return new Response(
          JSON.stringify({ choices: [{ message: { content: JSON.stringify(json) } }] }),
        );
      }) as unknown as typeof fetch;
    const req = GenerateStoryRequest.parse({ theme: 'Pirates', dmExperience: 'first' });
    const scenes = [
      { title: 'Dock', kind: 'investigate' },
      { title: 'Ambush', kind: 'fight' },
    ];
    const full = await generateStoryDraft(cfg, req, () => 'id', answer({ ...chapter, scenes }));
    expect(calls).toBe(2);
    expect(full.kind === 'ok' && full.story.chapters[0]?.scenes.map((s) => s.kind)).toEqual([
      'investigate',
      'fight',
    ]);
    calls = 0;
    // The second pass lost the battle: the first version stays.
    const thin = await generateStoryDraft(
      cfg,
      req,
      () => 'id',
      answer({ ...chapter, scenes, locations: [] }),
    );
    expect(thin.kind === 'ok' && thin.story.chapters[0]?.scenes).toHaveLength(1);
  });

  it('every DM gets help; one who was not asked gets the most', () => {
    const prompt = (dmExperience?: string) =>
      userPrompt(GenerateStoryRequest.parse({ theme: 'Sky pirates', dmExperience }));
    expect(prompt()).toBe(prompt('first'));
    expect(prompt('first')).toContain('FIRST TIME');
    expect(prompt('many')).toContain('MANY games');
  });

  it('the draft carries the right help and remembers the answers, and expanding uses them', async () => {
    const m = model(story);
    const r = await generateStoryDraft(
      cfg,
      GenerateStoryRequest.parse({
        theme: 'Pirates',
        playerExperience: 'seasoned',
        dmExperience: 'many',
      }),
      () => 'id',
      m.fetchImpl,
    );
    if (r.kind !== 'ok') throw new Error(r.message);
    expect(r.story).toMatchObject({ playerExperience: 'seasoned', dmExperience: 'many' });
    // An experienced DM gets only the nudge, even when the model writes every part.
    expect(r.story.chapters[0]?.scenes[0]?.help).toEqual({ ...help, now: '' });
    expect(r.story.chapters[0]?.locations[0]?.encounters[0]?.help.run).toBe('');

    const first = await generateStoryDraft(
      cfg,
      GenerateStoryRequest.parse({ theme: 'Pirates', dmExperience: 'first' }),
      () => 'id',
      model(story).fetchImpl,
    );
    if (first.kind !== 'ok') throw new Error(first.message);
    expect(first.story.chapters[0]?.scenes[0]?.help).toEqual(help);
    expect(first.story.chapters[0]?.locations[0]?.encounters[0]?.help.run).toBe('Rush.');

    const e = model(r.story.chapters[0]);
    const x = await expandChapterDraft(cfg, r.story, 'c1', '', () => 'id', e.fetchImpl);
    expect(x.kind).toBe('ok');
    expect(e.sent[0]).toContain('MANY games');
    expect(e.sent[0]).toContain('SEASONED');
  });
});
