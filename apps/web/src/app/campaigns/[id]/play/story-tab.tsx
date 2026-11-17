'use client';

import { StoryResponse, type StoryDoc } from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';

/**
 * DM-only Story tab on the table: the CURRENT chapter at a glance (goal, what happens,
 * locations with encounters, NPCs, items, secrets) and moving to the next/previous one.
 * The server refuses the story to anyone but the DM side.
 */
export function StoryTab({ campaignId, active }: { campaignId: string; active: boolean }) {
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
          ◀
        </button>
        <strong className="story-tab-chapter">
          {i + 1}/{story.chapters.length} · {c.title}
        </strong>
        <button
          type="button"
          disabled={busy || i === story.chapters.length - 1}
          onClick={() => void goTo(i + 1)}
        >
          ▶
        </button>
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {c.goal && (
        <p>
          <strong>Goal:</strong> {c.goal}
        </p>
      )}
      {c.hook && (
        <p>
          <strong>Hook:</strong> {c.hook}
        </p>
      )}
      {c.summary && <p className="story-text">{c.summary}</p>}

      {c.scenes.length > 0 && (
        <details className="fold" open>
          <summary>Scenes ({c.scenes.length})</summary>
          <ol className="story-list story-scenes">
            {c.scenes.map((sc) => (
              <li key={sc.id ?? sc.title}>
                <strong>{sc.title}</strong>
                {sc.description && <p className="story-text">{sc.description}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}

      {c.locations.length > 0 && (
        <details className="fold" open>
          <summary>Locations ({c.locations.length})</summary>
          <ul className="plain story-list">
            {c.locations.map((l) => (
              <li key={l.id ?? l.name}>
                <strong>{l.name}</strong>
                {l.description && <p>{l.description}</p>}
                {l.readAloud && <blockquote className="read-aloud">{l.readAloud}</blockquote>}
                {l.dmNotes && <p className="muted">DM: {l.dmNotes}</p>}
                {l.encounters.map((e) => (
                  <p key={e.id ?? e.name} className="story-encounter">
                    ⚔ <strong>{e.name}</strong>
                    {e.monsters ? ` — ${e.monsters}` : ''}
                    {e.difficulty ? ` (${e.difficulty})` : ''}
                    {e.notes ? `. ${e.notes}` : ''}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(c.npcs.length > 0 || story.npcs.length > 0) && (
        <details className="fold">
          <summary>NPCs ({c.npcs.length + story.npcs.length})</summary>
          <ul className="plain story-list">
            {[...c.npcs, ...story.npcs].map((n) => (
              <li key={n.id ?? n.name}>
                <strong>{n.name}</strong>
                {n.role ? ` — ${n.role}` : ''}
                {n.description && <p>{n.description}</p>}
                {n.motive && <p className="muted">Wants: {n.motive}</p>}
                {n.secret && <p className="muted">Secret: {n.secret}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {c.items.length > 0 && (
        <details className="fold">
          <summary>Items ({c.items.length})</summary>
          <ul className="plain story-list">
            {c.items.map((it) => (
              <li key={it.id ?? it.name}>
                <strong>{it.name}</strong>
                {it.required && <span className="chip chip-accent">needed</span>}
                {it.description && <p>{it.description}</p>}
                {it.purpose && <p className="muted">{it.purpose}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {c.secrets.length > 0 && (
        <details className="fold">
          <summary>Secrets &amp; clues ({c.secrets.length})</summary>
          <ul className="plain story-list">
            {c.secrets.map((s) => (
              <li key={s.id ?? s.text}>
                {s.text}
                {s.howToFind && <p className="muted">Found by: {s.howToFind}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(c.outcomes.success || c.outcomes.failure) && (
        <details className="fold">
          <summary>Outcomes</summary>
          {c.outcomes.success && (
            <p>
              <strong>Success:</strong> {c.outcomes.success}
            </p>
          )}
          {c.outcomes.failure && (
            <p>
              <strong>Failure:</strong> {c.outcomes.failure}
            </p>
          )}
        </details>
      )}
    </section>
  );
}
