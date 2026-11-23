'use client';

import {
  CampaignWishesResponse,
  STORY_TEMPLATE,
  StoryResponse,
  parseStoryFile,
  type StoryChapter,
  type StoryDoc,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChapterView, chapterPartyLevel } from '../../../../features/story/chapter-view';
import { DmNote } from '../../../../features/story/dm-note';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';
import { Popup } from '../../../../features/ui/popup';
import { SlidingPill } from '../../../../features/ui/sliding-pill';
import { WishPicker } from '../../../../features/characters/wish-picker';
import {
  takeStoryStart,
  type AiSettings,
  type StoryStartChoice,
} from '../../../../features/story/story-start';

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
    meeting: { npc: '', where: '', setup: '', wants: '', knows: '', gives: '', howToGet: '' },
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

export function StoryEditor({
  campaignId,
  start = null,
  aiFromUrl = null,
}: {
  campaignId: string;
  /** From New campaign: how the DM chose to start the story (carried out once, not asked again). */
  start?: StoryStartChoice | null;
  /** The older ?ai=1&theme=… address (a tab opened before the change). */
  aiFromUrl?: AiSettings | null;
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
  const [popup, setPopup] = useState<'files' | 'ai' | null>(null);
  /** The AI settings given on New campaign: the AI starts writing with them at once. */
  const [aiStart, setAiStart] = useState<AiSettings | null>(null);

  // Only the latest load counts: a stale one finishing late must not wipe a story the DM has
  // just started (e.g. "Write it myself" from New campaign).
  const loadSeq = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const { json } = await callGameApi(url);
      if (seq !== loadSeq.current) return;
      const d = StoryResponse.parse(json).data;
      setStory(d.story);
      setVersion(d.version);
      setDirty(false);
      setLoad({ kind: 'ready' });
    } catch (err) {
      if (seq !== loadSeq.current) return;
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

  // Carry out the start chosen on New campaign once the (empty) story has loaded, and drop it
  // from the address bar so a refresh does not repeat it.
  const startDone = useRef(false);
  useEffect(() => {
    if (!start || startDone.current || load.kind !== 'ready') return;
    startDone.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    if (story) return;
    if (start === 'ai') {
      setAiStart(takeStoryStart(campaignId) ?? aiFromUrl);
      setPopup('ai');
    } else if (start === 'upload') setPopup('files');
    else change(blankStory());
  }, [start, load.kind, story, campaignId, aiFromUrl]);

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
          {/* No story yet: the three start cards below are the only way in. */}
          {story && (
            <>
              <button type="button" onClick={() => setPopup('ai')}>
                ✨ Create with AI
              </button>
              <button type="button" onClick={() => setPopup('files')}>
                📁 Files
              </button>
            </>
          )}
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
            key={aiStart ? 'start' : 'plain'}
            campaignId={campaignId}
            onDraft={(d) => {
              setAiStart(null);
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
                    <ChapterView chapter={c} partyLevel={chapterPartyLevel(preview, c.id)} />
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
  start: AiSettings | null;
}) {
  const [theme, setTheme] = useState(start?.theme ?? '');
  const [tone, setTone] = useState(start?.tone ?? '');
  const [chapters, setChapters] = useState(start?.chapters ?? 4);
  const [levelRange, setLevelRange] = useState(start?.levelRange ?? '1-5');
  const [players, setPlayers] = useState(start?.players ?? 4);
  const [ideas, setIdeas] = useState(start?.ideas ?? '');
  /** The players' magic item wishes (owner request 2026-11-22), used when the DM ticks it. */
  const [wishCount, setWishCount] = useState<{ wishes: number; heroes: number } | null>(null);
  const [useWishes, setUseWishes] = useState(true);
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/wishes`)
      .then(({ json }) => {
        if (!live) return;
        const all = CampaignWishesResponse.parse(json).data.characters.map((c) =>
          c.wishes.filter((w) => w.status !== 'declined'),
        );
        setWishCount({
          wishes: all.reduce((t, w) => t + w.length, 0),
          heroes: all.filter((w) => w.length > 0).length,
        });
      })
      .catch(() => live && setWishCount(null));
    return () => {
      live = false;
    };
  }, [campaignId]);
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
          body: JSON.stringify({
            theme,
            tone,
            chapters,
            levelRange,
            players,
            ideas,
            useWishes: useWishes && !!wishCount?.wishes,
          }),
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

  // Started from New campaign: the DM already gave the settings there, so write at once and
  // show only the progress (the form comes back if something goes wrong).
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current) return;
    started.current = true;
    void run();
  }, [start]);

  if (start && !error) {
    return (
      <section className="story-ai story-ai-writing" data-open={open} data-testid="story-ai">
        <h2>✨ Writing your story…</h2>
        <p>
          <strong>{start.theme}</strong>
          {start.tone ? ` · ${start.tone}` : ''} · {start.chapters} chapter
          {start.chapters === 1 ? '' : 's'} · levels {start.levelRange} · {start.players} players
        </p>
        <div className="story-ai-spinner" aria-hidden="true" />
        <p className="small muted" role="status">
          This usually takes about a minute. You can review the draft before anything is saved.
        </p>
      </section>
    );
  }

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
        {wishCount && wishCount.wishes > 0 && (
          <label className="check small">
            <input
              type="checkbox"
              checked={useWishes}
              onChange={(e) => setUseWishes(e.target.checked)}
            />{' '}
            🎁 Use the players&rsquo; magic item wishes ({wishCount.wishes} from {wishCount.heroes}{' '}
            character{wishCount.heroes === 1 ? '' : 's'}; ones you marked “not this campaign” are
            left out)
          </label>
        )}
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
          Only your theme, tone and ideas are sent to the AI service
          {wishCount?.wishes && useWishes
            ? ', plus each wish with its reason and the character’s class (no names)'
            : ' — nothing about your players'}
          . The draft is yours to edit; nothing is shared with players.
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
  /** Which part is open: 'overview', 'npcs', 'notes', 'wishes' or a chapter id. Starts on the current chapter. */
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
  /** Move the chapter at `from` to position `to` (drag in the outline, or the ⋯ menu). */
  const moveTo = (from: number, to: number) => {
    if (from === to || to < 0 || to >= story.chapters.length) return;
    const next = [...story.chapters];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved as StoryChapter);
    set({ chapters: next });
  };
  // Drag a chapter in the outline to reorder it.
  const dragFrom = useRef<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);

  const chapterAt = story.chapters.findIndex((x) => x.id === open);
  const chapter = chapterAt >= 0 ? story.chapters[chapterAt] : undefined;
  const currentAt = story.chapters.findIndex((x) => x.id === story.currentChapterId);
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
            {story.chapters.map((c, i) => {
              // Timeline: chapters before the current one are done, the current one glows.
              const stage =
                currentAt < 0 ? '' : i < currentAt ? ' done' : i === currentAt ? ' now' : '';
              return (
                <button
                  key={c.id ?? i}
                  type="button"
                  draggable
                  title="Drag to reorder"
                  className={`story-outline-chapter${stage}${i === 0 ? ' first' : ''}${
                    i === story.chapters.length - 1 ? ' last' : ''
                  }${dropAt === i && dragFrom.current !== i ? ' drop-here' : ''}`}
                  aria-current={open === c.id ? 'page' : undefined}
                  onClick={() => c.id && pick(c.id)}
                  onDragStart={(e) => {
                    dragFrom.current = i;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(i));
                  }}
                  onDragOver={(e) => {
                    if (dragFrom.current === null) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropAt !== i) setDropAt(i);
                  }}
                  onDragLeave={() => setDropAt((d) => (d === i ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    const from = dragFrom.current;
                    dragFrom.current = null;
                    setDropAt(null);
                    if (from !== null) moveTo(from, i);
                  }}
                  onDragEnd={() => {
                    dragFrom.current = null;
                    setDropAt(null);
                  }}
                >
                  <span className="story-outline-num">
                    {stage === ' done' ? <span aria-label={`${i + 1}, done`}>✓</span> : i + 1}
                  </span>
                  <span className="story-outline-name">{c.title || 'Untitled chapter'}</span>
                  {stage === ' now' && (
                    <span className="story-outline-now" title="The current chapter">
                      ★
                    </span>
                  )}
                </button>
              );
            })}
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
            <button
              type="button"
              aria-current={open === 'wishes' ? 'page' : undefined}
              onClick={() => pick('wishes')}
            >
              🎁 Players' wishes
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
            <div className="dash-panel-title story-chapter-head">
              <h2 id="overview-heading" className="story-head-label">
                🧭 Overview
              </h2>
              <span className="story-chapter-tools">
                <button
                  type="button"
                  aria-pressed={editing.has('overview')}
                  onClick={() => toggleEdit('overview')}
                >
                  {editing.has('overview') ? '✓ Done editing' : '✏️ Edit'}
                </button>
              </span>
            </div>
            {!editing.has('overview') ? (
              <div className="dash-panel-body">
                <StoryCover story={story} />
              </div>
            ) : (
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
            )}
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
                <MoreMenu label="More chapter actions">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => chapter.id && onExpand(chapter.id)}
                  >
                    ✨ Expand with AI
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={chapterAt === 0}
                    onClick={() => moveTo(chapterAt, chapterAt - 1)}
                  >
                    ↑ Move up
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={chapterAt === story.chapters.length - 1}
                    onClick={() => moveTo(chapterAt, chapterAt + 1)}
                  >
                    ↓ Move down
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="more-menu-danger"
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
                    🗑 Delete chapter
                  </button>
                </MoreMenu>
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
                <ChapterView
                  chapter={chapter}
                  campaignId={campaignId}
                  partyLevel={chapterPartyLevel(story, chapter.id)}
                />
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
        {open === 'wishes' && (
          <>
            <h2 className="dash-panel-title">🎁 Players' magic item wishes</h2>
            <div className="dash-panel-body stack">
              <CampaignWishes campaignId={campaignId} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/**
 * A small ⋯ menu for the less-used actions (owner request 2026-11-20: a calmer chapter
 * header). Closes on a pick, a click outside or Escape.
 */
function MoreMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span className="more-menu" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        ⋯
      </button>
      {open && (
        <div className="more-menu-list" role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </span>
  );
}

/** The story's cover page: the Overview as something to read; ✏️ Edit opens the form. */
function StoryCover({ story }: { story: StoryDoc }) {
  const current = story.chapters.find((c) => c.id === story.currentChapterId);
  const n = story.chapters.length;
  const magicCount = story.chapters.reduce(
    (t, c) => t + c.items.filter((it) => it.magic).length,
    0,
  );
  return (
    <div className="story-cover">
      <p className="story-cover-kicker">Campaign</p>
      <h2 className="story-cover-title">{story.title || 'Untitled campaign'}</h2>
      <div className="story-cover-chips">
        {story.levelRange && <span className="chip">🎲 Levels {story.levelRange}</span>}
        <span className="chip">
          📖 {n} chapter{n === 1 ? '' : 's'}
        </span>
        {story.npcs.length > 0 && (
          <span className="chip">
            🎭 {story.npcs.length} recurring NPC{story.npcs.length === 1 ? '' : 's'}
          </span>
        )}
        {magicCount > 0 && (
          <span className="chip chip-magic" title="Magic items for the heroes (DM only)">
            ✨ {magicCount} magic item{magicCount === 1 ? '' : 's'}
          </span>
        )}
        {current && <span className="chip chip-accent">★ Now: {current.title}</span>}
      </div>
      {(story.theme || story.tone) && (
        <div className="story-cover-facts">
          {story.theme && (
            <div>
              <span className="story-cover-label">Theme</span>
              <p>{story.theme}</p>
            </div>
          )}
          {story.tone && (
            <div>
              <span className="story-cover-label">Tone</span>
              <p>{story.tone}</p>
            </div>
          )}
        </div>
      )}
      {story.playerIntro && (
        <section className="story-cover-intro" aria-label="Read to the players at the start">
          <span className="story-cover-label">🗣 Read to the players at the start</span>
          <p className="story-text">{story.playerIntro}</p>
        </section>
      )}
      {story.premise && (
        <DmNote label="Premise">
          <p className="story-text">{story.premise}</p>
        </DmNote>
      )}
      {!story.premise && !story.playerIntro && !story.theme && !story.tone && (
        <p className="muted">Nothing written here yet. Press ✏️ Edit to set the scene.</p>
      )}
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

      <h3 className="small">🗣 The meeting (an NPC to question or investigate)</h3>
      <div className="field-row">
        <Text
          label="Who"
          value={c.meeting.npc}
          onChange={(v) => set({ meeting: { ...c.meeting, npc: v } })}
          max={120}
        />
        <Text
          label="Where"
          value={c.meeting.where}
          onChange={(v) => set({ meeting: { ...c.meeting, where: v } })}
          max={120}
        />
      </div>
      <Text
        label="How it starts (what the players see)"
        value={c.meeting.setup}
        onChange={(v) => set({ meeting: { ...c.meeting, setup: v } })}
        multiline
      />
      <div className="field-row">
        <Text
          label="What they want"
          value={c.meeting.wants}
          onChange={(v) => set({ meeting: { ...c.meeting, wants: v } })}
          max={1000}
        />
        <Text
          label="Can give (a clue, an item, a magic item)"
          value={c.meeting.gives}
          onChange={(v) => set({ meeting: { ...c.meeting, gives: v } })}
          max={1000}
        />
      </div>
      <Text
        label="What they know"
        dm
        value={c.meeting.knows}
        onChange={(v) => set({ meeting: { ...c.meeting, knows: v } })}
        multiline
      />
      <Text
        label="How to get it (persuade, trick, a favour, checks with DCs)"
        value={c.meeting.howToGet}
        onChange={(v) => set({ meeting: { ...c.meeting, howToGet: v } })}
        max={1000}
      />

      <h3 className="small">Locations (the battle goes in one of them)</h3>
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
                loot: [],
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
                    label="Monsters (e.g. 4 Bandit, 1 Bandit Captain)"
                    value={e.monsters}
                    onChange={(v) => putE({ ...e, monsters: v })}
                    max={500}
                  />
                  <Text
                    label="Tactics / notes"
                    dm
                    value={e.notes}
                    onChange={(v) => putE({ ...e, notes: v })}
                    multiline
                  />
                  <p className="small">
                    <strong>💰 Loot if defeated</strong>
                  </p>
                  <Rows
                    items={e.loot}
                    onChange={(loot) => putE({ ...e, loot })}
                    blank={() => ({
                      name: 'New loot',
                      amount: '',
                      droppedBy: '',
                      magic: false,
                      notes: '',
                    })}
                    addLabel="+ Loot"
                    render={(x, putX) => (
                      <>
                        <div className="field-row">
                          <Text
                            label="Item"
                            value={x.name}
                            onChange={(v) => putX({ ...x, name: v })}
                            max={120}
                          />
                          <Text
                            label="Amount"
                            value={x.amount}
                            onChange={(v) => putX({ ...x, amount: v })}
                            max={60}
                          />
                          <Text
                            label="Dropped by"
                            value={x.droppedBy}
                            onChange={(v) => putX({ ...x, droppedBy: v })}
                            max={120}
                          />
                        </div>
                        <label className="check small">
                          <input
                            type="checkbox"
                            checked={x.magic}
                            onChange={(ev) => putX({ ...x, magic: ev.target.checked })}
                          />{' '}
                          ✨ One of the heroes&rsquo; magic items (same name as in Items)
                        </label>
                        <Text
                          label="Notes"
                          value={x.notes}
                          onChange={(v) => putX({ ...x, notes: v })}
                          max={500}
                        />
                      </>
                    )}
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
          magic: false,
          rarity: '',
          attunement: false,
          effect: '',
          foundHow: '',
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
            <label className="check small">
              <input
                type="checkbox"
                checked={it.magic}
                onChange={(e) => put({ ...it, magic: e.target.checked })}
              />{' '}
              ✨ Magic item for one of the heroes
            </label>
            {it.magic && (
              <div className="story-magic-fields">
                <div className="field-row">
                  <label className="field">
                    <span>Rarity</span>
                    <select
                      value={it.rarity}
                      onChange={(e) => put({ ...it, rarity: e.target.value })}
                    >
                      <option value="">—</option>
                      {['common', 'uncommon', 'rare', 'very rare', 'legendary'].map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Needs attunement?</span>
                    <input
                      type="checkbox"
                      checked={it.attunement}
                      onChange={(e) => put({ ...it, attunement: e.target.checked })}
                    />
                  </label>
                </div>
                <Text
                  label="Effect (what it does)"
                  dm
                  value={it.effect}
                  onChange={(v) => put({ ...it, effect: v })}
                  multiline
                />
                <Text
                  label="Where and how it is found"
                  dm
                  value={it.foundHow}
                  onChange={(v) => put({ ...it, foundHow: v })}
                  max={1000}
                />
              </div>
            )}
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
function Rows<T extends object>({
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
        <div
          key={('id' in it && typeof it.id === 'string' ? it.id : null) ?? i}
          className="story-row"
        >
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

/** Every character's magic item wishes, for the DM to mark (owner request 2026-11-22). */
function CampaignWishes({ campaignId }: { campaignId: string }) {
  const [data, setData] = useState<
    { actorId: string; name: string; classLabel: string | null; ownerDisplayName: string }[] | null
  >(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/wishes`)
      .then(({ json }) => live && setData(CampaignWishesResponse.parse(json).data.characters))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [campaignId]);
  if (failed) {
    return (
      <p className="alert small" role="alert">
        Could not load the wishes.
      </p>
    );
  }
  if (!data) return <p className="muted small">Loading…</p>;
  return (
    <>
      <p className="small muted">
        Players can wish for up to three magic items in the character builder or on their sheet.
        Mark each one; ✨ Create with AI can build each hero&rsquo;s magic item from them. Other
        players never see someone&rsquo;s wishes.
      </p>
      {data.length === 0 ? (
        <p className="muted">No wishes yet.</p>
      ) : (
        <div className="wish-campaign">
          {data.map((c) => (
            <section key={c.actorId} className="wish-character" aria-label={c.name}>
              <h3 className="small">
                {c.name}
                <span className="muted">
                  {' '}
                  · {c.classLabel ?? 'no class yet'} · {c.ownerDisplayName}
                </span>
              </h3>
              <WishPicker campaignId={campaignId} actorId={c.actorId} mode="dm" />
            </section>
          ))}
        </div>
      )}
    </>
  );
}
