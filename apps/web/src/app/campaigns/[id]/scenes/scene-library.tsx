'use client';

import { Popup } from '../../../../features/ui/popup';
import { Icon } from '../../../../features/ui/icon';
import { CampaignDetail, Scene, SceneListResponse } from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';
import { uploadImage, UploadError, type UploadStage } from '../../../../lib/upload';
import { MapPreview } from './map-preview';

/**
 * DM scene library (T2.27; UI_UX_SPEC §3 `/campaigns/[id]/scenes`). Managers only — the
 * server decides (`canManageScenes`, `scenes.manage`); this page just mirrors it.
 * Making a scene the one in play is a live command that arrives with the live map
 * (T2.32), so this page shows which scene is in play but does not switch it.
 */

type Notice = { ok: boolean; text: string } | null;

export function SceneLibrary({ campaignId }: { campaignId: string }) {
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [state, setState] = useState<'loading' | 'missing' | 'error' | 'ready'>('loading');
  const [notice, setNotice] = useState<Notice>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`);
      const c = CampaignDetail.parse((d.json as { data: unknown }).data);
      setCampaign(c);
      if (c.canManageScenes) {
        const s = await callGameApi(
          `/api/campaigns/${encodeURIComponent(campaignId)}/scenes?includeArchived=true`,
        );
        setScenes(SceneListResponse.parse(s.json).data);
      }
      setState('ready');
    } catch (err) {
      setState(err instanceof GameApiError && err.failure.status === 404 ? 'missing' : 'error');
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state === 'loading') return <p className="muted">Loading scenes…</p>;
  if (state === 'missing') {
    return (
      <div data-testid="campaign-missing">
        <h1>Campaign not found</h1>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (state === 'error' || !campaign) {
    return (
      <div>
        <p role="alert" className="alert">
          Could not load scenes. Try again shortly.
        </p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const header = <h1>Scenes</h1>;

  if (!campaign.canManageScenes) {
    return (
      <>
        {header}
        <p data-testid="scenes-not-allowed">
          Only the Dungeon Master (or a co-DM they trust with scenes) prepares maps.
        </p>
        <Link href={`/campaigns/${campaign.id}`}>Back to the campaign</Link>
      </>
    );
  }

  const archivedCampaign = campaign.status === 'archived';
  const live = (scenes ?? []).filter((s) => !s.isArchived);
  const archived = (scenes ?? []).filter((s) => s.isArchived);
  const done = (text: string) => {
    setNotice({ ok: true, text });
    void load();
  };
  const failed = (err: unknown) => setNotice({ ok: false, text: describeFailure(err) });

  // One screen (owner request 2026-11-20): a top strip, a gallery of maps, archived ones in
  // a slim panel, and the new-scene form in a pop-up.
  return (
    <div className="home-dash">
      <header className="home-top">
        <div className="home-top-title">
          <h1>Scenes</h1>
          <span className="chip chip-muted">
            {live.length} map{live.length === 1 ? '' : 's'}
          </span>
          {live.some((x) => x.isActive) && (
            <span className="chip chip-accent">In play: {live.find((x) => x.isActive)?.name}</span>
          )}
        </div>
        <div className="home-top-actions">
          {archivedCampaign ? (
            <span className="muted small">Archived campaign: scenes are read-only.</span>
          ) : (
            <button type="button" className="primary" onClick={() => setCreating(true)}>
              <Icon name="plus" /> New scene
            </button>
          )}
        </div>
      </header>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}

      <div className={`home-panels scenes-panels${archived.length ? ' with-archive' : ''}`}>
        <section className="dash-panel" aria-labelledby="scenes-heading">
          <h2 id="scenes-heading" className="dash-panel-title">
            <Icon name="map" /> Your maps
          </h2>
          <div className="dash-panel-body">
            {live.length === 0 ? (
              <div className="empty-panel" data-testid="scenes-empty">
                <p className="muted">No scenes yet. Make your first map.</p>
                {!archivedCampaign && (
                  <button type="button" className="primary" onClick={() => setCreating(true)}>
                    <Icon name="plus" /> New scene
                  </button>
                )}
              </div>
            ) : (
              <div className="scene-grid">
                {live.map((s) => (
                  <SceneCard
                    key={s.id}
                    campaignId={campaign.id}
                    scene={s}
                    readOnly={archivedCampaign}
                    onSaved={() => done('Scene saved.')}
                    onArchived={() => done(`“${s.name}” archived.`)}
                    onError={failed}
                    onStale={async () => {
                      await load();
                      setNotice({
                        ok: false,
                        text: 'That scene changed somewhere else. We loaded the latest — try again.',
                      });
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </section>

        {archived.length > 0 && (
          <section className="dash-panel" aria-labelledby="archived-scenes-heading">
            <h2 id="archived-scenes-heading" className="dash-panel-title">
              <Icon name="archive" /> Archived
            </h2>
            <div className="dash-panel-body">
              <ul className="member-list" aria-label="Archived scenes">
                {archived.map((s) => (
                  <li key={s.id} className="member-row" data-testid="archived-scene">
                    <span>{s.name}</span>
                    {!archivedCampaign && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await callGameApi(`/api/campaigns/${campaign.id}/scenes/${s.id}`, {
                              method: 'PATCH',
                              headers: {
                                'content-type': 'application/json',
                                'if-match': `"${s.version}"`,
                              },
                              body: JSON.stringify({ archived: false }),
                            });
                            done(`“${s.name}” restored.`);
                          } catch (err) {
                            failed(err);
                          }
                        }}
                      >
                        Restore
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
      </div>

      {creating && !archivedCampaign && (
        <Popup label="New scene" onClose={() => setCreating(false)}>
          <NewSceneForm
            campaignId={campaign.id}
            onCreated={(s) => {
              setCreating(false);
              done(`Scene “${s.name}” created.`);
            }}
          />
        </Popup>
      )}
    </div>
  );
}

const STAGE_TEXT: Record<UploadStage, string> = {
  checking: 'Preparing…',
  uploading: 'Uploading…',
  verifying: 'Checking the image…',
  done: 'Uploaded.',
};

function NewSceneForm({
  campaignId,
  onCreated,
}: {
  campaignId: string;
  onCreated: (s: Scene) => void;
}) {
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [width, setWidth] = useState(1500);
  const [height, setHeight] = useState(1000);
  const [stage, setStage] = useState<UploadStage | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per chosen file and one per filled-in form: retries never duplicate.
  const [uploadKey, setUploadKey] = useState(() => crypto.randomUUID());
  const [createKey, setCreateKey] = useState(() => crypto.randomUUID());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      let backgroundAssetId: string | null = null;
      if (file) {
        const asset = await uploadImage({
          campaignId,
          file,
          kind: 'map',
          intendedUse: { type: 'sceneBackground' },
          idempotencyKey: uploadKey,
          onStage: setStage,
          onProgress: setProgress,
        });
        backgroundAssetId = asset.id;
      }
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/scenes`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': createKey },
          body: JSON.stringify({
            name,
            backgroundAssetId,
            ...(backgroundAssetId
              ? {}
              : { dimensions: { widthPixels: width, heightPixels: height } }),
          }),
        },
      );
      onCreated(Scene.parse((json as { data: unknown }).data));
      setName('');
      setFile(null);
      setStage(null);
      setProgress(0);
      setUploadKey(crypto.randomUUID());
      setCreateKey(crypto.randomUUID());
    } catch (err) {
      setError(err instanceof UploadError ? err.message : describeFailure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="new-scene-heading">
      <h2 id="new-scene-heading">
        <Icon name="plus" /> New scene
      </h2>
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="scene-name">Scene name</label>
          <input
            id="scene-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setCreateKey(crypto.randomUUID());
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="scene-map">Map image (PNG, JPEG or WebP, up to 25 MiB)</label>
          <input
            id="scene-map"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setUploadKey(crypto.randomUUID());
              setCreateKey(crypto.randomUUID());
              setStage(null);
            }}
          />
          <p className="hint" data-testid="spoiler-notice">
            Players&apos; browsers receive the <strong>whole image</strong> once a scene is in play
            — fog only covers it on screen. Keep secret rooms off this image: use spoiler-safe art,
            or a separate scene you reveal later.
          </p>
        </div>
        {!file && (
          <div className="field-row">
            <div className="field">
              <label htmlFor="scene-width">Width (px)</label>
              <input
                id="scene-width"
                type="number"
                min={1}
                max={16384}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="scene-height">Height (px)</label>
              <input
                id="scene-height"
                type="number"
                min={1}
                max={16384}
                value={height}
                onChange={(e) => setHeight(Number(e.target.value))}
              />
            </div>
          </div>
        )}
        {stage && (
          <div className="upload-progress" role="status" aria-live="polite">
            <progress
              max={1}
              value={stage === 'uploading' ? progress : stage === 'checking' ? 0 : 1}
              aria-label="Upload progress"
            />{' '}
            <span>{STAGE_TEXT[stage]}</span>
          </div>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Working…' : 'Create scene'}
        </button>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

function SceneCard({
  campaignId,
  scene: s,
  readOnly,
  onSaved,
  onArchived,
  onError,
  onStale,
}: {
  campaignId: string;
  scene: Scene;
  readOnly: boolean;
  onSaved: () => void;
  onArchived: () => void;
  onError: (err: unknown) => void;
  onStale: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [grid, setGrid] = useState(s.grid);
  const [name, setName] = useState(s.name);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setGrid(s.grid);
    setName(s.name);
  }, [s]);
  const close = () => {
    setGrid(s.grid);
    setName(s.name);
    setEditing(false);
  };
  const shown = editing ? grid : s.grid;
  const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await callGameApi(`/api/campaigns/${campaignId}/scenes/${s.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'if-match': `"${s.version}"` },
        body: JSON.stringify({
          ...(name.trim() && name.trim() !== s.name ? { name: name.trim() } : {}),
          grid: {
            cellPixels: grid.cellPixels,
            originX: grid.originX,
            originY: grid.originY,
            unitsPerCell: grid.unitsPerCell,
            unitLabel: grid.unitLabel,
          },
        }),
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 412) await onStale();
      else onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="scene-card" aria-labelledby={`scene-${s.id}`} data-testid="scene-card">
      <MapPreview
        campaignId={campaignId}
        assetId={s.backgroundAssetId}
        width={s.dimensions.widthPixels}
        height={s.dimensions.heightPixels}
        cellPixels={shown.cellPixels}
        originX={shown.originX}
        originY={shown.originY}
      />
      <div className="scene-card-body">
        <h3 id={`scene-${s.id}`}>
          <span className="scene-card-name">{s.name}</span>
          {s.isActive && <span className="chip chip-accent scene-live">In play</span>}
        </h3>
        <p className="scene-card-meta">
          <span>
            {s.dimensions.widthPixels}×{s.dimensions.heightPixels} px
          </span>
          <span data-testid="scene-grid">
            {s.grid.cellPixels} px cells · {s.grid.unitsPerCell} {s.grid.unitLabel}
          </span>
        </p>
      </div>
      <div className="scene-card-actions">
        <Link
          className="button-link"
          href={`/campaigns/${encodeURIComponent(campaignId)}/scenes/${s.id}`}
          aria-label={`Open map view of ${s.name}`}
        >
          <Icon name="search" /> Open
        </Link>
        {!readOnly && (
          <button type="button" onClick={() => setEditing(true)}>
            <Icon name="pencil" /> Edit
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            className="danger subtle-danger"
            disabled={s.isActive || busy}
            title={s.isActive ? 'Switch to another scene before archiving this one.' : undefined}
            onClick={async () => {
              setBusy(true);
              try {
                await callGameApi(`/api/campaigns/${campaignId}/scenes/${s.id}`, {
                  method: 'DELETE',
                });
                onArchived();
              } catch (err) {
                onError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            Archive
          </button>
        )}
      </div>
      {editing && (
        <Popup label={`Edit ${s.name}`} onClose={close} wide>
          <h2 className="grid-popup-title">
            <Icon name="pencil" /> Edit {s.name}
          </h2>
          <div className="scene-edit">
            <MapPreview
              campaignId={campaignId}
              assetId={s.backgroundAssetId}
              width={s.dimensions.widthPixels}
              height={s.dimensions.heightPixels}
              cellPixels={grid.cellPixels}
              originX={grid.originX}
              originY={grid.originY}
            />
            <form className="form grid-form" onSubmit={save} aria-label={`Edit ${s.name}`}>
              <div className="field">
                <label htmlFor={`name-${s.id}`}>Scene name</label>
                <input
                  id={`name-${s.id}`}
                  value={name}
                  maxLength={120}
                  required
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <p className="small muted grid-form-hint">
                Line the grid up with the picture: cell size is how wide one square is, the offsets
                slide the whole grid. The preview above updates as you type.
              </p>
              <div className="field-row">
                <div className="field">
                  <label htmlFor={`cell-${s.id}`}>Cell size (px)</label>
                  <input
                    id={`cell-${s.id}`}
                    type="number"
                    min={8}
                    max={512}
                    step="any"
                    value={grid.cellPixels}
                    onChange={(e) => setGrid({ ...grid, cellPixels: num(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`ox-${s.id}`}>Offset X</label>
                  <input
                    id={`ox-${s.id}`}
                    type="number"
                    min={-512}
                    max={512}
                    step="any"
                    value={grid.originX}
                    onChange={(e) => setGrid({ ...grid, originX: num(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`oy-${s.id}`}>Offset Y</label>
                  <input
                    id={`oy-${s.id}`}
                    type="number"
                    min={-512}
                    max={512}
                    step="any"
                    value={grid.originY}
                    onChange={(e) => setGrid({ ...grid, originY: num(e.target.value) })}
                  />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label htmlFor={`units-${s.id}`}>Each cell is</label>
                  <input
                    id={`units-${s.id}`}
                    type="number"
                    min={0.01}
                    step="any"
                    value={grid.unitsPerCell}
                    onChange={(e) => setGrid({ ...grid, unitsPerCell: num(e.target.value) })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`unit-${s.id}`}>Unit</label>
                  <input
                    id={`unit-${s.id}`}
                    value={grid.unitLabel}
                    maxLength={16}
                    onChange={(e) => setGrid({ ...grid, unitLabel: e.target.value })}
                  />
                </div>
              </div>
              <div className="actions">
                <button type="submit" className="primary" disabled={busy}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
                <button type="button" disabled={busy} onClick={close}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </Popup>
      )}
    </article>
  );
}
