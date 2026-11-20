'use client';

import {
  STORY_TEMPLATE,
  StoryResponse,
  parseStoryFile,
  type StoryChapter,
  type StoryDoc,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChapterView } from '../../../../features/story/chapter-view';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';
import { Popup } from '../../../../features/ui/popup';
import { SlidingPill } from '../../../../features/ui/sliding-pill';

/**
 * The DM's campaign story (owner request 2026-11-17): overview + chapters (phases), each with
 * locations, encounters, NPCs, items and secrets. Download a template to fill in (or hand to
 * an AI chat), upload the result, edit here, and see the current chapter on the play page.
 * DM-only: the server refuses everyone else.
 */

type Load =
  | { kind: 'loading' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready' };

const newId = () => crypto.randomUUID().slice(0, 8);

function blankChapter(n: number): StoryChapter {
  return {
    id: newId(),
    title: `Chapter ${n}`,
    summary: '',
    goal: '',
    hook: '',
    milestoneLevel: null,
    scenes: [],
    locations: [],
    npcs: [],
    items: [],
    secrets: [],
    outcomes: { success: '', failure: '' },
  };
}

function blankStory(): StoryDoc {
  const first = blankChapter(1);
  return {
    schemaVersion: 1,
    title: 'Untitled campaign',
    theme: '',
    tone: '',
    premise: '',
    playerIntro: '',
    levelRange: '1-5',
    npcs: [],
    chapters: [first],
    currentChapterId: first.id ?? null,
    notes: '',
  };
}

function download(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'story';

export type AiStart = { theme: string; tone: string; chapters: number } | null;

export function StoryEditor({
  campaignId,
  aiStart = null,
}: {
  campaignId: string;
  /** From Create Campaign: pre-fill the AI form and start writing at once. */
  aiStart?: AiStart;
}) {
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/story`;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [story, setStory] = useState<StoryDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<StoryDoc | null>(null);
  const [expanding, setExpanding] = useState<StoryChapter | null>(null);
  const [expanded, setExpanded] = useState<StoryChapter | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Files and AI open as pop-ups (owner request 2026-11-20); AI starts open from Create Campaign. */
  const [popup, setPopup] = useState<'files' | 'ai' | null>(aiStart ? 'ai' : null);

  const reload = useCallback(async () => {
    try {
      const { json } = await callGameApi(url);
      const d = StoryResponse.parse(json).data;
      setStory(d.story);
      setVersion(d.version);
      setDirty(false);
      setLoad({ kind: 'ready' });
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 403) setLoad({ kind: 'forbidden' });
      else setLoad({ kind: 'error', message: describeFailure(err) });
    }
  }, [url]);
  useEffect(() => {
    void reload();
  }, [reload]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const change = (next: StoryDoc) => {
    setStory(next);
    setDirty(true);
  };

  const save = async (doc: StoryDoc | null = story) => {
    if (!doc) return;
    setSaving(true);
    setNotice(null);
    try {
      const { json } = await callGameApi(url, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': `"${version}"` },
        body: JSON.stringify({ story: doc }),
      });
      const d = StoryResponse.parse(json).data;
      setStory(d.story);
      setVersion(d.version);
      setDirty(false);
      setPreview(null);
      setNotice({ ok: true, text: 'Story saved.' });
    } catch (err) {
      setNotice({
        ok: false,
        text:
          err instanceof GameApiError && err.failure.status === 412
            ? 'The story was changed elsewhere. Reload the page to get the latest version.'
            : describeFailure(err),
      });
    } finally {
      setSaving(false);
    }
  };

  // AI: a detailed version of one saved chapter, shown as a preview before replacing it.
  const expandChapter = async (chapterId: string) => {
    setNotice(null);
    setExpanded(null);
    if (dirty) {
      setNotice({
        ok: false,
        text: 'Save your changes first — the AI works from the saved story.',
      });
      return;
    }
    const target = story?.chapters.find((c) => c.id === chapterId) ?? null;
    setExpanding(target);
    try {
      const { json } = await callGameApi(`${url}/expand`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chapterId }),
      });
      setExpanded((json as { data: { chapter: StoryChapter } }).data.chapter);
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
    } finally {
      setExpanding(null);
    }
  };

  const back = (
    <nav aria-label="Breadcrumb" className="breadcrumbs">
      <Link href={`/campaigns/${encodeURIComponent(campaignId)}`}>Campaign</Link>
    </nav>
  );
  if (load.kind === 'loading') return <p className="muted">Loading the story…</p>;
  if (load.kind === 'forbidden') {
    return (
      <div>
        {back}
        <h1>Story</h1>
        <p>Only the DM can see the campaign story.</p>
      </div>
    );
  }
  if (load.kind === 'error') {
    return (
      <div>
        {back}
        <p role="alert" className="alert">
          {load.message}
        </p>
      </div>
    );
  }

  const onFile = async (file: File) => {
    setNotice(null);
    if (file.size > 1024 * 1024) {
      setNotice({ ok: false, text: 'That file is too large for a story (1 MB max).' });
      return;
    }
    const r = parseStoryFile(await file.text());
    if (!r.ok) setNotice({ ok: false, text: r.message });
    else setPreview(r.story);
    if (fileRef.current) fileRef.current.value = '';
  };

  const fileTools = (
    <div className="stack">
      <h2>📁 Story files</h2>
      <div className="row">
        <button type="button" onClick={() => download('story-template.json', STORY_TEMPLATE)}>
          ⬇ Download template
        </button>
        <label className="button-link" style={{ position: 'relative', cursor: 'pointer' }}>
          ⬆ Upload story file
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json,.txt"
            data-testid="story-upload"
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setPopup(null);
                void onFile(f);
              }
            }}
          />
        </label>
        {story && (
          <button type="button" onClick={() => download(`${slug(story.title)}.json`, story)}>
            ⬇ Download my story
          </button>
        )}
      </div>
      <p className="small muted">
        Tip: download the template, give it to ChatGPT with your idea (for example “a steampunk
        pirate campaign, swashbuckling tone, 4 chapters, levels 1–5”), save its answer as a .json
        file and upload it here.
      </p>
    </div>
  );

  // A writing workspace on one screen (owner request 2026-11-20): actions in the top strip,
  // the outline on the left, the open part in the middle, files / AI / previews in pop-ups.
  return (
    <div className="home-dash story-dash">
      <header className="home-top">
        <div className="home-top-title">
          <h1>{story ? story.title || 'Untitled story' : 'Campaign story'}</h1>
          {story && (
            <span className={`chip ${dirty ? 'chip-accent' : 'chip-muted'}`} role="status">
              {dirty ? 'Unsaved changes' : 'Saved'}
            </span>
          )}
          <span className="chip chip-muted">DM only</span>
        </div>
        <div className="home-top-actions">
          <button type="button" onClick={() => setPopup('ai')}>
            ✨ Create with AI
          </button>
          <button type="button" onClick={() => setPopup('files')}>
            📁 Files
          </button>
          {story && (
            <button
              type="button"
              className="primary"
              disabled={!dirty || saving}
              onClick={() => void save()}
              data-testid="story-save"
            >
              {saving ? 'Saving…' : '💾 Save'}
            </button>
          )}
        </div>
      </header>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}
      {expanding && (
        <p className="notice" role="status">
          ✨ Writing a detailed version of “{expanding.title}”… this usually takes a minute or two.
        </p>
      )}

      {!story ? (
        <div className="story-start">
          <button type="button" className="story-start-card" onClick={() => setPopup('ai')}>
            <span className="story-start-icon">✨</span>
            <strong>Create with AI</strong>
            <small>Give a theme and a tone; get a full first draft to review.</small>
          </button>
          <button type="button" className="story-start-card" onClick={() => setPopup('files')}>
            <span className="story-start-icon">📁</span>
            <strong>Upload a story file</strong>
            <small>Fill in the template yourself or with any AI chat.</small>
          </button>
          <button type="button" className="story-start-card" onClick={() => change(blankStory())}>
            <span className="story-start-icon">✎</span>
            <strong>Start a blank story</strong>
            <small>An empty outline to write by hand.</small>
          </button>
        </div>
      ) : (
        <StoryBody
          campaignId={campaignId}
          story={story}
          onChange={change}
          onExpand={(id) => void expandChapter(id)}
        />
      )}

      {popup === 'files' && (
        <Popup label="Story files" onClose={() => setPopup(null)}>
          {fileTools}
        </Popup>
      )}
      {/* Kept mounted while hidden, so a draft that is still being written is not lost. */}
      <div hidden={popup !== 'ai'}>
        <Popup label="Create a story with AI" onClose={() => setPopup(null)}>
          <AiCreate
            campaignId={campaignId}
            onDraft={(d) => {
              setPopup(null);
              setPreview(d);
            }}
            open
            start={aiStart}
          />
        </Popup>
      </div>
      {preview && (
        <Popup label="Story preview" wide onClose={() => setPreview(null)}>
          <div className="stack story-preview" data-testid="story-preview">
            <h2>{preview.title}</h2>
            <p className="small muted">
              {preview.chapters.length} chapter{preview.chapters.length === 1 ? '' : 's'}
              {preview.theme ? ` · ${preview.theme}` : ''}
              {preview.tone ? ` · ${preview.tone}` : ''}
            </p>
            {preview.premise && <p className="story-text small">{preview.premise}</p>}
            <div className="stack">
              {preview.chapters.map((c, i) => (
                <details key={c.id ?? i} className="fold story-chapter-preview">
                  <summary>
                    <strong>{c.title}</strong>
                    <span className="fold-badge">
                      {c.scenes.length} scenes · {c.locations.length} places · {c.npcs.length} NPCs
                    </span>
                  </summary>
                  <div className="fold-body">
                    <ChapterView chapter={c} />
                  </div>
                </details>
              ))}
            </div>
            {story && <p className="small alert">Using it replaces your current story.</p>}
            <div className="row">
              <button type="button" className="primary" onClick={() => void save(preview)}>
                Use this story
              </button>
              <button type="button" onClick={() => setPreview(null)}>
                Cancel
              </button>
            </div>
          </div>
        </Popup>
      )}
      {expanded && story && (
        <Popup label="Detailed chapter draft" wide onClose={() => setExpanded(null)}>
          <div className="stack story-preview" data-testid="chapter-preview">
            <h2>✨ Detailed draft: {expanded.title}</h2>
            <p className="small muted">
              {expanded.scenes.length} scenes · {expanded.locations.length} locations ·{' '}
              {expanded.npcs.length} NPCs · {expanded.items.length} items ·{' '}
              {expanded.secrets.length} secrets
            </p>
            <ChapterView chapter={expanded} />
            <div className="row">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  change({
                    ...story,
                    chapters: story.chapters.map((x) => (x.id === expanded.id ? expanded : x)),
                  });
                  setExpanded(null);
                  setNotice({ ok: true, text: 'Chapter replaced — review it, then Save.' });
                }}
              >
                Replace this chapter
              </button>
              <button type="button" onClick={() => setExpanded(null)}>
                Cancel
              </button>
            </div>
          </div>
        </Popup>
      )}
    </div>
  );
}

/** "Create with AI": the DM's theme and tone → a draft shown in the preview (never auto-saved). */
function AiCreate({
  campaignId,
  onDraft,
  open,
  start,
}: {
  campaignId: string;
  onDraft: (s: StoryDoc) => void;
  open: boolean;
  start: AiStart;
}) {
  const [theme, setTheme] = useState(start?.theme ?? '');
  const [tone, setTone] = useState(start?.tone ?? '');
  const [chapters, setChapters] = useState(start?.chapters ?? 4);
  const [levelRange, setLevelRange] = useState('1-5');
  const [players, setPlayers] = useState(4);
  const [ideas, setIdeas] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/story/generate`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ theme, tone, chapters, levelRange, players, ideas }),
        },
      );
      const r = parseStoryFile(JSON.stringify((json as { data: { draft: unknown } }).data.draft));
      if (r.ok) {
        onDraft(r.story);
      } else setError(r.message);
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(false);
    }
  };

  // Started from Create Campaign: run once, and drop the request from the address bar so a
  // refresh does not start another draft.
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current) return;
    started.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    void run();
  }, [start]);

  return (
    <section className="story-ai" data-open={open} data-testid="story-ai">
      <h2>✨ Create a story with AI</h2>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (theme.trim().length >= 2) void run();
        }}
      >
        <div className="field-row">
          <Text label="Theme" value={theme} onChange={setTheme} max={200} />
          <Text label="Tone" value={tone} onChange={setTone} max={400} />
        </div>
        <p className="small muted">
          For example — Theme: “Steampunk pirates”. Tone: “swashbuckling, hopeful, a little spooky”.
        </p>
        <div className="field-row">
          <label className="field">
            <span>Chapters</span>
            <input
              type="number"
              min={1}
              max={8}
              value={chapters}
              onChange={(e) => setChapters(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
            />
          </label>
          <Text label="Levels" value={levelRange} onChange={setLevelRange} max={40} />
          <label className="field">
            <span>Players</span>
            <input
              type="number"
              min={1}
              max={8}
              value={players}
              onChange={(e) => setPlayers(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
            />
          </label>
        </div>
        <Text
          label="Your ideas (optional)"
          value={ideas}
          onChange={setIdeas}
          multiline
          max={2000}
        />
        <div className="row">
          <button
            type="submit"
            className="primary"
            disabled={busy || theme.trim().length < 2}
            data-testid="story-ai-create"
          >
            {busy ? 'Writing your story…' : 'Create with AI'}
          </button>
        </div>
        {busy && (
          <p className="small muted" role="status">
            The AI is writing a first draft — this usually takes about a minute. You can review it
            before anything is saved.
          </p>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        <p className="small muted">
          Only your theme, tone and ideas are sent to the AI service — nothing about your players.
          The draft is yours to edit; nothing is shared with players.
        </p>
      </form>
    </section>
  );
}

// ---- editing ---------------------------------------------------------------------------

function Text({
  label,
  value,
  onChange,
  multiline,
  max,
  dm = false,
}: {
  /** A DM-only field: shown in the red DM-note style. */
  dm?: boolean;
  label: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  max?: number;
}) {
  return (
    <label className={`field${dm ? ' dm-field' : ''}`}>
      <span>
        {dm && <span className="dm-field-tag">DM only</span>}
        {label}
      </span>
      {multiline ? (
        <textarea
          value={value}
          rows={3}
          maxLength={max ?? 6000}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input value={value} maxLength={max ?? 200} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

function StoryBody({
  campaignId,
  story,
  onChange,
  onExpand,
}: {
  campaignId: string;
  story: StoryDoc;
  onChange: (s: StoryDoc) => void;
  /** Ask the AI for a detailed version of this chapter. */
  onExpand: (chapterId: string) => void;
}) {
  const set = (patch: Partial<StoryDoc>) => onChange({ ...story, ...patch });
  /** Which part is open: 'overview', 'npcs', 'notes' or a chapter id. Starts on the current chapter. */
  const [open, setOpen] = useState<string>(story.currentChapterId ?? 'overview');
  // Chapters open as a readable view; Edit switches one to the form.
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const toggleEdit = (id: string) =>
    setEditing((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const setChapter = (i: number, c: StoryChapter) =>
    set({ chapters: story.chapters.map((x, j) => (j === i ? c : x)) });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= story.chapters.length) return;
    const next = [...story.chapters];
    [next[i], next[j]] = [next[j] as StoryChapter, next[i] as StoryChapter];
    set({ chapters: next });
  };

  const chapterAt = story.chapters.findIndex((x) => x.id === open);
  const chapter = chapterAt >= 0 ? story.chapters[chapterAt] : undefined;
  const pick = (key: string) => setOpen(key);

  return (
    <div className="story-work">
      <nav className="story-outline dash-panel" aria-label="Story outline">
        <h2 className="dash-panel-title">📖 Outline</h2>
        <div className="dash-panel-body">
          <div className="story-outline-list">
            <SlidingPill />
            <button
              type="button"
              aria-current={open === 'overview' ? 'page' : undefined}
              onClick={() => pick('overview')}
            >
              🧭 Overview
            </button>
            <span className="story-outline-heading">Chapters</span>
            {story.chapters.map((c, i) => (
              <button
                key={c.id ?? i}
                type="button"
                aria-current={open === c.id ? 'page' : undefined}
                onClick={() => c.id && pick(c.id)}
              >
                <span className="story-outline-num">{i + 1}</span>
                <span className="story-outline-name">{c.title || 'Untitled chapter'}</span>
                {c.id === story.currentChapterId && (
                  <span className="story-outline-now" title="The current chapter">
                    ★
                  </span>
                )}
              </button>
            ))}
            <span className="story-outline-heading">More</span>
            <button
              type="button"
              aria-current={open === 'npcs' ? 'page' : undefined}
              onClick={() => pick('npcs')}
            >
              🎭 Recurring NPCs
              <span className="fold-badge">{story.npcs.length}</span>
            </button>
            <button
              type="button"
              aria-current={open === 'notes' ? 'page' : undefined}
              onClick={() => pick('notes')}
            >
              📝 DM notes
            </button>
          </div>
          <button
            type="button"
            className="story-add-chapter"
            disabled={story.chapters.length >= 15}
            onClick={() => {
              const next = blankChapter(story.chapters.length + 1);
              set({ chapters: [...story.chapters, next] });
              if (next.id) {
                pick(next.id);
                setEditing((cur) => new Set(cur).add(next.id as string));
              }
            }}
          >
            ✚ Add chapter
          </button>
        </div>
      </nav>

      <section className="story-main dash-panel" aria-label="Story part">
        {open === 'overview' && (
          <>
            <h2 id="overview-heading" className="dash-panel-title">
              🧭 Overview
            </h2>
            <div className="dash-panel-body stack">
              <div className="field-row">
                <Text
                  label="Title"
                  value={story.title}
                  onChange={(v) => set({ title: v })}
                  max={160}
                />
                <Text
                  label="Levels"
                  value={story.levelRange}
                  onChange={(v) => set({ levelRange: v })}
                  max={40}
                />
              </div>
              <div className="field-row">
                <Text label="Theme" value={story.theme} onChange={(v) => set({ theme: v })} />
                <Text
                  label="Tone"
                  value={story.tone}
                  onChange={(v) => set({ tone: v })}
                  max={400}
                />
              </div>
              <Text
                label="Premise"
                dm
                value={story.premise}
                onChange={(v) => set({ premise: v })}
                multiline
              />
              <Text
                label="Read to the players at the start"
                value={story.playerIntro}
                onChange={(v) => set({ playerIntro: v })}
                multiline
              />
            </div>
          </>
        )}
        {chapter && (
          <>
            <div className="dash-panel-title story-chapter-head">
              <span>
                Chapter {chapterAt + 1}
                {chapter.id === story.currentChapterId && (
                  <span className="chip chip-accent">★ Current</span>
                )}
              </span>
              <span className="story-chapter-tools">
                <button
                  type="button"
                  disabled={chapter.id === story.currentChapterId}
                  onClick={() => set({ currentChapterId: chapter.id ?? null })}
                >
                  ★ Set as current
                </button>
                <button
                  type="button"
                  aria-pressed={!!chapter.id && editing.has(chapter.id)}
                  onClick={() => chapter.id && toggleEdit(chapter.id)}
                >
                  {chapter.id && editing.has(chapter.id) ? '✓ Done editing' : '✏️ Edit'}
                </button>
                <button type="button" onClick={() => chapter.id && onExpand(chapter.id)}>
                  ✨ Expand with AI
                </button>
                <button
                  type="button"
                  title="Move up"
                  aria-label="Move up"
                  disabled={chapterAt === 0}
                  onClick={() => move(chapterAt, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  title="Move down"
                  aria-label="Move down"
                  disabled={chapterAt === story.chapters.length - 1}
                  onClick={() => move(chapterAt, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={story.chapters.length <= 1}
                  onClick={() => {
                    if (!window.confirm(`Delete “${chapter.title}”?`)) return;
                    const chapters = story.chapters.filter((_, j) => j !== chapterAt);
                    set({
                      chapters,
                      currentChapterId:
                        story.currentChapterId === chapter.id
                          ? (chapters[0]?.id ?? null)
                          : story.currentChapterId,
                    });
                    pick('overview');
                  }}
                >
                  🗑
                </button>
              </span>
            </div>
            <div className="dash-panel-body">
              <h2 className="story-chapter-title">{chapter.title}</h2>
              <p className="small muted">
                {chapter.scenes.length} scenes · {chapter.locations.length} locations ·{' '}
                {chapter.npcs.length} NPCs · {chapter.items.length} items
              </p>
              {chapter.id && editing.has(chapter.id) ? (
                <ChapterEditor chapter={chapter} onChange={(next) => setChapter(chapterAt, next)} />
              ) : (
                <ChapterView chapter={chapter} campaignId={campaignId} />
              )}
            </div>
          </>
        )}
        {open === 'npcs' && (
          <>
            <h2 id="npcs-heading" className="dash-panel-title">
              🎭 Recurring NPCs
            </h2>
            <div className="dash-panel-body stack">
              <NpcList list={story.npcs} onChange={(npcs) => set({ npcs })} />
            </div>
          </>
        )}
        {open === 'notes' && (
          <>
            <h2 className="dash-panel-title">📝 DM notes</h2>
            <div className="dash-panel-body stack">
              <Text
                label="DM notes"
                dm
                value={story.notes}
                onChange={(v) => set({ notes: v })}
                multiline
              />
              <p className="small muted">The whole story is visible to the DM only.</p>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function ChapterEditor({
  chapter: c,
  onChange,
}: {
  chapter: StoryChapter;
  onChange: (c: StoryChapter) => void;
}) {
  const set = (patch: Partial<StoryChapter>) => onChange({ ...c, ...patch });
  return (
    <>
      <Text label="Chapter title" value={c.title} onChange={(v) => set({ title: v })} max={160} />
      <label className="field">
        <span>Milestone: the party reaches level … when this chapter ends (optional)</span>
        <input
          type="number"
          min={2}
          max={20}
          value={c.milestoneLevel ?? ''}
          style={{ width: '6rem' }}
          onChange={(e) =>
            set({
              milestoneLevel:
                e.target.value === ''
                  ? null
                  : Math.max(2, Math.min(20, Math.trunc(Number(e.target.value)) || 2)),
            })
          }
        />
      </label>
      <div className="field-row">
        <Text label="Goal" value={c.goal} onChange={(v) => set({ goal: v })} max={1000} />
        <Text label="Hook" value={c.hook} onChange={(v) => set({ hook: v })} max={2000} />
      </div>
      <Text
        label="What happens"
        value={c.summary}
        onChange={(v) => set({ summary: v })}
        multiline
      />
      <h3 className="small">Scenes (in play order)</h3>
      <Rows
        items={c.scenes}
        onChange={(scenes) => set({ scenes })}
        blank={() => ({ id: newId(), title: 'New scene', description: '' })}
        addLabel="+ Scene"
        render={(sc, put) => (
          <>
            <Text
              label="Scene"
              value={sc.title}
              onChange={(v) => put({ ...sc, title: v })}
              max={160}
            />
            <Text
              label="What happens"
              value={sc.description}
              onChange={(v) => put({ ...sc, description: v })}
              multiline
            />
          </>
        )}
      />
      <div className="field-row">
        <Text
          label="If they succeed"
          value={c.outcomes.success}
          onChange={(v) => set({ outcomes: { ...c.outcomes, success: v } })}
          multiline
        />
        <Text
          label="If they fail"
          value={c.outcomes.failure}
          onChange={(v) => set({ outcomes: { ...c.outcomes, failure: v } })}
          multiline
        />
      </div>

      <h3 className="small">Locations</h3>
      <Rows
        items={c.locations}
        onChange={(locations) => set({ locations })}
        blank={() => ({
          id: newId(),
          name: 'New location',
          description: '',
          readAloud: '',
          dmNotes: '',
          encounters: [],
        })}
        addLabel="+ Location"
        render={(l, put) => (
          <>
            <Text label="Name" value={l.name} onChange={(v) => put({ ...l, name: v })} max={120} />
            <Text
              label="Description"
              value={l.description}
              onChange={(v) => put({ ...l, description: v })}
              multiline
            />
            <Text
              label="Read aloud to the players"
              value={l.readAloud}
              onChange={(v) => put({ ...l, readAloud: v })}
              multiline
            />
            <Text
              label="DM notes"
              dm
              value={l.dmNotes}
              onChange={(v) => put({ ...l, dmNotes: v })}
              multiline
            />
            <p className="small">
              <strong>Encounters</strong>
            </p>
            <Rows
              items={l.encounters}
              onChange={(encounters) => put({ ...l, encounters })}
              blank={() => ({
                id: newId(),
                name: 'New encounter',
                monsters: '',
                difficulty: '',
                notes: '',
              })}
              addLabel="+ Encounter"
              render={(e, putE) => (
                <>
                  <div className="field-row">
                    <Text
                      label="Name"
                      value={e.name}
                      onChange={(v) => putE({ ...e, name: v })}
                      max={120}
                    />
                    <Text
                      label="Difficulty"
                      value={e.difficulty}
                      onChange={(v) => putE({ ...e, difficulty: v })}
                      max={60}
                    />
                  </div>
                  <Text
                    label="Monsters"
                    value={e.monsters}
                    onChange={(v) => putE({ ...e, monsters: v })}
                    max={500}
                  />
                  <Text
                    label="Notes"
                    dm
                    value={e.notes}
                    onChange={(v) => putE({ ...e, notes: v })}
                    multiline
                  />
                </>
              )}
            />
          </>
        )}
      />

      <h3 className="small">NPCs</h3>
      <NpcList list={c.npcs} onChange={(npcs) => set({ npcs })} />

      <h3 className="small">Items</h3>
      <Rows
        items={c.items}
        onChange={(items) => set({ items })}
        blank={() => ({
          id: newId(),
          name: 'New item',
          description: '',
          purpose: '',
          required: false,
        })}
        addLabel="+ Item"
        render={(it, put) => (
          <>
            <div className="field-row">
              <Text
                label="Name"
                value={it.name}
                onChange={(v) => put({ ...it, name: v })}
                max={120}
              />
              <label className="field">
                <span>Needed to progress?</span>
                <input
                  type="checkbox"
                  checked={it.required}
                  onChange={(e) => put({ ...it, required: e.target.checked })}
                />
              </label>
            </div>
            <Text
              label="Description"
              value={it.description}
              onChange={(v) => put({ ...it, description: v })}
              multiline
            />
            <Text
              label="Purpose"
              dm
              value={it.purpose}
              onChange={(v) => put({ ...it, purpose: v })}
              max={1000}
            />
          </>
        )}
      />

      <h3 className="small">Secrets and clues</h3>
      <Rows
        items={c.secrets}
        onChange={(secrets) => set({ secrets })}
        blank={() => ({ id: newId(), text: 'A secret', howToFind: '' })}
        addLabel="+ Secret"
        render={(s, put) => (
          <>
            <Text
              label="Secret"
              dm
              value={s.text}
              onChange={(v) => put({ ...s, text: v })}
              multiline
            />
            <Text
              label="How players can find it"
              dm
              value={s.howToFind}
              onChange={(v) => put({ ...s, howToFind: v })}
              max={1000}
            />
          </>
        )}
      />
    </>
  );
}

function NpcList({
  list,
  onChange,
}: {
  list: StoryDoc['npcs'];
  onChange: (l: StoryDoc['npcs']) => void;
}) {
  return (
    <Rows
      items={list}
      onChange={onChange}
      blank={() => ({
        id: newId(),
        name: 'New NPC',
        role: '',
        description: '',
        motive: '',
        secret: '',
      })}
      addLabel="+ NPC"
      render={(n, put) => (
        <>
          <div className="field-row">
            <Text label="Name" value={n.name} onChange={(v) => put({ ...n, name: v })} max={120} />
            <Text label="Role" value={n.role} onChange={(v) => put({ ...n, role: v })} />
          </div>
          <Text
            label="Description"
            value={n.description}
            onChange={(v) => put({ ...n, description: v })}
            multiline
          />
          <div className="field-row">
            <Text
              label="Wants"
              value={n.motive}
              onChange={(v) => put({ ...n, motive: v })}
              max={1000}
            />
            <Text
              label="Secret"
              dm
              value={n.secret}
              onChange={(v) => put({ ...n, secret: v })}
              max={1000}
            />
          </div>
        </>
      )}
    />
  );
}

/** A list of small editable cards with add / remove. */
function Rows<T extends { id?: string | undefined }>({
  items,
  onChange,
  blank,
  render,
  addLabel,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  blank: () => T;
  render: (item: T, put: (next: T) => void) => React.ReactNode;
  addLabel: string;
}) {
  return (
    <div className="stack story-rows">
      {items.map((it, i) => (
        <div key={it.id ?? i} className="story-row">
          {render(it, (next) => onChange(items.map((x, j) => (j === i ? next : x))))}
          <button
            type="button"
            className="link-button small"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="small" onClick={() => onChange([...items, blank()])}>
          {addLabel}
        </button>
      </div>
    </div>
  );
}
