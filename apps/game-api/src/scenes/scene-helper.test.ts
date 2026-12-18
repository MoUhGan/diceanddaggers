/** Ask the Keeper's "What next?" (owner request 2026-12-18): the helper's answer handling. */
import { describe, expect, it } from 'vitest';
import { sceneHelperTurn } from './scene-helper.js';

const cfg = { apiKey: 'test', model: 'fake' };
const reply = (content: unknown) => {
  const sent: { body?: string | undefined } = {};
  const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
    sent.body = init?.body;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { fetchImpl, sent };
};
const empty = { name: '', description: '', readAloud: '', dmNotes: '', monsters: '' };

describe('sceneHelperTurn: What next?', () => {
  it('asks for three short ideas and a read-aloud line, and keeps at most three ideas', async () => {
    const { fetchImpl, sent } = reply({
      ...empty,
      readAloud: 'A crow lifts from the hedge.',
      ideas: ['One.', '  ', 'Two.', 'Three.', 'Four.'],
    });
    const r = await sceneHelperTurn(cfg, 'next', 'They spared him.', 'Scene: Road', fetchImpl);
    expect(r).toEqual({
      kind: 'ok',
      draft: {
        ...empty,
        readAloud: 'A crow lifts from the hedge.',
        ideas: ['One.', 'Two.', 'Three.'],
      },
    });
    const body = JSON.parse(sent.body ?? '{}') as { messages: { content: string }[] };
    expect(body.messages[1]?.content).toContain('exactly 3 ideas');
    expect(body.messages[1]?.content).toContain('They spared him.');
  });

  it('ideas alone count as an answer; nothing at all is a failure', async () => {
    const ok = await sceneHelperTurn(
      cfg,
      'next',
      '',
      'x',
      reply({ ...empty, ideas: ['One.'] }).fetchImpl,
    );
    expect(ok.kind).toBe('ok');
    const none = await sceneHelperTurn(
      cfg,
      'next',
      '',
      'x',
      reply({ ...empty, ideas: [] }).fetchImpl,
    );
    expect(none.kind).toBe('failed');
  });

  it('other modes come back with an empty ideas list', async () => {
    const r = await sceneHelperTurn(
      cfg,
      'npc',
      '',
      'x',
      reply({ ...empty, dmNotes: 'Tilda, a ferry keeper.' }).fetchImpl,
    );
    expect(r).toMatchObject({
      kind: 'ok',
      draft: { dmNotes: 'Tilda, a ferry keeper.', ideas: [] },
    });
  });
});
