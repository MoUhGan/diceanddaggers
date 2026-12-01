'use client';

import { Icon } from '../../../../features/ui/icon';
import { StoryResponse, type StoryDoc } from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';
import { ChapterView, chapterPartyLevel } from '../../../../features/story/chapter-view';
import { RunEncounterButton } from '../../../../features/story/run-encounter';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';

/**
 * DM-only Story tab on the table: the CURRENT chapter at a glance (goal, what happens,
 * locations with encounters, NPCs, items, secrets) and moving to the next/previous one.
 * The server refuses the story to anyone but the DM side.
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
}) {
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/story`;
  const [story, setStory] = useState<StoryDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'forbidden' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(url);
      const d = StoryResponse.parse(json).data;
      setStory(d.story);
      setVersion(d.version);
      setState('ready');
    } catch (err) {
      setState(err instanceof GameApiError && err.failure.status === 403 ? 'forbidden' : 'error');
    }
  }, [url]);
  // Load when the tab is opened (and refresh each time it is opened again).
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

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

  const i = Math.max(
    0,
    story.chapters.findIndex((c) => c.id === story.currentChapterId),
  );
  const c = story.chapters[i];
  if (!c) return null;

  const goTo = async (j: number) => {
    const target = story.chapters[j];
    if (!target?.id) return;
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': `"${version}"` },
        body: JSON.stringify({ story: { ...story, currentChapterId: target.id } }),
      });
      const d = StoryResponse.parse(json).data;
      setStory(d.story);
      setVersion(d.version);
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 412) {
        setError('The story changed on the Story page. Reloaded — try again.');
        void load();
      } else setError(describeFailure(err));
    } finally {
      setBusy(false);
    }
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
        <button type="button" disabled={busy || i === 0} onClick={() => void goTo(i - 1)}>
          <Icon name="chevron-left" />
        </button>
        <strong className="story-tab-chapter">
          {i + 1}/{story.chapters.length} · {c.title}
        </strong>
        <button
          type="button"
          disabled={busy || i === story.chapters.length - 1}
          onClick={() => void goTo(i + 1)}
        >
          <Icon name="play" />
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
        encounterAction={(monsters, partyLevel, sceneId) => (
          <RunEncounterButton
            monsters={monsters}
            partyLevel={partyLevel}
            command={command}
            combatRunning={combatRunning}
            onStarted={onCombatStarted}
            sceneId={sceneId}
            activeSceneId={activeSceneId}
            activate={activate}
          />
        )}
      />
    </section>
  );
}
