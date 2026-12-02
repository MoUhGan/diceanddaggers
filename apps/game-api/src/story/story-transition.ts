import type { z } from 'zod';
import type { StoryTransitionRequest } from '@vtt/shared';
import { callModel, type AiConfig } from './story-ai.js';

/**
 * "Write a transition" (owner request 2026-12-02): two to four sentences the DM can read out
 * to carry the party from what just happened to the next part of the story. Only the DM's own
 * words go in (what happened, the next beat); the draft comes back to the DM to edit, and is
 * never sent to players without the DM pressing Send. Logs nothing.
 */
const SYSTEM = [
  'You help a tabletop fantasy game master move the story on at the table.',
  'Write 2 to 4 sentences, in the second person to the players ("You..."), to read aloud.',
  'Start from what just happened, then lead naturally into where the story goes next.',
  'Describe what the heroes see, hear and feel. Never reveal secrets, plans or hidden facts',
  'the heroes could not know yet, never give the players orders, and never decide what they do.',
  'Plain text, no markdown, at most 90 words. Original content only: no names from published',
  'games, books or films.',
].join(' ');

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { text: { type: 'string' } },
  required: ['text'],
};

export type TransitionResult =
  | { kind: 'ok'; text: string }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

export async function writeTransition(
  cfg: AiConfig,
  req: z.infer<typeof StoryTransitionRequest>,
  fetchImpl: typeof fetch = fetch,
): Promise<TransitionResult> {
  const user = [
    `What just happened: ${req.happened || 'the heroes won a fight.'}`,
    `Where the story goes next: ${req.next}`,
  ].join(String.fromCharCode(10));
  const r = await callModel(cfg, SYSTEM, user, 'story_transition', SCHEMA, fetchImpl, 1500);
  if (r.kind !== 'ok') return r;
  const text = (r.json as { text?: unknown } | null)?.text;
  if (typeof text !== 'string' || !text.trim()) {
    return { kind: 'failed', message: 'The AI answer could not be read. Try again.' };
  }
  return { kind: 'ok', text: text.trim().slice(0, 4000) };
}
