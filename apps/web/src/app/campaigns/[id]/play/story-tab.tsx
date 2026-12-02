'use client';

import { Icon } from '../../../../features/ui/icon';
import type { StoryChapter } from '@vtt/shared';
import Link from 'next/link';
import { useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';
import { ChapterView, chapterPartyLevel } from '../../../../features/story/chapter-view';
import { RunEncounterButton } from '../../../../features/story/run-encounter';
import {
  ChapterStartDialog,
  SendToPlayersButton,
  chapterBeats,
  currentChapter,
  useTableStory,
} from '../../../../features/story/table-story';

/**
 * DM-only Story tab on the table: the CURRENT chapter at a glance (goal, what happens,
 * locations with encounters, NPCs, items, secrets) and moving to the next/previous one.
 * The server refuses the story to anyone but the DM side.
 *
 * Owner request 2026-12-02: scenes and battles tick off as they happen (a battle started here
 * ticks itself), read-aloud text can be sent to every player's screen, "What's next?" opens
 * the guide, and moving to the next chapter can show the players a chapter card.
 */
type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

export function StoryTab({
  campaignId,
  active,
  command,
  combatRunning,
  onCombatStarted,
  activeSceneId,
  activate,
  onWhatsNext,
}: {
  campaignId: string;
  active: boolean;
  command: Command;
  combatRunning: boolean;
  onCombatStarted: () => void;
  /** The scene in play at the table (null when none). */
  activeSceneId: string | null;
  /** Put a scene in play for everyone; resolves to a problem message or null. */
  activate: (sceneId: string | null) => Promise<string | null>;
  /** Open the "What's next?" guide. */
  onWhatsNext: () => void;
}) {
  const s = useTableStory(campaignId, active);
  const { story, state } = s;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState<StoryChapter | null>(null);

  const storyHref = `/campaigns/${encodeURIComponent(campaignId)}/story`;
  if (state === 'loading') return <p className="muted small">Loading the story…</p>;
  if (state === 'forbidden') return <p className="muted small">Only the DM can see the story.</p>;
  if (state === 'error') return <p className="alert small">Could not load the story.</p>;
  if (!story) {
    return (
      <div className="stack small">
        <p className="muted">No story yet.</p>
        <Link href={storyHref} className="button-link primary">
          Create the campaign story
        </Link>
      </div>
    );
  }

  const cur = currentChapter(story);
  if (!cur) return null;
  const { chapter: c, index: i } = cur;
  const beats = chapterBeats(c);
  const doneCount = beats.filter((b) => c.done.includes(b.id)).length;
  const next = beats.find((b) => !c.done.includes(b.id));

  // Back a chapter: just switch. Forward: the start dialog (chapter card for the players).
  const back = async () => {
    const target = story.chapters[i - 1];
    if (!target?.id) return;
    setBusy(true);
    setError(await s.setCurrent(target.id));
    setBusy(false);
  };
  const tick = (beatId: string, done: boolean) => {
    if (!c.id) return;
    void s.tick(c.id, beatId, done).then(setError);
  };

  return (
    <section className="story-tab stack small" aria-labelledby="story-tab-heading">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="story-tab-heading" className="small">
          {story.title}
        </h2>
        <Link href={storyHref} className="small">
          Edit story
        </Link>
      </div>
      <div className="row">
        <button
          type="button"
          disabled={busy || i === 0}
          onClick={() => void back()}
          aria-label="Previous chapter"
        >
          <Icon name="chevron-left" />
        </button>
        <strong className="story-tab-chapter">
          {i + 1}/{story.chapters.length} · {c.title}
        </strong>
        <button
          type="button"
          disabled={busy || i === story.chapters.length - 1}
          onClick={() => setStarting(story.chapters[i + 1] ?? null)}
          aria-label="Start the next chapter"
          title="Start the next chapter"
        >
          <Icon name="play" />
        </button>
      </div>
      <div className="story-progress row">
        {beats.length > 0 && (
          <span className="small">
            <strong>
              {doneCount}/{beats.length}
            </strong>{' '}
            done{next ? ` · next: ${next.title}` : ' · chapter complete'}
          </span>
        )}
        <button type="button" className="small" onClick={onWhatsNext}>
          <Icon name="compass" /> What&rsquo;s next?
        </button>
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <ChapterView
        chapter={c}
        recurringNpcs={story.npcs}
        campaignId={campaignId}
        partyLevel={chapterPartyLevel(story, c.id)}
        done={c.done}
        onToggleBeat={tick}
        sendAction={(title, text) => (
          <SendToPlayersButton campaignId={campaignId} title={title} text={text} />
        )}
        encounterAction={(monsters, partyLevel, sceneId, encounterId) => (
          <RunEncounterButton
            monsters={monsters}
            partyLevel={partyLevel}
            command={command}
            combatRunning={combatRunning}
            onStarted={() => {
              // A battle run from the story counts as played.
              if (encounterId && !c.done.includes(encounterId)) tick(encounterId, true);
              onCombatStarted();
            }}
            sceneId={sceneId}
            activeSceneId={activeSceneId}
            activate={activate}
          />
        )}
      />
      {starting && (
        <ChapterStartDialog
          campaignId={campaignId}
          story={s}
          target={starting}
          onClose={() => setStarting(null)}
        />
      )}
    </section>
  );
}
