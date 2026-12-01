'use client';

import { Icon } from '../ui/icon';
import type { StoryStartChoice } from './story-start';

export const STORY_START_CHOICES: {
  id: StoryStartChoice;
  icon: string;
  title: string;
  text: string;
}[] = [
  {
    id: 'ai',
    icon: 'sparkles',
    title: 'Create with AI',
    text: 'Give a theme and a tone; the AI writes a first draft for you to review.',
  },
  {
    id: 'upload',
    icon: 'folder',
    title: 'Upload a story file',
    text: 'Fill in the template yourself or with any AI chat, then upload it.',
  },
  {
    id: 'blank',
    icon: 'pen',
    title: 'Write it myself',
    text: 'Start with an empty outline and write it by hand.',
  },
];

/**
 * The three ways to start a campaign story (owner request 2026-11-24): the same cards on New
 * campaign and on a campaign's empty Story page, nowhere else.
 */
export function StoryStartCards({
  onPick,
  busy = null,
}: {
  onPick: (choice: StoryStartChoice) => void;
  /** The card being carried out right now; all cards wait meanwhile. */
  busy?: StoryStartChoice | null;
}) {
  return (
    <div className="story-start story-start-pick">
      {STORY_START_CHOICES.map((c) => (
        <button
          key={c.id}
          type="button"
          className="story-start-card"
          data-testid={`story-start-${c.id}`}
          disabled={busy !== null}
          data-picked={busy === c.id}
          onClick={() => onPick(c.id)}
        >
          <span className="story-start-icon">
            <Icon name={c.icon} />
          </span>
          <strong>{busy === c.id ? 'Starting…' : c.title}</strong>
          <small>{c.text}</small>
        </button>
      ))}
    </div>
  );
}
