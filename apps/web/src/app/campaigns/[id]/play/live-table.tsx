'use client';

import { AssetAccess, SceneListResponse, type Scene } from '@vtt/shared';
import type { MapSceneView } from '@vtt/map-renderer';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { MapBoard } from '../../../../features/map/map-board';
import { useCampaignLive, type LiveStatus } from '../../../../features/live/use-campaign-live';
import { callGameApi } from '../../../../lib/game-api';

/**
 * The live table (T2.32): everyone in the campaign sees the scene in play, switched live
 * by the DM over the socket. What each person receives is decided by the server
 * (per-viewer snapshot); this page only draws it. DM controls appear only when the
 * server's snapshot says `canManageScenes`.
 */

const STATUS_TEXT: Record<LiveStatus, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  gone: 'Not available',
  'signed-out': 'Signed out',
  error: 'Connection problem',
};

export function LiveTable({ campaignId }: { campaignId: string }) {
  const { status, snapshot, activate } = useCampaignLive(campaignId);
  const scene = snapshot?.scene ?? null;
  const canManage = snapshot?.viewer.canManageScenes ?? false;
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;

  // Background: a short-lived authorized URL fetched per scene; never stored.
  const [bg, setBg] = useState<{ assetId: string; url: string } | null>(null);
  const assetId = scene?.backgroundAssetId ?? null;
  useEffect(() => {
    if (!assetId) return;
    let cancelled = false;
    callGameApi(`${base}/assets/${assetId}/access`)
      .then((r) => {
        const url = AssetAccess.parse((r.json as { data: unknown }).data).url;
        if (!cancelled) setBg({ assetId, url });
      })
      .catch(() => undefined); // the board still shows the grid
    return () => {
      cancelled = true;
    };
  }, [base, assetId]);
  const backgroundUrl = bg && bg.assetId === assetId ? bg.url : null;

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

  if (status === 'gone') {
    return (
      <div data-testid="live-gone">
        <h1>Campaign not available</h1>
        <p className="muted">You are not part of this campaign any more, or it was closed.</p>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (status === 'signed-out') {
    return (
      <div>
        <h1>Signed out</h1>
        <Link href="/login">Sign in again</Link>
      </div>
    );
  }

  return (
    <section aria-labelledby="table-title">
      <p className="small">
        <Link href={`/campaigns/${encodeURIComponent(campaignId)}`}>Back to the campaign</Link>
      </p>
      <h1 id="table-title" data-testid="live-scene-name">
        {scene ? scene.name : 'The table'}
      </h1>
      <p className="chips">
        <span className="chip" data-testid="live-status" data-status={status}>
          {STATUS_TEXT[status]}
        </span>
      </p>
      {canManage && (
        <SceneSwitcher
          base={base}
          activeId={scene?.isActive ? scene.id : null}
          activate={activate}
        />
      )}
      {status === 'error' && (
        <p role="alert" className="alert">
          Could not reach the game. It will retry automatically.
        </p>
      )}
      {view && scene ? (
        <MapBoard key={scene.id} view={view} title={scene.name} />
      ) : (
        snapshot && (
          <p className="muted" data-testid="live-empty">
            {canManage
              ? 'Nothing is in play. Choose a scene to put on the table.'
              : 'Waiting for the DM to put a scene on the table.'}
          </p>
        )
      )}
    </section>
  );
}

function SceneSwitcher({
  base,
  activeId,
  activate,
}: {
  base: string;
  activeId: string | null;
  activate: (sceneId: string | null) => Promise<string | null>;
}) {
  const [scenes, setScenes] = useState<Scene[] | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    callGameApi(`${base}/scenes`)
      .then((r) => {
        if (!cancelled) setScenes(SceneListResponse.parse(r.json).data);
      })
      .catch(() => {
        if (!cancelled) setProblem('Could not load your scenes.');
      });
    return () => {
      cancelled = true;
    };
  }, [base]);

  const run = async (sceneId: string | null) => {
    setBusy(true);
    setProblem(await activate(sceneId));
    setBusy(false);
  };

  return (
    <form
      className="row"
      aria-label="Scene in play"
      onSubmit={(e) => {
        e.preventDefault();
        if (choice) void run(choice);
      }}
    >
      <label>
        Scene{' '}
        <select
          data-testid="scene-choice"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          disabled={!scenes || busy}
        >
          <option value="">Choose a scene…</option>
          {(scenes ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.id === activeId ? ' (in play)' : ''}
            </option>
          ))}
        </select>
      </label>{' '}
      <button type="submit" disabled={!choice || busy || choice === activeId}>
        Put in play
      </button>{' '}
      <button type="button" disabled={busy || !activeId} onClick={() => void run(null)}>
        Clear the table
      </button>
      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}
    </form>
  );
}
