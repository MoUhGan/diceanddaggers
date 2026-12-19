'use client';

import { Icon, type IconName } from '../ui/icon';
import {
  PAINTED_MAP,
  Scene,
  SceneHelperReply,
  ScenePaintReply,
  StoryResponse,
  type SceneDraft,
  type SceneHelperMode,
  type StoryChapter,
  type StoryDoc,
} from '@vtt/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callGameApi, describeFailure as baseFailure, GameApiError } from '../../lib/game-api';

/** AI problems (busy, out of credit, declined) say what happened instead of a generic error. */
function describeFailure(err: unknown): string {
  if (err instanceof GameApiError && [429, 502, 503].includes(err.failure.status)) {
    return err.failure.message;
  }
  return baseFailure(err);
}
import { uploadImage } from '../../lib/upload';
import { MAP_STYLES, canvasFile, drawMap, pngFile, type MapStyle } from './map-generator';

type Place = { chapter: StoryChapter; place: StoryChapter['locations'][number] };

function placeFor(story: StoryDoc | null, sceneId: string): Place | null {
  for (const chapter of story?.chapters ?? []) {
    const place = chapter.locations.find((l) => l.sceneId === sceneId);
    if (place) return { chapter, place };
  }
  return null;
}

/**
 * The DM's side panel on a scene (owner request 2026-11-24):
 *   📖 Notes  — the scene's place in the story: read-aloud, notes, planned monsters
 *   ✨ Helper — an AI that drafts the scene, or at the table describes a room, makes an NPC or
 *              a quick fight; nothing is saved until the DM accepts it
 *   🎨 Map    — a generated map (free) or an AI-painted one, used as the scene's background
 */
export function SceneSide({
  campaignId,
  scene,
  onScene,
}: {
  campaignId: string;
  scene: Scene;
  onScene: (s: Scene) => void;
}) {
  const [tab, setTab] = useState<'notes' | 'helper' | 'map'>('notes');
  const [story, setStory] = useState<StoryDoc | null>(null);
  const [storyState, setStoryState] = useState<'loading' | 'ready' | 'none'>('loading');
  const storyUrl = `/api/campaigns/${encodeURIComponent(campaignId)}/story`;

  const loadStory = useCallback(async () => {
    try {
      const { json } = await callGameApi(storyUrl);
      setStory(StoryResponse.parse(json).data.story);
      setStoryState('ready');
    } catch {
      setStoryState('none'); // e.g. a co-DM without story access: the notes tab says so
    }
  }, [storyUrl]);
  useEffect(() => {
    void loadStory();
  }, [loadStory]);

  const found = useMemo(() => placeFor(story, scene.id), [story, scene.id]);

  return (
    <aside className="scene-side" aria-label="Scene tools">
      <div className="story-parts-tabs" role="tablist" aria-label="Scene tools">
        {(
          [
            ['notes', 'Notes', 'book'],
            ['helper', 'Helper', 'sparkles'],
            ['map', 'Map', 'palette'],
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className="story-parts-tab"
            onClick={() => setTab(id)}
          >
            <Icon name={icon} /> {label}
          </button>
        ))}
      </div>
      <section className="story-part scene-side-body" role="tabpanel">
        {tab === 'notes' && <Notes state={storyState} found={found} />}
        {tab === 'helper' && (
          <Helper
            campaignId={campaignId}
            sceneId={scene.id}
            hasStory={!!story}
            onSaved={() => {
              void loadStory();
              setTab('notes');
            }}
          />
        )}
        {tab === 'map' && (
          <MapArt campaignId={campaignId} scene={scene} place={found} onScene={onScene} />
        )}
      </section>
    </aside>
  );
}

function Notes({ state, found }: { state: 'loading' | 'ready' | 'none'; found: Place | null }) {
  if (state === 'loading') return <p className="muted">Loading the story…</p>;
  if (state === 'none') return <p className="muted">The story is not available to you here.</p>;
  if (!found) {
    return (
      <p className="muted">
        This map is not tied to a place in the story yet. Ask the <Icon name="sparkles" /> Helper to
        plan it (it saves into your story), or use <Icon name="map" /> Build scenes on the Story
        page.
      </p>
    );
  }
  const { chapter, place } = found;
  return (
    <div className="stack">
      <p className="small muted">
        <Icon name="book" /> {chapter.title}
      </p>
      <h3>{place.name}</h3>
      {place.description && <p>{place.description}</p>}
      {place.readAloud && <blockquote className="read-aloud">{place.readAloud}</blockquote>}
      {place.dmNotes && (
        <div className="dm-note">
          <strong className="small">DM notes</strong>
          <p className="story-text">{place.dmNotes}</p>
        </div>
      )}
      {place.encounters.length > 0 && (
        <div>
          <strong className="small">Encounters</strong>
          <ul className="plain stack">
            {place.encounters.map((e) => (
              <li key={e.id ?? e.name}>
                <Icon name="swords" /> {e.name || 'Encounter'}: {e.monsters || 'no monsters listed'}
              </li>
            ))}
          </ul>
          <p className="small muted">
            Their tokens wait hidden on the map; reveal them when they appear, or start a fight with
            the map&rsquo;s tokens at the table.
          </p>
        </div>
      )}
    </div>
  );
}

const QUICK: { mode: SceneHelperMode; icon: IconName; label: string; hint: string }[] = [
  {
    mode: 'room',
    icon: 'door',
    label: 'Describe this room',
    hint: 'what the players see, plus a clue',
  },
  { mode: 'npc', icon: 'drama', label: 'Quick NPC', hint: 'name, look, want, secret' },
  { mode: 'fight', icon: 'swords', label: 'Quick fight', hint: 'creatures sized for the party' },
];

function Helper({
  campaignId,
  sceneId,
  hasStory,
  onSaved,
}: {
  campaignId: string;
  sceneId: string;
  hasStory: boolean;
  onSaved: () => void;
}) {
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/scenes/${encodeURIComponent(sceneId)}`;
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState<SceneHelperMode | 'save' | null>(null);
  const [draft, setDraft] = useState<(SceneDraft & { mode: SceneHelperMode }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const run = async (mode: SceneHelperMode) => {
    setBusy(mode);
    setError(null);
    setSaved(null);
    try {
      const { json } = await callGameApi(`${base}/helper`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode, ask }),
      });
      const d = SceneHelperReply.parse(json).data;
      setDraft({ ...d.draft, mode: d.mode });
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!draft) return;
    setBusy('save');
    setError(null);
    try {
      const plan = draft.mode === 'plan';
      // A plan fills the place; a table answer is ADDED to the notes.
      const notes = plan
        ? draft.dmNotes
        : [draft.readAloud && `Read aloud: ${draft.readAloud}`, draft.dmNotes]
            .filter(Boolean)
            .join('\n');
      const { json } = await callGameApi(`${base}/helper/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(plan && draft.name ? { name: draft.name } : {}),
          ...(plan && draft.description ? { description: draft.description } : {}),
          ...(plan && draft.readAloud ? { readAloud: draft.readAloud } : {}),
          ...(notes ? { notes } : {}),
          ...(draft.monsters ? { monsters: draft.monsters } : {}),
        }),
      });
      const n = (json as { data: { monsters: number } }).data.monsters;
      setSaved(
        `Saved to your story${n ? `, and ${n} monster${n === 1 ? '' : 's'} placed hidden on the map` : ''}.`,
      );
      setDraft(null);
      onSaved();
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const field = (k: keyof SceneDraft, label: string, rows: number) =>
    draft && (draft[k] || k !== 'name') ? (
      <label className="stack small">
        <span className="muted">{label}</span>
        <textarea
          rows={rows}
          value={draft[k]}
          onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
        />
      </label>
    ) : null;

  return (
    <div className="stack">
      <p className="small muted">
        Private to you. Nothing reaches the players or your story until you press Save.
      </p>
      <label className="stack small">
        <span>Anything it should know? (optional)</span>
        <textarea
          rows={2}
          maxLength={800}
          value={ask}
          placeholder="e.g. a flooded crypt, three ghouls, a trapped altar"
          onChange={(e) => setAsk(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="primary"
        disabled={busy !== null}
        onClick={() => void run('plan')}
      >
        {busy === 'plan' ? (
          'Thinking…'
        ) : (
          <>
            <Icon name="sparkles" /> Plan this scene
          </>
        )}
      </button>
      <div className="scene-quick">
        <span className="small muted">At the table:</span>
        {QUICK.map((q) => (
          <button
            key={q.mode}
            type="button"
            title={q.hint}
            disabled={busy !== null}
            onClick={() => void run(q.mode)}
          >
            {busy === q.mode ? (
              'Thinking…'
            ) : (
              <>
                <Icon name={q.icon} /> {q.label}
              </>
            )}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="notice">
          {saved}
        </p>
      )}
      {draft && (
        <div className="scene-draft stack">
          {field('name', 'Name', 1)}
          {field('description', 'What is here', 3)}
          {field('readAloud', 'Read aloud', 4)}
          {field('dmNotes', 'DM notes', 5)}
          {field('monsters', 'Monsters (placed hidden when saved)', 1)}
          {!hasStory && (
            <p className="small muted">Save a story first: the helper keeps its notes there.</p>
          )}
          <div className="chars-actions">
            <button
              type="button"
              className="primary"
              disabled={busy !== null || !hasStory}
              onClick={() => void save()}
            >
              {busy === 'save' ? (
                'Saving…'
              ) : draft.mode === 'plan' ? (
                <>
                  <Icon name="save" /> Save to the story
                </>
              ) : (
                <>
                  <Icon name="save" /> Add to my notes
                </>
              )}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => setDraft(null)}>
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A guess at the map style from the place's words. */
function styleFor(place: Place | null): MapStyle {
  const t = `${place?.place.name ?? ''} ${place?.place.description ?? ''}`.toLowerCase();
  if (/tavern|inn|hall|feast|bar\b/.test(t)) return 'tavern';
  if (/cave|cavern|grotto|mine|tunnel/.test(t)) return 'cave';
  if (/forest|wood|grove|glade|clearing|road|camp|field/.test(t)) return 'forest';
  return 'dungeon';
}

function MapArt({
  campaignId,
  scene,
  place,
  onScene,
}: {
  campaignId: string;
  scene: Scene;
  place: Place | null;
  onScene: (s: Scene) => void;
}) {
  const cell = scene.grid.cellPixels;
  const cols = Math.max(4, Math.round(scene.dimensions.widthPixels / cell));
  const rows = Math.max(4, Math.round(scene.dimensions.heightPixels / cell));
  const [style, setStyle] = useState<MapStyle>(() => styleFor(place));
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [preview, setPreview] = useState<string | null>(null);
  const [painted, setPainted] = useState<string | null>(null);
  const [look, setLook] = useState('');
  const [busy, setBusy] = useState<'use' | 'paint' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const sceneUrl = `/api/campaigns/${encodeURIComponent(campaignId)}/scenes/${encodeURIComponent(scene.id)}`;

  useEffect(() => {
    try {
      // Drawn at half size for the preview; the real one is drawn when used.
      setPreview(drawMap({ style, seed, cols, rows, cell: 20 }).toDataURL('image/png'));
    } catch {
      setPreview(null);
    }
  }, [style, seed, cols, rows]);

  /** Upload the picture and make it this scene's background (with its size and grid). */
  const useFile = async (
    file: File,
    dims: { widthPixels: number; heightPixels: number },
    cellPixels: number,
  ) => {
    const asset = await uploadImage({
      campaignId,
      file,
      kind: 'map',
      intendedUse: { type: 'sceneBackground' },
      idempotencyKey: crypto.randomUUID(),
    });
    const { json } = await callGameApi(sceneUrl, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'if-match': `"${scene.version}"` },
      body: JSON.stringify({
        backgroundAssetId: asset.id,
        dimensions: dims,
        grid: { cellPixels },
      }),
    });
    onScene(Scene.parse((json as { data: unknown }).data));
  };

  const useGenerated = async () => {
    setBusy('use');
    setError(null);
    setDone(null);
    try {
      const canvas = drawMap({ style, seed, cols, rows, cell });
      await useFile(
        await canvasFile(canvas, `${style}-${seed}`),
        { widthPixels: canvas.width, heightPixels: canvas.height },
        cell,
      );
      setDone('The map is on the scene.');
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const paint = async () => {
    setBusy('paint');
    setError(null);
    setDone(null);
    try {
      const { json } = await callGameApi(`${sceneUrl}/paint`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ask: look }),
      });
      setPainted(ScenePaintReply.parse(json).data.pngBase64);
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const usePainted = async () => {
    if (!painted) return;
    setBusy('use');
    setError(null);
    try {
      // The painting is PAINTED_MAP in size: keep the same number of squares across.
      const { widthPixels: w, heightPixels: h } = PAINTED_MAP;
      const c = Math.min(w / cols, h / rows);
      await useFile(
        pngFile(painted, 'painted-map'),
        { widthPixels: w, heightPixels: h },
        Math.max(8, Math.round(c * 100) / 100),
      );
      setPainted(null);
      setDone('The painted map is on the scene.');
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="scene-tool-boxes">
      <section className="scene-tool-box" aria-label="Generated map">
        <h3 className="small">
          <Icon name="dice" /> Generated map (free)
        </h3>
        <div className="scene-quick">
          {MAP_STYLES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={style === m.id ? 'primary' : ''}
              aria-pressed={style === m.id}
              onClick={() => setStyle(m.id)}
            >
              <Icon name={m.icon} /> {m.label}
            </button>
          ))}
        </div>
        {preview && (
          <img className="scene-map-preview" src={preview} alt={`A generated ${style} map`} />
        )}
        <div className="chars-actions">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => setSeed(Math.floor(Math.random() * 1e9))}
          >
            <Icon name="dice" /> Roll again
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy !== null}
            onClick={() => void useGenerated()}
          >
            {busy === 'use' && !painted ? 'Putting it on…' : 'Use this map'}
          </button>
        </div>
        <p className="small muted">
          {cols} × {rows} squares, the same grid as the scene, so tokens stay where they are.
        </p>
      </section>

      <section className="scene-tool-box" aria-label="Painted by AI">
        <h3 className="small">
          <Icon name="palette" /> Painted by AI
        </h3>
        <label className="stack small">
          <span>How should it look? (optional; the place&rsquo;s description is used too)</span>
          <textarea
            rows={2}
            maxLength={600}
            value={look}
            placeholder="e.g. moss-covered ruins at dusk, a broken bridge over a chasm"
            onChange={(e) => setLook(e.target.value)}
          />
        </label>
        <button type="button" disabled={busy !== null} onClick={() => void paint()}>
          {busy === 'paint' ? (
            'Painting… (up to a minute)'
          ) : (
            <>
              <Icon name="palette" /> Paint a map
            </>
          )}
        </button>
        <p className="small muted">Each painting uses a little AI credit. Up to 40 a day.</p>
        {painted && (
          <>
            <img
              className="scene-map-preview"
              src={`data:image/png;base64,${painted}`}
              alt="The painted map"
            />
            <div className="chars-actions">
              <button
                type="button"
                className="primary"
                disabled={busy !== null}
                onClick={() => void usePainted()}
              >
                {busy === 'use' ? 'Putting it on…' : 'Use this picture'}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setPainted(null)}>
                Discard
              </button>
            </div>
          </>
        )}
      </section>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="notice">
          {done}
        </p>
      )}
    </div>
  );
}
