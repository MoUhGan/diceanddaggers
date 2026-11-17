'use client';

import {
  cellAt,
  gridDistanceCells,
  sceneGridBounds,
  snapCenter,
  type Point,
} from '@vtt/game-engine';
import type { MapSceneView, RenderObject, RenderToken } from '@vtt/map-renderer';
import {
  ActorListResponse,
  AssetAccess,
  SceneListResponse,
  TOKEN_SIZE_VALUES,
  type ActorSummary,
  type Scene,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapBoard, type MapBoardTokens } from '../../../../features/map/map-board';
import {
  useCampaignLive,
  type AnyObject,
  type AnyToken,
  type CommandResult,
  type LiveStatus,
} from '../../../../features/live/use-campaign-live';
import { callGameApi } from '../../../../lib/game-api';
import { AddToMap, LayerLocks, ObjectList, ObjectPanel, toRenderObject } from './map-objects';
import { ChatPanel } from './chat';
import { CombatPanel } from './combat';
import { DicePanel } from './dice';
import { FogControls } from './fog';
import { Party } from './party';

/**
 * The live table (T2.32; tokens T2.34; map objects and layer locks T2.35). Everyone sees
 * the scene in play, its tokens and map objects,
 * each exactly as the server projected them for this viewer. Moves are requests: the token
 * is shown at its new spot at once, then confirmed by the server — or put back with a
 * message if refused. DM controls appear only when the snapshot says `canManageScenes`.
 */

const STATUS_TEXT: Record<LiveStatus, string> = {
  connecting: 'Connecting…',
  syncing: 'Catching up…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  gone: 'Not available',
  'not-ready': 'Not ready yet',
  'signed-out': 'Signed out',
  error: 'Connection problem',
};

const cellText = (p: Point) => {
  const c = cellAt(p);
  return `square ${c.col}, ${c.row}`;
};

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

/**
 * Put MY chosen character on the scene in play (T2.17). Hidden once it is there — the
 * snapshot tells this player which token is theirs, so a reload or reconnect never offers a
 * second one, and the server refuses duplicates anyway.
 */
function PlaceMine({
  character,
  onScene,
  command,
  onDone,
}: {
  character: { id: string; name: string };
  onScene: boolean;
  command: Command;
  onDone: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (onScene) return null;
  return (
    <section aria-labelledby="place-mine-heading" data-testid="place-mine">
      <h2 id="place-mine-heading" className="small">
        Your character
      </h2>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void command('token.place_own', {}).then((r) => {
            setBusy(false);
            onDone(r.ok ? null : r.message);
          });
        }}
      >
        {busy ? 'Placing…' : `Place ${character.name} on the map`}
      </button>
    </section>
  );
}

export function LiveTable({ campaignId }: { campaignId: string }) {
  const {
    status,
    snapshot,
    ghosts,
    presence,
    rolls,
    messages,
    combat,
    pings,
    ping,
    activate,
    command,
    preview,
    patchToken,
  } = useCampaignLive(campaignId);
  const scene = snapshot?.scene ?? null;
  const canManage = snapshot?.viewer.canManageScenes ?? false;
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;
  const tokens: AnyToken[] = useMemo(() => snapshot?.tokens ?? [], [snapshot]);
  const objects: AnyObject[] = useMemo(() => snapshot?.objects ?? [], [snapshot]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlyMap<string, Point>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const selected = tokens.find((t) => t.id === selectedId) ?? null;
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const selectedObject = objects.find((o) => o.id === selectedObjectId) ?? null;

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

  const dmLayerIds = useMemo(
    () =>
      new Set((scene?.layers ?? []).filter((l) => l.defaultVisibility === 'dm').map((l) => l.id)),
    [scene],
  );
  const renderTokens = useMemo<RenderToken[]>(
    () =>
      tokens.map((t) => ({
        id: t.id,
        label: t.label,
        position: pending.get(t.id) ?? t.position,
        size: t.size,
        rotation: t.rotation,
        draggable: t.controlledByViewer,
        mine: !canManage && t.controlledByViewer,
        hiddenFromPlayers:
          'visibility' in t ? t.visibility !== 'party' || dmLayerIds.has(t.layerId) : false,
      })),
    [tokens, pending, canManage, dmLayerIds],
  );

  const renderObjects = useMemo<RenderObject[]>(
    () => objects.map((o) => toRenderObject(o, dmLayerIds)),
    [objects, dmLayerIds],
  );

  const move = useCallback(
    async (id: string, target: Point) => {
      const t = tokens.find((x) => x.id === id);
      if (!t || t.version === undefined) return;
      if (t.position.x === target.x && t.position.y === target.y) return;
      setPending((p) => new Map(p).set(id, target)); // shown at once, confirmed by the server
      const r = await command('token.move', { tokenId: id, position: target }, t.version);
      if (r.ok && r.resourceVersion !== null) {
        patchToken(id, { position: target, version: r.resourceVersion });
      }
      setPending((p) => {
        const next = new Map(p);
        next.delete(id);
        return next;
      });
      setNotice(r.ok ? null : r.message);
    },
    [tokens, command, patchToken],
  );

  const sceneFog = scene?.fog ?? null;
  const fogView = useMemo(
    () =>
      sceneFog
        ? { enabled: sceneFog.enabled, reveals: sceneFog.reveals, opaque: !canManage }
        : null,
    [sceneFog, canManage],
  );
  // Map tools (MVP-4/5). While one is active, clicks on the map go to it, not to selection.
  //   fog (DM): two clicks = the corners of an area to reveal;
  //   ruler: two clicks = a measured line (a third starts over); ping: one click.
  const [tool, setTool] = useState<'none' | 'fog' | 'ruler' | 'ping'>('none');
  const [fogCorner, setFogCorner] = useState<{ col: number; row: number } | null>(null);
  const [measure, setMeasure] = useState<{ from: Point; to: Point | null } | null>(null);
  const chooseTool = useCallback((t: 'none' | 'fog' | 'ruler' | 'ping') => {
    setTool((cur) => (cur === t ? 'none' : t));
    setFogCorner(null);
    setMeasure(null);
  }, []);
  const center = (c: { col: number; row: number }): Point => ({ x: c.col + 0.5, y: c.row + 0.5 });
  const fogPick = useCallback(
    (c: { col: number; row: number }) => {
      if (!scene) return;
      if (tool === 'ping') {
        ping(scene.id, center(c));
        return;
      }
      if (tool === 'ruler') {
        setMeasure((m) =>
          m && !m.to ? { from: m.from, to: center(c) } : { from: center(c), to: null },
        );
        return;
      }
      if (tool !== 'fog') return;
      if (!fogCorner) {
        setFogCorner(c);
        return;
      }
      const x = Math.min(fogCorner.col, c.col);
      const y = Math.min(fogCorner.row, c.row);
      setFogCorner(null);
      void command('fog.update', {
        sceneId: scene.id,
        change: {
          op: 'reveal',
          x,
          y,
          w: Math.abs(fogCorner.col - c.col) + 1,
          h: Math.abs(fogCorner.row - c.row) + 1,
        },
      }).then((r) => {
        if (!r.ok) setNotice(r.message);
      });
    },
    [tool, fogCorner, scene, command, ping],
  );
  const scenePings = useMemo(
    () => (scene ? pings.filter((p) => p.sceneId === scene.id).map((p) => p.position) : []),
    [pings, scene],
  );
  const measureLine = useMemo(
    () => (measure?.to ? { from: measure.from, to: measure.to } : null),
    [measure],
  );
  const measured =
    measureLine && scene
      ? `${gridDistanceCells(measureLine.from, measureLine.to) * scene.grid.unitsPerCell} ${scene.grid.unitLabel}`
      : null;
  const board = useMemo<MapBoardTokens>(
    () => ({
      tokens: renderTokens,
      selectedId,
      objects: renderObjects,
      selectedObjectId,
      ghosts,
      fog: fogView,
      onCellClick: fogPick,
      toolActive: tool !== 'none',
      measure: measureLine,
      pings: scenePings,
      onSelect: setSelectedId,
      onDrag: (id, target) => preview(id, target),
      onDrop: (id, target) => void move(id, target),
      onNudge: (id, dx, dy) => {
        const t = renderTokens.find((x) => x.id === id);
        if (t) void move(id, { x: t.position.x + dx, y: t.position.y + dy });
      },
    }),
    [
      renderTokens,
      selectedId,
      renderObjects,
      selectedObjectId,
      ghosts,
      fogView,
      fogPick,
      tool,
      measureLine,
      scenePings,
      preview,
      move,
    ],
  );

  if (status === 'not-ready') {
    return (
      <div data-testid="live-not-ready">
        <h1>Your character is not ready for play yet</h1>
        <p>
          You can join the table once your character is ready
          {' — '}or the DM lets you play with it before it is finished.
        </p>
        <Link
          href={`/campaigns/${encodeURIComponent(campaignId)}/lobby`}
          className="button-link primary"
        >
          See what is missing
        </Link>
      </div>
    );
  }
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
      {snapshot && <Party campaignId={campaignId} presence={presence} />}
      {snapshot && (
        <CombatPanel
          combat={combat}
          command={command}
          canStart={snapshot.viewer.role === 'dm' || snapshot.viewer.role === 'co_dm'}
          canAct={snapshot.viewer.role !== 'spectator'}
        />
      )}
      {snapshot && (
        <DicePanel rolls={rolls} command={command} canRoll={snapshot.viewer.role !== 'spectator'} />
      )}
      {snapshot && (
        <ChatPanel
          campaignId={campaignId}
          messages={messages}
          command={command}
          canPost={snapshot.viewer.role !== 'spectator'}
        />
      )}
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
      {notice && (
        <p role="alert" className="alert" data-testid="table-notice">
          {notice}
        </p>
      )}
      {view && scene ? (
        <div className="table-layout">
          <MapBoard key={scene.id} view={view} title={scene.name} live={board} />
          <aside className="table-side" aria-label="Table tools">
            <section aria-labelledby="tools-heading" className="stack">
              <h2 id="tools-heading" className="small">
                Map tools
              </h2>
              <div className="row" role="group" aria-label="Map tools">
                <button
                  type="button"
                  aria-pressed={tool === 'ruler'}
                  onClick={() => chooseTool('ruler')}
                >
                  Ruler
                </button>
                {snapshot?.viewer.role !== 'spectator' && (
                  <button
                    type="button"
                    aria-pressed={tool === 'ping'}
                    onClick={() => chooseTool('ping')}
                  >
                    Ping
                  </button>
                )}
              </div>
              {tool === 'ruler' && (
                <p className="small" role="status" data-testid="ruler-readout">
                  {measured
                    ? `Distance: ${measured} (click again to start over)`
                    : measure
                      ? 'Now click where to measure to.'
                      : 'Click where to measure from.'}
                </p>
              )}
              {tool === 'ping' && (
                <p className="small muted" role="status">
                  Click the map to point at a spot for everyone.
                </p>
              )}
            </section>
            {!canManage && snapshot?.viewer.character && (
              <PlaceMine
                character={snapshot.viewer.character}
                onScene={tokens.some((t) => t.actorId === snapshot.viewer.character?.id)}
                command={command}
                onDone={setNotice}
              />
            )}
            {canManage && (
              <FogControls
                scene={scene}
                command={command}
                onDone={setNotice}
                mode={tool === 'fog'}
                corner={fogCorner}
                setMode={(on) => chooseTool(on ? 'fog' : 'none')}
              />
            )}
            {canManage && <LayerLocks scene={scene} command={command} onDone={setNotice} />}
            {canManage && <AddToken scene={scene} command={command} onDone={setNotice} />}
            {canManage && <AddToMap scene={scene} command={command} onDone={setNotice} />}
            {canManage && selectedObject && (
              <ObjectPanel
                key={selectedObject.id}
                object={selectedObject}
                dmLayerIds={dmLayerIds}
                command={command}
                onDone={setNotice}
                onClose={() => setSelectedObjectId(null)}
              />
            )}
            {selected && (
              <TokenPanel
                key={selected.id}
                token={selected}
                canManage={canManage}
                base={base}
                command={command}
                onDone={setNotice}
                onClose={() => setSelectedId(null)}
              />
            )}
            <TokenList
              tokens={tokens}
              canManage={canManage}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
            <ObjectList
              objects={objects}
              dmLayerIds={dmLayerIds}
              selectedId={selectedObjectId}
              onSelect={canManage ? setSelectedObjectId : null}
            />
          </aside>
        </div>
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

/** Screen-reader friendly list of what is on the table (the canvas itself is not). */
function TokenList({
  tokens,
  canManage,
  selectedId,
  onSelect,
}: {
  tokens: AnyToken[];
  canManage: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <section aria-labelledby="token-list-heading">
      <h2 id="token-list-heading" className="small">
        On the table ({tokens.length})
      </h2>
      <ul className="plain" data-testid="token-list">
        {tokens.map((t) => (
          <li key={t.id} data-token-id={t.id}>
            <button
              type="button"
              className="link-button"
              aria-pressed={t.id === selectedId}
              onClick={() => onSelect(t.id)}
            >
              {t.label || 'Unnamed token'}
            </button>{' '}
            <span className="muted small" data-testid="token-cell">
              {cellText(t.position)}
            </span>
            {!canManage && t.controlledByViewer && <span className="chip small">yours</span>}
            {'visibility' in t && t.visibility !== 'party' && (
              <span className="chip chip-muted small">hidden</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddToken({
  scene,
  command,
  onDone,
}: {
  scene: Scene;
  command: Command;
  onDone: (msg: string | null) => void;
}) {
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const place = async () => {
    // Start in the middle of the map; the DM then drags it where it belongs.
    const b = sceneGridBounds(scene.dimensions, {
      cellPixels: scene.grid.cellPixels,
      originX: scene.grid.originX,
      originY: scene.grid.originY,
    });
    const centre = snapCenter(
      { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
      { width: 1, height: 1 },
    );
    setBusy(true);
    const r = await command('token.create', {
      sceneId: scene.id,
      label: label.trim(),
      position: centre,
    });
    setBusy(false);
    onDone(r.ok ? null : r.message);
    if (r.ok) setLabel('');
  };
  return (
    <form
      className="stack"
      aria-label="Add a token"
      onSubmit={(e) => {
        e.preventDefault();
        void place();
      }}
    >
      <label>
        New token name{' '}
        <input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <button type="submit" disabled={busy}>
        Add token
      </button>
    </form>
  );
}

function TokenPanel({
  token,
  canManage,
  base,
  command,
  onDone,
  onClose,
}: {
  token: AnyToken;
  canManage: boolean;
  base: string;
  command: Command;
  onDone: (msg: string | null) => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(token.label);
  const [busy, setBusy] = useState(false);
  const [actors, setActors] = useState<ActorSummary[] | null>(null);
  const manager = 'visibility' in token ? token : null;

  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    callGameApi(`${base}/actors`)
      .then((r) => {
        if (!cancelled) setActors(ActorListResponse.parse(r.json).data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canManage, base]);

  const update = async (changes: Record<string, unknown>) => {
    if (token.version === undefined) return;
    setBusy(true);
    const r = await command('token.update', { tokenId: token.id, changes }, token.version);
    setBusy(false);
    onDone(r.ok ? null : r.message);
  };
  const remove = async () => {
    setBusy(true);
    const r = await command('token.delete', { tokenId: token.id }, token.version);
    setBusy(false);
    onDone(r.ok ? null : r.message);
    if (r.ok) onClose();
  };

  return (
    <section className="card" aria-labelledby="token-panel-heading" data-testid="token-panel">
      <h2 id="token-panel-heading" className="small">
        {token.label || 'Unnamed token'} <span className="muted">({cellText(token.position)})</span>
      </h2>
      {token.controlledByViewer ? (
        <p className="row">
          <button
            type="button"
            disabled={busy}
            onClick={() => void update({ rotation: token.rotation - 45 })}
          >
            Turn left
          </button>{' '}
          <button
            type="button"
            disabled={busy}
            onClick={() => void update({ rotation: token.rotation + 45 })}
          >
            Turn right
          </button>
        </p>
      ) : (
        <p className="muted small">You can look, but this token is not yours to move.</p>
      )}
      {canManage && manager && (
        <div className="stack">
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void update({ label: label.trim() });
            }}
          >
            <label>
              Name{' '}
              <input value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>{' '}
            <button type="submit" disabled={busy || label.trim() === token.label}>
              Rename
            </button>
          </form>
          <label>
            Size{' '}
            <select
              value={String(token.size.width)}
              disabled={busy}
              onChange={(e) => {
                const v = Number(e.target.value);
                void update({ size: { width: v, height: v } });
              }}
            >
              {TOKEN_SIZE_VALUES.map((v) => (
                <option key={v} value={v}>
                  {v === 0.5 ? 'Tiny (½ square)' : `${v} × ${v} squares`}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={manager.visibility !== 'party'}
              disabled={busy}
              onChange={(e) => void update({ visibility: e.target.checked ? 'dm' : 'party' })}
            />{' '}
            Hidden from players
          </label>
          <label>
            <input
              type="checkbox"
              checked={manager.isLocked}
              disabled={busy}
              onChange={(e) => void update({ isLocked: e.target.checked })}
            />{' '}
            Locked (players cannot move it)
          </label>
          <label>
            Belongs to{' '}
            <select
              data-testid="token-actor"
              value={manager.actorId ?? ''}
              disabled={busy || !actors}
              onChange={(e) => void update({ actorId: e.target.value || null })}
            >
              <option value="">Nobody (DM only)</option>
              {(actors ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.ownerDisplayName ? ` — ${a.ownerDisplayName}` : ''}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
            Remove token
          </button>
        </div>
      )}
      <p>
        <button type="button" className="link-button" onClick={onClose}>
          Close
        </button>
      </p>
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
