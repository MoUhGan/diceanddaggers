'use client';

import { Icon } from '../../../../../features/ui/icon';
import { AssetAccess, CampaignDetail, Scene } from '@vtt/shared';
import type { MapSceneView } from '@vtt/map-renderer';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { MapBoard } from '../../../../../features/map/map-board';
import { SceneSide } from '../../../../../features/scenes/scene-side';
import { callGameApi, GameApiError } from '../../../../../lib/game-api';

/**
 * DM map view of one scene (T2.30): the full PixiJS board with pan, zoom, fit and full
 * screen. Scene managers only — the server decides (`canManageScenes`). Live play for
 * everyone arrives with the per-viewer snapshot and socket rooms (T2.31–T2.32).
 */
export function SceneMapView({ campaignId, sceneId }: { campaignId: string; sceneId: string }) {
  const [scene, setScene] = useState<Scene | null>(null);
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'missing' | 'forbidden' | 'error' | 'ready'>(
    'loading',
  );
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;

  const bgId = scene?.backgroundAssetId ?? null;
  useEffect(() => {
    if (!bgId) return;
    let cancelled = false;
    callGameApi(`${base}/assets/${bgId}/access`)
      .then((a) => {
        if (!cancelled) setBackgroundUrl(AssetAccess.parse((a.json as { data: unknown }).data).url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [base, bgId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const d = await callGameApi(base);
        const c = CampaignDetail.parse((d.json as { data: unknown }).data);
        if (!c.canManageScenes) {
          if (!cancelled) setState('forbidden');
          return;
        }
        const s = await callGameApi(`${base}/scenes/${encodeURIComponent(sceneId)}`);
        const loaded = Scene.parse((s.json as { data: unknown }).data);
        let url: string | null = null;
        if (loaded.backgroundAssetId) {
          // A short-lived authorized URL, used once to load the image; never stored.
          const a = await callGameApi(`${base}/assets/${loaded.backgroundAssetId}/access`);
          url = AssetAccess.parse((a.json as { data: unknown }).data).url;
        }
        if (cancelled) return;
        setScene(loaded);
        setBackgroundUrl(url);
        setState('ready');
      } catch (err) {
        if (cancelled) return;
        setState(err instanceof GameApiError && err.failure.status === 404 ? 'missing' : 'error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base, sceneId]);

  const view = useMemo<MapSceneView | null>(
    () =>
      scene && {
        widthPixels: scene.dimensions.widthPixels,
        heightPixels: scene.dimensions.heightPixels,
        grid:
          scene.grid.type === 'square'
            ? {
                cellPixels: scene.grid.cellPixels,
                originX: scene.grid.originX,
                originY: scene.grid.originY,
              }
            : null,
        backgroundUrl,
      },
    [scene, backgroundUrl],
  );

  const back = (
    <Link href={`/campaigns/${encodeURIComponent(campaignId)}/scenes`}>Back to scenes</Link>
  );
  if (state === 'loading') return <p className="muted">Loading map…</p>;
  if (state === 'missing') {
    return (
      <div data-testid="scene-missing">
        <h1>Scene not found</h1>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (state === 'forbidden') {
    return (
      <div>
        <h1>Map view</h1>
        <p className="muted">Only the DM (or a co-DM allowed to manage scenes) can open this.</p>
        <Link href={`/campaigns/${encodeURIComponent(campaignId)}`}>Back to the campaign</Link>
      </div>
    );
  }
  if (state === 'error' || !scene || !view) {
    return (
      <div>
        <p role="alert" className="alert">
          Could not load this scene. Try again shortly.
        </p>
        {back}
      </div>
    );
  }
  return (
    <section aria-labelledby="scene-title" className="scene-page">
      <div className="scene-workspace">
        <div className="scene-workspace-map">
          <div className="scene-page-head">
            <Link
              href={`/campaigns/${encodeURIComponent(campaignId)}/scenes`}
              className="scene-back"
            >
              <Icon name="arrow-left" /> Scenes
            </Link>
            <h1 id="scene-title">{scene.name}</h1>
            <p className="muted small scene-page-info">
              {scene.dimensions.widthPixels} × {scene.dimensions.heightPixels} px ·{' '}
              {scene.grid.type === 'square'
                ? `square grid, ${scene.grid.cellPixels} px cells (${scene.grid.unitsPerCell} ${scene.grid.unitLabel} each)`
                : 'hex grid — the hex overlay arrives in a later phase'}
            </p>
          </div>
          <MapBoard view={view} title={scene.name} />
        </div>
        <SceneSide campaignId={campaignId} scene={scene} onScene={setScene} />
      </div>
    </section>
  );
}
