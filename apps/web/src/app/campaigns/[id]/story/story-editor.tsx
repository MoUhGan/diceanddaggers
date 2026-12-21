'use client';

import { Icon } from '../../../../features/ui/icon';
import {
  type CampaignDetail,
  CampaignWishesResponse,
  NO_BATTLE_HELP,
  NO_SCENE_HELP,
  SCENE_KINDS,
  StorySceneKind,
  STORY_TEMPLATE,
  StoryResponse,
  parseStoryFile,
  type StoryChapter,
  type StoryBattleHelp,
  type StoryDoc,
  type StorySceneHelp,
  BuildScenesResponse,
} from '@vtt/shared';
import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ChapterView, chapterPartyLevel } from '../../../../features/story/chapter-view';
import { HELP_LABELS } from '../../../../features/story/dm-help';
import { StoryWords } from '../../../../features/story/story-words';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';
import { Popup } from '../../../../features/ui/popup';
import { SlidingPill } from '../../../../features/ui/sliding-pill';
import { WishPicker } from '../../../../features/characters/wish-picker';
import { type StoryStartChoice } from '../../../../features/story/story-start';
import { StoryForge } from '../../../../features/story/story-forge';
import { StartBar } from './start-bar';
import { CampaignAbout, OwnerControls, STATUS_TEXT, parseDetail } from '../campaign-parts';
import { InvitePanel } from '../invite-panel';
import { Lobby } from '../lobby/lobby';
import { MemberPanel } from '../member-panel';
import { roleLabel } from '../../../../lib/campaign-labels';
import Link from 'next/link';
import { paintScenes } from '../../../../features/scenes/paint-scenes';
import { StoryStartCards } from '../../../../features/story/story-start-cards';
import {
  nameCampaignFromStory,
  storyHead,
  type StoryHead,
} from '../../../../features/story/name-from-story';

/**
 * The DM's campaign story (owner request 2026-11-17): summary + chapters (phases), each with
 * locations, encounters, NPCs, items and secrets. Download a template to fill in (or hand to
 * an AI chat), upload the result, edit here, and see the current chapter on the play page.
 * DM-only: the server refuses everyone else.
 *
 * Also the DM's campaign page (owner request 2026-12-21, instead of a separate Overview): the
 * players, the rules and the campaign settings are in the outline under Campaign.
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
    done: [],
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
    dmExperience: '',
    playerExperience: '',
    npcs: [],
    chapters: [first],
    currentChapterId: first.id ?? null,
    notes: '',
  };
}

/** A one-symbol button; hovering (or focusing) it shows what it does. */
function IconButton({
  tip,
  className,
  ...rest
}: { tip: string } & ButtonHTMLAttributes<HTMLButtonElement> & { 'data-testid'?: string }) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={tip}
      data-tip={tip}
      className={className ? `icon-btn ${className}` : 'icon-btn'}
    />
  );
}

/** Anything written beyond the empty start "Write it myself" gives. */
function storyWritten(s: StoryDoc): boolean {
  return (
    s.premise.trim() !== '' ||
    s.npcs.length > 0 ||
    s.chapters.length > 1 ||
    s.chapters.some((c) => c.locations.length > 0 || c.summary.trim() !== '')
  );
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
}: {
  campaignId: string;
  /** From New campaign: how the DM chose to start the story (carried out once, not asked again). */
  start?: StoryStartChoice | null;
}) {
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/story`;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [story, setStory] = useState<StoryDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // Good news shows for a moment and goes; the "Saved" chip in the header keeps saying it.
  // Problems stay until the next action.
  useEffect(() => {
    if (!notice?.ok) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);
  const [preview, setPreview] = useState<StoryDoc | null>(null);
  const [expanding, setExpanding] = useState<StoryChapter | null>(null);
  const [expanded, setExpanded] = useState<StoryChapter | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Files and AI open as pop-ups (owner request 2026-11-20); AI starts open from Create Campaign. */
  const [popup, setPopup] = useState<'files' | 'ai' | 'settings' | 'invites' | null>(null);
  /** The Story Forge stays mounted once opened, so a draft being written is not lost. */
  const [forgeMounted, setForgeMounted] = useState(false);
  useEffect(() => {
    if (popup === 'ai') setForgeMounted(true);
  }, [popup]);
  /** The story as last stored, to tell whether the DM changed its title (name-from-story.ts). */
  const savedHead = useRef<StoryHead>(null);

  /** The campaign itself: name, rules, and what this person may change. */
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  /** Bumped when settings or invitations closed, so the players and the start bar look again. */
  const [campaignRev, setCampaignRev] = useState(0);
  const loadCampaign = useCallback(async () => {
    try {
      const { json } = await callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`);
      setCampaign(parseDetail(json));
    } catch {
      /* the story still works without the campaign's own details */
    }
  }, [campaignId]);
  useEffect(() => {
    void loadCampaign();
  }, [loadCampaign]);
  const closeCampaignPopup = useCallback(() => {
    setPopup(null);
    setCampaignRev((n) => n + 1);
  }, []);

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
      savedHead.current = storyHead(d.story);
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
    if (start === 'ai') setPopup('ai');
    else if (start === 'upload') setPopup('files');
    else change(blankStory());
  }, [start, load.kind, story]);

  /**
   * Scenes from the story (owner request 2026-11-24): a map scene for every place that has none
   * yet, its monsters staged hidden. Unsaved edits are saved first.
   */
  const [building, setBuilding] = useState(false);
  /** Bumped when a written story is used, to light up the start bar. */
  const [glow, setGlow] = useState(0);
  const buildScenes = async () => {
    if (!story) return;
    setBuilding(true);
    setNotice(null);
    try {
      if (dirty && !(await save())) return;
      const { json } = await callGameApi(`${url}/build-scenes`, { method: 'POST' });
      const d = BuildScenesResponse.parse(json).data;
      await reload();
      const made =
        d.created === 0
          ? ''
          : `Made ${d.created} scene${d.created === 1 ? '' : 's'}${
              d.monsters ? ` with ${d.monsters} hidden monster${d.monsters === 1 ? '' : 's'}` : ''
            }. `;
      if (d.unpainted.length === 0) {
        setNotice({
          ok: true,
          text: made
            ? `${made}Find them on the Scenes tab.`
            : 'Every place already has its map. Find them on the Scenes tab.',
        });
        return;
      }
      // Each scene gets an AI-painted map picture (owner request 2026-12-01).
      const r = await paintScenes(campaignId, d.unpainted, (done, total) =>
        setNotice({
          ok: true,
          text: `${made}Painting the maps: ${done} of ${total} done. This takes about a minute each; keep this page open.`,
        }),
      );
      setNotice(
        r.failed === 0
          ? {
              ok: true,
              text: `${made}Painted ${r.painted} map${r.painted === 1 ? '' : 's'}. Find them on the Scenes tab.`,
            }
          : {
              ok: r.painted > 0,
              text: `${made}Painted ${r.painted} of ${r.painted + r.failed} maps; the rest are plain grids for now (${describeFailure(r.firstError)}). Press Build the maps again to retry, or paint one on its scene.`,
            },
      );
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
    } finally {
      setBuilding(false);
    }
  };

  const save = async (doc: StoryDoc | null = story): Promise<boolean> => {
    if (!doc) return false;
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
      const renamed = await nameCampaignFromStory(campaignId, doc, savedHead.current);
      savedHead.current = storyHead(d.story);
      if (renamed) void loadCampaign();
      setNotice({
        ok: true,
        text: renamed ? 'Story saved. The campaign now goes by its title.' : 'Story saved.',
      });
      return true;
    } catch (err) {
      setNotice({
        ok: false,
        text:
          err instanceof GameApiError && err.failure.status === 412
            ? 'The story was changed elsewhere. Reload the page to get the latest version.'
            : describeFailure(err),
      });
      return false;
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

  // Shown while there is no story to read: the campaign's name and actions, and three panels.
  const campaignTop = (
    <header className="home-top">
      <div className="home-top-title">
        <h1 data-testid="campaign-title">{campaign?.name ?? 'Campaign story'}</h1>
        {campaign && (
          <>
            <span className="chip">{roleLabel(campaign)}</span>
            <span className="chip chip-muted" data-testid="campaign-status">
              {STATUS_TEXT[campaign.status]}
            </span>
          </>
        )}
      </div>
      {campaign && (
        <div className="home-top-actions">
          {campaign.canEdit && (
            <button type="button" onClick={() => setPopup('settings')}>
              <Icon name="settings" /> Campaign settings
            </button>
          )}
          {campaign.canInvite && (
            <button type="button" onClick={() => setPopup('invites')}>
              <Icon name="mail" /> Invite players
            </button>
          )}
          <Link
            href={`/campaigns/${encodeURIComponent(campaign.id)}/play`}
            className="button-link primary join-table"
          >
            <Icon name="play" /> Join the table
          </Link>
        </div>
      )}
    </header>
  );
  const campaignPanels = campaign && (
    <div className="home-panels">
      <section className="dash-panel" aria-labelledby="ready-panel">
        <h2 id="ready-panel" className="dash-panel-title">
          <Icon name="dice" /> Ready check
        </h2>
        <div className="dash-panel-body">
          <Lobby key={campaignRev} campaignId={campaignId} embedded />
        </div>
      </section>
      <section className="dash-panel" aria-labelledby="members-panel">
        <h2 id="members-panel" className="dash-panel-title">
          <Icon name="users" /> Members
        </h2>
        <div className="dash-panel-body">
          <MemberPanel campaignId={campaignId} archived={campaign.status === 'archived'} />
        </div>
      </section>
      <section className="dash-panel" aria-labelledby="about-panel">
        <h2 id="about-panel" className="dash-panel-title">
          <Icon name="scroll" /> About
        </h2>
        <div className="dash-panel-body">
          <CampaignAbout campaign={campaign} />
        </div>
      </section>
    </div>
  );
  const campaignPopups = (
    <>
      {popup === 'settings' && campaign?.canEdit && (
        <Popup label="Campaign settings" onClose={closeCampaignPopup}>
          <OwnerControls campaign={campaign} onChange={setCampaign} onReload={loadCampaign} />
        </Popup>
      )}
      {popup === 'invites' && campaign?.canInvite && (
        <Popup label="Invite players" onClose={closeCampaignPopup}>
          <InvitePanel
            campaignId={campaignId}
            isOwner={campaign.isOwner}
            archived={campaign.status === 'archived'}
          />
        </Popup>
      )}
    </>
  );

  if (load.kind === 'loading') return <p className="muted">Loading the story…</p>;
  if (load.kind === 'forbidden') {
    // A co-DM who may not read the DM notes still runs the campaign from here.
    if (campaign?.myRole === 'co_dm') {
      return (
        <div className="home-dash">
          {campaignTop}
          <p className="muted">The campaign owner has not shared the story with you.</p>
          {campaignPanels}
          {campaignPopups}
        </div>
      );
    }
    return (
      <div>
        <h1>Story</h1>
        <p>Only the DM can see the campaign story.</p>
      </div>
    );
  }
  if (load.kind === 'error') {
    return (
      <div>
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
      <h2>
        <Icon name="folder" /> Story files
      </h2>
      <div className="row">
        <button type="button" onClick={() => download('story-template.json', STORY_TEMPLATE)}>
          <Icon name="download" /> Download template
        </button>
        <label className="button-link" style={{ position: 'relative', cursor: 'pointer' }}>
          <Icon name="upload" /> Upload story file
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
            <Icon name="download" /> Download my story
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
      {/* No story yet: a title over the three start cards, which are the only way in. */}
      {!story && campaignTop}
      {!story && notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}
      {/* A story open: no top bar. Problems show here; good news shows in the header tools. */}
      {story && notice && !notice.ok && (
        <p role="alert" className="alert">
          {notice.text}
        </p>
      )}
      {expanding && (
        <p className="notice" role="status">
          <Icon name="sparkles" /> Writing a detailed version of “{expanding.title}”… this usually
          takes a minute or two.
        </p>
      )}

      {!story && campaign?.status !== 'archived' && (
        <StoryStartCards
          onPick={(c) =>
            c === 'ai' ? setPopup('ai') : c === 'upload' ? setPopup('files') : change(blankStory())
          }
        />
      )}
      {!story && campaignPanels}
      {story && (
        <StoryBody
          campaign={campaign}
          campaignRev={campaignRev}
          onSettings={() => setPopup('settings')}
          onInvite={() => setPopup('invites')}
          campaignId={campaignId}
          story={story}
          onChange={change}
          onExpand={(id) => void expandChapter(id)}
          tools={
            <>
              {notice?.ok && (
                <span className="story-tools-msg" role="status">
                  {notice.text}
                </span>
              )}
              {/* Create with AI writes a whole story: once one is written it has no job here. */}
              {!storyWritten(story) && (
                <IconButton tip="Create with AI" onClick={() => setPopup('ai')}>
                  <Icon name="sparkles" />
                </IconButton>
              )}
              <IconButton tip="Story files" onClick={() => setPopup('files')}>
                <Icon name="folder" />
              </IconButton>
              <IconButton
                tip={building ? 'Building maps…' : 'Build scenes: a map for every place'}
                disabled={building || saving}
                onClick={() => void buildScenes()}
              >
                {building ? <Icon name="hourglass" /> : <Icon name="map" />}
              </IconButton>
              <IconButton
                tip={saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
                className={dirty ? 'primary' : undefined}
                disabled={!dirty || saving}
                onClick={() => void save()}
                data-testid="story-save"
              >
                <Icon name="save" />
              </IconButton>
            </>
          }
        />
      )}

      {story && version > 0 && (
        <StartBar
          key={campaignRev}
          campaignId={campaignId}
          story={story}
          building={building}
          onBuildMaps={() => void buildScenes()}
          beforeStart={() => (dirty ? save() : Promise.resolve(true))}
          glow={glow}
        />
      )}

      {campaignPopups}
      {popup === 'files' && (
        <Popup label="Story files" onClose={() => setPopup(null)}>
          {fileTools}
        </Popup>
      )}
      {forgeMounted && (
        <div hidden={popup !== 'ai'}>
          <StoryForge
            campaignId={campaignId}
            onClose={() => setPopup(null)}
            onDraft={(d) => {
              setPopup(null);
              setPreview(d);
            }}
          />
        </div>
      )}
      {preview && (
        <Popup label="Story preview" wide onClose={() => setPreview(null)}>
          <div className="stack story-preview" data-testid="story-preview">
            <h2>{preview.title}</h2>
            <p className="small muted">
              {preview.chapters.length === 1
                ? 'One chapter'
                : `${preview.chapters.length} chapters`}
              {preview.theme ? ` · ${preview.theme}` : ''}
            </p>
            {preview.premise && (
              <section aria-label="The story">
                <h3 className="story-part-title">The story</h3>
                <p className="story-text">
                  <StoryWords text={preview.premise} people={everyone(preview)} />
                </p>
              </section>
            )}
            {preview.playerIntro && (
              <StoryIntro text={preview.playerIntro} people={everyone(preview)} />
            )}
            <div className="stack">
              {preview.chapters.map((c, i) => (
                <details key={c.id ?? i} className="fold story-chapter-preview" open={i === 0}>
                  <summary>
                    <strong>{c.title}</strong>
                    <span className="fold-badge">
                      {c.scenes.length} scenes · {c.locations.length} places · {c.npcs.length} NPCs
                    </span>
                  </summary>
                  <div className="fold-body">
                    <ChapterView
                      chapter={c}
                      recurringNpcs={preview.npcs}
                      partyLevel={chapterPartyLevel(preview, c.id)}
                    />
                  </div>
                </details>
              ))}
            </div>
            <div className="row story-preview-actions">
              {story && <p className="small alert">Using it replaces your current story.</p>}
              <button
                type="button"
                className="primary"
                onClick={() => void save(preview).then((ok) => ok && setGlow((g) => g + 1))}
              >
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
            <h2>
              <Icon name="sparkles" /> Detailed draft: {expanded.title}
            </h2>
            <p className="small muted">
              {expanded.scenes.length} scenes · {expanded.locations.length} locations ·{' '}
              {expanded.npcs.length} NPCs · {expanded.items.length} items ·{' '}
              {expanded.secrets.length} secrets
            </p>
            <ChapterView chapter={expanded} recurringNpcs={story.npcs} />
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
  campaign,
  campaignRev,
  onSettings,
  onInvite,
  story,
  onChange,
  onExpand,
  tools,
}: {
  campaignId: string;
  /** Null until loaded (or when it could not be): its parts are left out. */
  campaign: CampaignDetail | null;
  campaignRev: number;
  onSettings: () => void;
  onInvite: () => void;
  story: StoryDoc;
  /** Save, files, build scenes…: shown in every part's header, after its own buttons. */
  tools: ReactNode;
  onChange: (s: StoryDoc) => void;
  /** Ask the AI for a detailed version of this chapter. */
  onExpand: (chapterId: string) => void;
}) {
  const set = (patch: Partial<StoryDoc>) => onChange({ ...story, ...patch });
  /** Which part is open: 'summary', 'npcs', 'notes', 'wishes', 'players', 'rules' or a chapter id. Starts on the current chapter. */
  const [open, setOpen] = useState<string>(story.currentChapterId ?? 'summary');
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
        <h2 className="dash-panel-title">
          <Icon name="book" /> Outline
        </h2>
        <div className="dash-panel-body">
          <div className="story-outline-list">
            <SlidingPill />
            <button
              type="button"
              aria-current={open === 'summary' ? 'page' : undefined}
              onClick={() => pick('summary')}
            >
              <Icon name="compass" /> Summary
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
                    {stage === ' done' ? (
                      <span aria-label={`${i + 1}, done`}>
                        <Icon name="check" />
                      </span>
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className="story-outline-name">{c.title || 'Untitled chapter'}</span>
                  {stage === ' now' && (
                    <span className="story-outline-now" title="The current chapter">
                      <Icon name="star" />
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
              <Icon name="drama" /> Recurring NPCs
              <span className="fold-badge">{story.npcs.length}</span>
            </button>
            <button
              type="button"
              aria-current={open === 'notes' ? 'page' : undefined}
              onClick={() => pick('notes')}
            >
              <Icon name="notes" /> DM notes
            </button>
            <button
              type="button"
              aria-current={open === 'wishes' ? 'page' : undefined}
              onClick={() => pick('wishes')}
            >
              <Icon name="gift" /> Players' wishes
            </button>
            {campaign && (
              <>
                <span className="story-outline-heading">Campaign</span>
                <button
                  type="button"
                  aria-current={open === 'players' ? 'page' : undefined}
                  onClick={() => pick('players')}
                >
                  <Icon name="users" /> Players
                </button>
                <button
                  type="button"
                  aria-current={open === 'rules' ? 'page' : undefined}
                  onClick={() => pick('rules')}
                >
                  <Icon name="scroll" /> About and rules
                </button>
                {campaign.canEdit && (
                  <button type="button" onClick={onSettings}>
                    <Icon name="settings" /> Campaign settings
                  </button>
                )}
              </>
            )}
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
            <Icon name="plus" /> Add chapter
          </button>
        </div>
      </nav>

      <section className="story-main dash-panel" aria-label="Story part">
        {open === 'summary' && (
          <>
            <div className="dash-panel-title story-chapter-head">
              <h2 id="summary-heading" className="story-head-label">
                <Icon name="compass" /> Summary
              </h2>
              <span className="story-chapter-tools">
                <IconButton
                  tip={editing.has('summary') ? 'Done editing' : 'Edit'}
                  aria-pressed={editing.has('summary')}
                  onClick={() => toggleEdit('summary')}
                >
                  <Icon name={editing.has('summary') ? 'check' : 'pencil'} />
                </IconButton>
                {tools}
              </span>
            </div>
            {!editing.has('summary') ? (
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
                  <span className="chip chip-accent">
                    <Icon name="star" /> Current
                  </span>
                )}
              </span>
              <span className="story-chapter-tools">
                <IconButton
                  tip={
                    chapter.id === story.currentChapterId
                      ? 'This is the current chapter'
                      : 'Set as current chapter'
                  }
                  disabled={chapter.id === story.currentChapterId}
                  onClick={() => set({ currentChapterId: chapter.id ?? null })}
                >
                  <Icon name="star" />
                </IconButton>
                <IconButton
                  tip={chapter.id && editing.has(chapter.id) ? 'Done editing' : 'Edit chapter'}
                  aria-pressed={!!chapter.id && editing.has(chapter.id)}
                  onClick={() => chapter.id && toggleEdit(chapter.id)}
                >
                  <Icon name={chapter.id && editing.has(chapter.id) ? 'check' : 'pencil'} />
                </IconButton>
                <MoreMenu label="More chapter actions">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => chapter.id && onExpand(chapter.id)}
                  >
                    <Icon name="sparkles" /> Expand with AI
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={chapterAt === 0}
                    onClick={() => moveTo(chapterAt, chapterAt - 1)}
                  >
                    <Icon name="arrow-up" /> Move up
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={chapterAt === story.chapters.length - 1}
                    onClick={() => moveTo(chapterAt, chapterAt + 1)}
                  >
                    <Icon name="arrow-down" /> Move down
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
                      pick('summary');
                    }}
                  >
                    <Icon name="trash" /> Delete chapter
                  </button>
                </MoreMenu>
                {tools}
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
                  recurringNpcs={story.npcs}
                  campaignId={campaignId}
                  partyLevel={chapterPartyLevel(story, chapter.id)}
                />
              )}
            </div>
          </>
        )}
        {open === 'npcs' && (
          <>
            <div className="dash-panel-title story-chapter-head">
              <h2 id="npcs-heading" className="story-head-label">
                <Icon name="drama" /> Recurring NPCs
              </h2>
              <span className="story-chapter-tools">{tools}</span>
            </div>
            <div className="dash-panel-body stack">
              <NpcList list={story.npcs} onChange={(npcs) => set({ npcs })} />
            </div>
          </>
        )}
        {open === 'notes' && (
          <>
            <div className="dash-panel-title story-chapter-head">
              <h2 className="story-head-label">
                <Icon name="notes" /> DM notes
              </h2>
              <span className="story-chapter-tools">{tools}</span>
            </div>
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
            <div className="dash-panel-title story-chapter-head">
              <h2 className="story-head-label">
                <Icon name="gift" /> Players' magic item wishes
              </h2>
              <span className="story-chapter-tools">{tools}</span>
            </div>
            <div className="dash-panel-body stack">
              <CampaignWishes campaignId={campaignId} />
            </div>
          </>
        )}
        {open === 'players' && campaign && (
          <>
            <div className="dash-panel-title story-chapter-head">
              <h2 className="story-head-label">
                <Icon name="users" /> Players
              </h2>
              <span className="story-chapter-tools">
                {campaign.canInvite && (
                  <button type="button" onClick={onInvite}>
                    <Icon name="mail" /> Invite players
                  </button>
                )}
                {tools}
              </span>
            </div>
            <div className="dash-panel-body">
              <Lobby key={campaignRev} campaignId={campaignId} embedded />
              <h2>Members</h2>
              <MemberPanel campaignId={campaignId} archived={campaign.status === 'archived'} />
            </div>
          </>
        )}
        {open === 'rules' && campaign && (
          <>
            <div className="dash-panel-title story-chapter-head">
              <h2 className="story-head-label">
                <Icon name="scroll" /> About and rules
              </h2>
              <span className="story-chapter-tools">{tools}</span>
            </div>
            <div className="dash-panel-body">
              <p>
                <strong>{campaign.name}</strong> <span className="chip">{roleLabel(campaign)}</span>{' '}
                <span className="chip chip-muted" data-testid="campaign-status">
                  {STATUS_TEXT[campaign.status]}
                </span>
              </p>
              <CampaignAbout campaign={campaign} />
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
        className="icon-btn"
        data-tip={label}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="more-menu-list" role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </span>
  );
}

/** Everyone the story names, to mark them in the text. */
const everyone = (s: StoryDoc): string[] => [
  ...s.npcs.map((n) => n.name),
  ...s.chapters.flatMap((c) => [...c.npcs.map((n) => n.name), c.meeting.npc]),
];

/** The opening words, read to the players at the very start. */
function StoryIntro({ text, people }: { text: string; people: string[] }) {
  return (
    <section className="story-cover-intro" aria-label="Read to the players at the start">
      <span className="story-cover-label">
        <Icon name="speech" /> Read to the players at the start
      </span>
      <p className="story-text">
        <StoryWords text={text} people={people} />
      </p>
    </section>
  );
}

/** The story's cover page: the summary as something to read; ✏️ Edit opens the form. */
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
        {story.levelRange && (
          <span className="chip">
            <Icon name="dice" /> Levels {story.levelRange}
          </span>
        )}
        <span className="chip">
          <Icon name="book" /> {n} chapter{n === 1 ? '' : 's'}
        </span>
        {story.npcs.length > 0 && (
          <span className="chip">
            <Icon name="drama" /> {story.npcs.length} recurring NPC
            {story.npcs.length === 1 ? '' : 's'}
          </span>
        )}
        {magicCount > 0 && (
          <span className="chip chip-magic" title="Magic items for the heroes (DM only)">
            <Icon name="sparkles" /> {magicCount} magic item{magicCount === 1 ? '' : 's'}
          </span>
        )}
        {current && (
          <span className="chip chip-accent">
            <Icon name="star" /> Now: {current.title}
          </span>
        )}
      </div>
      {story.premise && (
        <section aria-label="The story">
          <h3 className="story-part-title">The story</h3>
          <p className="story-text">
            <StoryWords text={story.premise} people={everyone(story)} />
          </p>
        </section>
      )}
      {story.playerIntro && <StoryIntro text={story.playerIntro} people={everyone(story)} />}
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
      {!story.premise && !story.playerIntro && !story.theme && !story.tone && (
        <p className="muted">
          Nothing written here yet. Press <Icon name="pencil" /> Edit to set the scene.
        </p>
      )}
    </div>
  );
}

/** The DM help of a scene or a battle, folded away (owner request 2026-12-20). */
function HelpFields<T extends StorySceneHelp | StoryBattleHelp>({
  help,
  onChange,
}: {
  help: T;
  onChange: (help: T) => void;
}) {
  return (
    <details className="dm-help">
      <summary>
        <Icon name="lightbulb" /> DM help
      </summary>
      {(Object.entries(help) as [keyof typeof HELP_LABELS, string][]).map(([k, text]) => (
        <Text
          key={k}
          label={HELP_LABELS[k]}
          value={text}
          onChange={(v) => onChange({ ...help, [k]: v })}
          max={1500}
          multiline
        />
      ))}
    </details>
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
        blank={() => ({
          id: newId(),
          title: 'New scene',
          place: '',
          kind: '' as const,
          description: '',
          help: NO_SCENE_HELP,
        })}
        addLabel="+ Scene"
        render={(sc, put) => (
          <>
            <Text
              label="Scene"
              value={sc.title}
              onChange={(v) => put({ ...sc, title: v })}
              max={160}
            />
            <label className="stack-tight small">
              What the players do here
              <select
                value={sc.kind}
                onChange={(e) => put({ ...sc, kind: StorySceneKind.parse(e.target.value) })}
              >
                <option value="">Not set</option>
                {Object.entries(SCENE_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <Text
              label="Place (the name of one of the locations below)"
              value={sc.place}
              onChange={(v) => put({ ...sc, place: v })}
              max={120}
            />
            <Text
              label="What happens"
              value={sc.description}
              onChange={(v) => put({ ...sc, description: v })}
              multiline
            />
            <HelpFields help={sc.help} onChange={(help) => put({ ...sc, help })} />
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

      <h3 className="small">
        <Icon name="speech" /> The meeting (an NPC to question or investigate)
      </h3>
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
                help: NO_BATTLE_HELP,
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
                  <HelpFields help={e.help} onChange={(help) => putE({ ...e, help })} />
                  <p className="small">
                    <strong>
                      <Icon name="coins" /> Loot if defeated
                    </strong>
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
                          <Icon name="sparkles" /> One of the heroes&rsquo; magic items (same name
                          as in Items)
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
              <Icon name="sparkles" /> Magic item for one of the heroes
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

/**
 * Recurring NPCs (owner request 2026-12-02): read-only cards showing everything, so nothing is
 * changed by accident and no text is cut off. The pencil opens a pop-up to edit one; Add NPC
 * opens the same pop-up for a new one.
 */
function NpcList({
  list,
  onChange,
}: {
  list: StoryDoc['npcs'];
  onChange: (l: StoryDoc['npcs']) => void;
}) {
  type Npc = StoryDoc['npcs'][number];
  /** The NPC being edited: an existing one's index, or a new one (index -1). */
  const [edit, setEdit] = useState<{ at: number; npc: Npc } | null>(null);
  const save = () => {
    if (!edit) return;
    const npc = { ...edit.npc, name: edit.npc.name.trim() || 'Unnamed NPC' };
    onChange(edit.at < 0 ? [...list, npc] : list.map((x, j) => (j === edit.at ? npc : x)));
    setEdit(null);
  };
  const put = (patch: Partial<Npc>) =>
    setEdit((e) => (e ? { ...e, npc: { ...e.npc, ...patch } } : e));
  return (
    <div className="npc-board">
      {list.length === 0 && (
        <p className="muted">No recurring NPCs yet. Add the faces the party will meet again.</p>
      )}
      <ul className="plain npc-cards">
        {list.map((n, i) => (
          <li key={n.id} className="npc-card">
            <div className="npc-card-head">
              <div className="npc-card-title">
                <strong>{n.name || 'Unnamed NPC'}</strong>
                {n.role && <span className="npc-card-role">{n.role}</span>}
              </div>
              <button
                type="button"
                className="icon-button npc-card-edit"
                aria-label={`Edit ${n.name}`}
                title="Edit"
                onClick={() => setEdit({ at: i, npc: n })}
              >
                <Icon name="pencil" />
              </button>
            </div>
            {n.description && <p className="npc-card-text">{n.description}</p>}
            {n.motive && (
              <p className="npc-card-text">
                <span className="npc-card-label">Wants</span> {n.motive}
              </p>
            )}
            {n.secret && (
              <p className="npc-card-text npc-card-secret">
                <span className="npc-card-label">
                  <Icon name="lock" /> Secret
                </span>{' '}
                {n.secret}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div>
        <button
          type="button"
          onClick={() =>
            setEdit({
              at: -1,
              npc: { id: newId(), name: '', role: '', description: '', motive: '', secret: '' },
            })
          }
        >
          <Icon name="plus" /> Add NPC
        </button>
      </div>
      {edit && (
        <Popup
          label={edit.at < 0 ? 'New NPC' : `Edit ${edit.npc.name}`}
          onClose={() => setEdit(null)}
          wide
        >
          <h2 className="grid-popup-title">
            <Icon name="drama" /> {edit.at < 0 ? 'New NPC' : 'Edit NPC'}
          </h2>
          <form
            className="form stack npc-form"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="field-row">
              <Text
                label="Name"
                value={edit.npc.name}
                onChange={(v) => put({ name: v })}
                max={120}
              />
              <Text label="Role" value={edit.npc.role} onChange={(v) => put({ role: v })} />
            </div>
            <Text
              label="Description"
              value={edit.npc.description}
              onChange={(v) => put({ description: v })}
              multiline
            />
            <Text
              label="Wants"
              value={edit.npc.motive}
              onChange={(v) => put({ motive: v })}
              max={1000}
              multiline
            />
            <Text
              label="Secret"
              dm
              value={edit.npc.secret}
              onChange={(v) => put({ secret: v })}
              max={1000}
              multiline
            />
            <div className="actions npc-form-actions">
              <button type="submit" className="primary">
                {edit.at < 0 ? 'Add NPC' : 'Save'}
              </button>
              <button type="button" onClick={() => setEdit(null)}>
                Cancel
              </button>
              {edit.at >= 0 && (
                <button
                  type="button"
                  className="danger subtle-danger npc-form-delete"
                  onClick={() => {
                    if (!window.confirm(`Remove ${edit.npc.name || 'this NPC'}?`)) return;
                    onChange(list.filter((_, j) => j !== edit.at));
                    setEdit(null);
                  }}
                >
                  <Icon name="trash" /> Remove
                </button>
              )}
            </div>
          </form>
        </Popup>
      )}
    </div>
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
        Mark each one; <Icon name="sparkles" /> Create with AI can build each hero&rsquo;s magic
        item from them. Other players never see someone&rsquo;s wishes.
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
