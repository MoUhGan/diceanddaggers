'use client';

import {
  StoryResponse,
  StoryTransitionResponse,
  chapterPartyLevel,
  type StoryBattleHelp,
  type StoryChapter,
  type StoryDoc,
  type StorySceneHelp,
  type StorySceneKind,
} from '@vtt/shared';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { Icon } from '../ui/icon';
import { DmHelp } from './dm-help';
import { MilestoneButton } from './milestone';
import { SceneKindChip, SceneKindLine } from './scene-kind';

/**
 * The story at the table (owner request 2026-12-02): what the DM needs to move on after a
 * fight. Ticking story beats, sending a chapter title or narration to every screen, starting
 * the next chapter, and the "What's next?" card.
 */

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/** The story for the table: load, tick a beat, make a chapter current. */
export function useTableStory(campaignId: string, active: boolean) {
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/story`;
  const [story, setStory] = useState<StoryDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<LoadState>('loading');

  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(url);
      const d = StoryResponse.parse(json).data;
      setStory(d.story);
      setVersion(d.version);
      setState('ready');
      return d;
    } catch (err) {
      setState(err instanceof GameApiError && err.failure.status === 403 ? 'forbidden' : 'error');
      return null;
    }
  }, [url]);
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  /** Tick a beat done or not. Resolves to a problem message or null. */
  const tick = useCallback(
    async (chapterId: string, beatId: string, done: boolean): Promise<string | null> => {
      // Show it at once; the server answer replaces it.
      setStory((s) =>
        s
          ? {
              ...s,
              chapters: s.chapters.map((c) =>
                c.id === chapterId
                  ? {
                      ...c,
                      done: done
                        ? [...c.done.filter((x) => x !== beatId), beatId]
                        : c.done.filter((x) => x !== beatId),
                    }
                  : c,
              ),
            }
          : s,
      );
      try {
        const { json } = await callGameApi(`${url}/progress`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ chapterId, beatId, done }),
        });
        const d = StoryResponse.parse(json).data;
        setStory(d.story);
        setVersion(d.version);
        return null;
      } catch (err) {
        void load();
        return describeFailure(err);
      }
    },
    [url, load],
  );

  /** Make this chapter the current one. Resolves to a problem message or null. */
  const setCurrent = useCallback(
    async (chapterId: string): Promise<string | null> => {
      let doc = story;
      let v = version;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!doc) return 'There is no story yet.';
        try {
          const { json } = await callGameApi(url, {
            method: 'PUT',
            headers: { 'content-type': 'application/json', 'if-match': `"${v}"` },
            body: JSON.stringify({ story: { ...doc, currentChapterId: chapterId } }),
          });
          const d = StoryResponse.parse(json).data;
          setStory(d.story);
          setVersion(d.version);
          return null;
        } catch (err) {
          // Changed elsewhere (a tick, the Story page): reload and try once more.
          if (err instanceof GameApiError && err.failure.status === 412 && attempt === 0) {
            const fresh = await load();
            doc = fresh?.story ?? null;
            v = fresh?.version ?? 0;
            continue;
          }
          return describeFailure(err);
        }
      }
      return 'The story changed elsewhere. Try again.';
    },
    [story, version, url, load],
  );

  return { story, version, state, load, tick, setCurrent };
}

export type TableStory = ReturnType<typeof useTableStory>;

/** One step of a chapter: a scene (story beat) or a battle at one of its places. */
export type Beat = {
  id: string;
  kind: 'scene' | 'battle';
  /** What the players do in it. */
  play: StorySceneKind;
  title: string;
  text: string;
  /** For a battle: where it happens and that place's map, if built. */
  where?: string;
  sceneId?: string | undefined;
  readAloud?: string;
  help: StorySceneHelp | StoryBattleHelp;
};

/** The chapter's beats in play order: its scenes, then the battles at its places. */
export function chapterBeats(c: StoryChapter): Beat[] {
  const scenes: Beat[] = c.scenes.flatMap((s) =>
    s.id
      ? [
          {
            id: s.id,
            kind: 'scene' as const,
            play: s.kind,
            title: s.title,
            text: s.description,
            help: s.help,
          },
        ]
      : [],
  );
  const battles: Beat[] = c.locations.flatMap((l) =>
    l.encounters.flatMap((e) =>
      e.id && e.monsters.trim()
        ? [
            {
              id: e.id,
              kind: 'battle' as const,
              play: 'fight' as const,
              title: e.name || 'Battle',
              text: e.monsters,
              where: l.name,
              sceneId: l.sceneId,
              readAloud: l.readAloud,
              help: e.help,
            },
          ]
        : [],
    ),
  );
  return [...scenes, ...battles];
}

export function currentChapter(story: StoryDoc): { chapter: StoryChapter; index: number } | null {
  const i = Math.max(
    0,
    story.chapters.findIndex((c) => c.id === story.currentChapterId),
  );
  const chapter = story.chapters[i];
  return chapter ? { chapter, index: i } : null;
}

async function sendCard(
  campaignId: string,
  card: { kind: 'chapter' | 'narration'; title: string; text: string },
): Promise<void> {
  await callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/story/cards`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(card),
  });
}

/**
 * Send narration to every player's screen. The DM sees and edits every word first; with
 * `aiNext`, "Write it for me" drafts a bridge to that next beat (never sent on its own).
 */
export function SendCardDialog({
  campaignId,
  initialTitle = '',
  initialText = '',
  aiNext,
  onClose,
}: {
  campaignId: string;
  initialTitle?: string;
  initialText?: string;
  /** Where the story goes next, for the AI draft. */
  aiNext?: string | undefined;
  onClose: (sent: boolean) => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [text, setText] = useState(initialText);
  const [happened, setHappened] = useState('');
  const [busy, setBusy] = useState<'send' | 'ai' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const draft = async () => {
    if (!aiNext) return;
    setBusy('ai');
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/story/transition`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ happened, next: aiNext.slice(0, 3000) }),
        },
      );
      setText(StoryTransitionResponse.parse(json).data.text);
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };
  const send = async () => {
    setBusy('send');
    setError(null);
    try {
      await sendCard(campaignId, { kind: 'narration', title: title.trim(), text: text.trim() });
      onClose(true);
    } catch (err) {
      setError(describeFailure(err));
      setBusy(null);
    }
  };

  return (
    <div className="notice-backdrop" onClick={() => onClose(false)}>
      <div
        className="story-send"
        role="dialog"
        aria-modal="true"
        aria-labelledby="story-send-h"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="story-send-h">
          <Icon name="scroll" /> Send to the players
        </h2>
        <p className="small muted">
          This shows in the middle of every player&rsquo;s screen until they press Continue. Only
          what you write here is sent.
        </p>
        <label className="stack-tight small">
          Title (optional)
          <input
            value={title}
            maxLength={160}
            placeholder="The story continues"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {aiNext && (
          <div className="story-send-ai">
            <label className="stack-tight small">
              What just happened? (for the AI, optional)
              <input
                value={happened}
                maxLength={1000}
                placeholder="Wren struck the last bandit down; they found a silver key"
                onChange={(e) => setHappened(e.target.value)}
              />
            </label>
            <button type="button" disabled={busy !== null} onClick={() => void draft()}>
              <Icon name="sparkles" /> {busy === 'ai' ? 'Writing…' : 'Write it for me'}
            </button>
          </div>
        )}
        <label className="stack-tight small">
          What they see
          <textarea
            rows={6}
            value={text}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            placeholder="You step over the fallen bandits…"
          />
        </label>
        {error && (
          <p role="alert" className="alert small">
            {error}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={busy !== null || (!title.trim() && !text.trim())}
            onClick={() => void send()}
          >
            <Icon name="megaphone" /> {busy === 'send' ? 'Sending…' : 'Send to players'}
          </button>
          <button type="button" onClick={() => onClose(false)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** A small "Send to players" button beside read-aloud text. */
export function SendToPlayersButton({
  campaignId,
  title,
  text,
}: {
  campaignId: string;
  title?: string;
  text: string;
}) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <>
      <button
        type="button"
        className="link-button small story-send-btn"
        title="Show this on every player's screen (you can edit it first)"
        onClick={() => setOpen(true)}
      >
        <Icon name="megaphone" /> {sent ? 'Sent ✓' : 'Send to players'}
      </button>
      {open && (
        <SendCardDialog
          campaignId={campaignId}
          initialTitle={title ?? ''}
          initialText={text}
          onClose={(ok) => {
            setOpen(false);
            if (ok) setSent(true);
          }}
        />
      )}
    </>
  );
}

/**
 * Start a chapter: make it current and (unless the DM unticks it) show every player a
 * "A new chapter begins" card with its title and an opening the DM can edit.
 */
export function ChapterStartDialog({
  campaignId,
  story,
  target,
  onClose,
}: {
  campaignId: string;
  story: TableStory;
  target: StoryChapter;
  onClose: (started: boolean) => void;
}) {
  const doc = story.story;
  const n = doc ? doc.chapters.findIndex((c) => c.id === target.id) + 1 : 0;
  const [title, setTitle] = useState(`Chapter ${n} · ${target.title}`);
  const [text, setText] = useState(target.hook);
  const [show, setShow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    if (!target.id) return;
    setBusy(true);
    setError(null);
    const problem = await story.setCurrent(target.id);
    if (problem) {
      setError(problem);
      setBusy(false);
      return;
    }
    if (show) {
      try {
        await sendCard(campaignId, { kind: 'chapter', title: title.trim(), text: text.trim() });
      } catch (err) {
        setError(`The chapter started, but the card was not sent: ${describeFailure(err)}`);
        setBusy(false);
        return;
      }
    }
    onClose(true);
  };

  return (
    <div className="notice-backdrop" onClick={() => onClose(false)}>
      <div
        className="story-send"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chapter-start-h"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="chapter-start-h">
          <Icon name="book" /> Start chapter {n}
        </h2>
        {target.goal && (
          <p className="small">
            <strong>Goal:</strong> {target.goal}
          </p>
        )}
        <label className="row small">
          <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Show the players a chapter card
        </label>
        {show && (
          <>
            <label className="stack-tight small">
              Title they see
              <input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="stack-tight small">
              Opening they see (the chapter&rsquo;s hook; edit out anything secret)
              <textarea
                rows={5}
                value={text}
                maxLength={4000}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="alert small">
            {error}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={busy || (show && !title.trim() && !text.trim())}
            onClick={() => void start()}
          >
            <Icon name="play" /> {busy ? 'Starting…' : show ? 'Start and show players' : 'Start'}
          </button>
          <button type="button" onClick={() => onClose(false)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * "What's next?" (owner request 2026-12-02): opens for the DM when a fight is closed, and from
 * the Story tab. Ticks the chapter's beats, points at the next one (with its map), offers the
 * chapter's success text and a written bridge to send to the players, and, when the chapter
 * is done, the milestone and the next chapter.
 */
export function WhatsNext({
  campaignId,
  onClose,
  activeSceneId,
  activate,
  fightEnded = false,
}: {
  campaignId: string;
  onClose: () => void;
  activeSceneId: string | null;
  activate: (sceneId: string | null) => Promise<string | null>;
  /** Opened because a fight was just closed (the wording says so). */
  fightEnded?: boolean;
}) {
  const s = useTableStory(campaignId, true);
  const [send, setSend] = useState<{ title: string; text: string; ai?: string } | null>(null);
  const [starting, setStarting] = useState<StoryChapter | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !send && !starting) onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose, send, starting]);

  let body: ReactNode;
  if (s.state === 'loading') body = <p className="muted small">Loading the story…</p>;
  else if (s.state === 'forbidden') body = <p className="muted small">Only the DM can see it.</p>;
  else if (s.state === 'error') body = <p className="alert small">Could not load the story.</p>;
  else if (!s.story) {
    body = (
      <p className="muted small">
        No story yet. Write one on the Story page to get a guide for what comes next.
      </p>
    );
  } else {
    const cur = currentChapter(s.story);
    if (!cur) return null;
    const { chapter: c, index } = cur;
    const beats = chapterBeats(c);
    const done = new Set(c.done);
    const next = beats.find((b) => !done.has(b.id));
    const left = beats.filter((b) => !done.has(b.id)).length;
    const after = s.story.chapters[index + 1];
    const level = chapterPartyLevel(s.story, c.id);
    const nextText = next
      ? [next.title, next.where ? `at ${next.where}` : '', next.readAloud || next.text]
          .filter(Boolean)
          .join('. ')
      : after
        ? `A new chapter: ${after.title}. ${after.hook}`
        : '';
    const goMap = async (sceneId: string) => {
      setBusy(true);
      setProblem(await activate(sceneId));
      setBusy(false);
    };

    body = (
      <>
        <p className="whats-next-chapter">
          Chapter {index + 1} of {s.story.chapters.length} · <strong>{c.title}</strong>
          {beats.length > 0 && (
            <span className="muted">
              {' '}
              · {beats.length - left} of {beats.length} done
            </span>
          )}
        </p>
        {beats.length > 0 ? (
          <ul className="plain whats-next-beats">
            {beats.map((b) => (
              <li
                key={b.id}
                className={`${done.has(b.id) ? 'is-done' : ''}${b === next ? ' is-next' : ''}`}
              >
                <label className="row">
                  <input
                    type="checkbox"
                    checked={done.has(b.id)}
                    onChange={(e) => {
                      if (!c.id) return;
                      void s.tick(c.id, b.id, e.target.checked).then(setProblem);
                    }}
                  />
                  <Icon name={b.kind === 'battle' ? 'swords' : 'clapperboard'} />
                  <span>
                    {b.title}
                    {b.where && <span className="muted"> · {b.where}</span>}
                  </span>
                  <SceneKindChip kind={b.play} />
                  {b === next && <span className="chip chip-accent">next</span>}
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">This chapter has no scenes or battles to tick off.</p>
        )}

        {next && (
          <section className="whats-next-up" aria-label="Up next">
            <p className="story-card-tag">
              <Icon name="compass" /> Up next: {next.title}
            </p>
            <SceneKindLine kind={next.play} />
            {next.kind === 'scene' && next.text && <p className="story-text">{next.text}</p>}
            {next.kind === 'battle' && (
              <p className="small">
                {next.text}
                {next.where ? ` at ${next.where}` : ''}. Run it from the Story tab.
              </p>
            )}
            {next.readAloud && <blockquote className="read-aloud">{next.readAloud}</blockquote>}
            <DmHelp key={next.id} help={next.help} />
            <div className="row">
              {next.sceneId && next.sceneId !== activeSceneId && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => next.sceneId && void goMap(next.sceneId)}
                >
                  <Icon name="map" /> Go to {next.where ?? 'its map'}
                </button>
              )}
              {next.readAloud && (
                <button
                  type="button"
                  onClick={() => setSend({ title: next.where ?? '', text: next.readAloud ?? '' })}
                >
                  <Icon name="megaphone" /> Read it to the players
                </button>
              )}
            </div>
          </section>
        )}

        {!next && (
          <section className="whats-next-up" aria-label="Chapter complete">
            <p className="story-card-tag">
              <Icon name="trophy" /> Chapter complete
            </p>
            {c.outcomes.success && <p className="story-text">{c.outcomes.success}</p>}
            {c.milestoneLevel && (
              <p className="small">
                Milestone: the party reaches level {c.milestoneLevel}.{' '}
                <MilestoneButton campaignId={campaignId} level={c.milestoneLevel} />
              </p>
            )}
            {after ? (
              <button type="button" className="primary" onClick={() => setStarting(after)}>
                <Icon name="play" /> Start chapter {index + 2}: {after.title}
              </button>
            ) : (
              <p className="small">This was the last chapter. The tale is told!</p>
            )}
          </section>
        )}

        <div className="row whats-next-send">
          {c.outcomes.success && (
            <button
              type="button"
              onClick={() => setSend({ title: 'Victory', text: c.outcomes.success })}
            >
              <Icon name="megaphone" /> Send the victory text
            </button>
          )}
          {nextText && (
            <button
              type="button"
              onClick={() => setSend({ title: '', text: '', ai: nextText })}
              title="Write a few sentences that carry the party to what comes next"
            >
              <Icon name="sparkles" /> Write a transition
            </button>
          )}
          <button type="button" onClick={() => setSend({ title: '', text: '' })}>
            <Icon name="scroll" /> Send narration…
          </button>
        </div>
        <p className="muted small">
          Party level for this chapter: {level}. Give loot from the magic items list on the Story
          tab.
        </p>
      </>
    );
  }

  return (
    <>
      <div className="notice-backdrop" onClick={onClose}>
        <div
          className="whats-next"
          role="dialog"
          aria-modal="true"
          aria-labelledby="whats-next-h"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 id="whats-next-h">
            <Icon name="compass" /> What&rsquo;s next?
          </h2>
          {fightEnded && <p className="small muted">The fight is over. Where does the story go?</p>}
          {body}
          {problem && (
            <p role="alert" className="alert small">
              {problem}
            </p>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
      {send && (
        <SendCardDialog
          campaignId={campaignId}
          initialTitle={send.title}
          initialText={send.text}
          aiNext={send.ai}
          onClose={() => setSend(null)}
        />
      )}
      {starting && (
        <ChapterStartDialog
          campaignId={campaignId}
          story={s}
          target={starting}
          onClose={(ok) => {
            setStarting(null);
            if (ok) void s.load();
          }}
        />
      )}
    </>
  );
}
