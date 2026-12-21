'use client';

import type { Camera, Cell, CellRect, Point } from '@vtt/game-engine';
import type {
  AoeTemplate,
  AreaTool,
  MoveRange,
  RangeRings,
  MapRenderer,
  MapSceneView,
  RenderFog,
  RenderObject,
  RenderToken,
  StartMark,
} from '@vtt/map-renderer';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The PixiJS map board (T2.30; MAP_ENGINE §4, UI_UX_SPEC map controls). React owns the
 * DOM shell, the toolbar and the readouts; one long-lived Pixi app owns the canvas. The
 * renderer is loaded with a dynamic import so it never runs on the server.
 *
 * Camera moves are local only. Keyboard: + / − zoom, 0 fit, F fullscreen, arrows pan —
 * only while the board itself has focus, so typing elsewhere is never intercepted.
 * With a token selected that you control, arrows move it one cell instead (T2.34) and
 * Escape clears the selection. Token moves are REQUESTS (`onDrop` / `onNudge`); the
 * parent sends them to the server and redraws from what the server answers.
 */

export type MapBoardTokens = {
  tokens: readonly RenderToken[];
  selectedId: string | null;
  /** Map objects (T2.35), drawn under the tokens; selected from the side list. */
  objects: readonly RenderObject[];
  selectedObjectId: string | null;
  ghosts: ReadonlyMap<string, Point>;
  /** Fog lite (MVP-4); null = none. */
  fog?: RenderFog | null;
  onSelect: (id: string | null) => void;
  /** DM: Shift/Ctrl-click adds or removes a token from the group selection. */
  onGroupToggle?: ((id: string) => void) | undefined;
  onDrag: (id: string, target: Point | null) => void;
  onDrop: (id: string, target: Point) => void;
  /** A token was set down after being lifted (the tock). */
  onLand?: ((id: string) => void) | undefined;
  /** A click on the map while a tool is active: the cell clicked (fog, ruler, ping). */
  onCellClick?: (cell: Cell) => void;
  /** A tool is active: clicks (even on tokens) go to onCellClick instead of selecting. */
  toolActive?: boolean;
  /** Fog brush (DM): press and drag a box on the map to reveal or hide it. */
  areaTool?: AreaTool | null;
  /** Cells across for a freehand brush; 0 (the default) draws a box. */
  brushSize?: number;
  /** The cells painted with the brush. */
  onPaint?: ((cells: CellRect[], mode: AreaTool) => void) | undefined;
  /** The box drawn with areaTool, corners inclusive. */
  onArea?: ((from: Cell, to: Cell, mode: AreaTool) => void) | undefined;
  /** Tracer on (DM, owner request 2026-12-19): press and drag leaves a fading line. */
  traceTool?: boolean;
  /** Points of the line this viewer is tracing, to send to the table. */
  onTrace?: ((traceId: string, points: Point[]) => void) | undefined;
  /** Other people's traces: subscribe, get their points; returns how to stop. */
  traceFeed?: ((fn: (traceId: string, points: Point[]) => void) => () => void) | undefined;
  /** Ruler line (grid units), or null. */
  measure?: { from: Point; to: Point } | null;
  /** An area-of-effect template being placed, or null. */
  template?: AoeTemplate | null;
  /** Squares the acting token can still reach this turn. */
  moveRange?: MoveRange | null;
  /** Range rings of the attack or spell being aimed. */
  rangeRings?: RangeRings | null;
  /** The cell under the pointer (aiming follows it). */
  onHoverCell?: ((cell: Cell | null) => void) | undefined;
  /** The token under the mouse (null: none). */
  onHoverToken?: ((tokenId: string | null) => void) | undefined;
  /** Pings to show now (grid units). */
  pings?: readonly Point[];
  /** Hero and enemy start spots to mark (the DM only). */
  startMarks?: readonly StartMark[];
  /** Move the selected token by whole cells (keyboard). */
  onNudge: (id: string, dx: number, dy: number) => void;
  /**
   * Something dragged in from outside the map (a combatant, owner request 2026-11-18),
   * dropped on a cell. The payload is the MAP_DROP_TYPE data string.
   */
  onExternalDrop?: ((payload: string, cell: Cell) => void) | undefined;
};

/** Drag-and-drop data type for things that can be dropped onto the map. */
export const MAP_DROP_TYPE = 'application/x-vtt-combatant';

const ZOOM_STEP = 1.25;
const KEY_PAN_PX = 80;
/** Per-viewer convenience: the lock is remembered in this browser only. */
const LOCK_KEY = 'vtt.map.viewLocked';
const readLock = (): boolean => {
  try {
    return window.localStorage.getItem(LOCK_KEY) === '1';
  } catch {
    return false;
  }
};

type Status = 'starting' | 'ready' | 'unsupported';
const MAP_LOST = 'The map keeps losing its graphics. Close other tabs, then try again.';

export function MapBoard({
  view,
  title,
  live,
  fullscreenControl,
}: {
  view: MapSceneView;
  title: string;
  live?: MapBoardTokens;
  /**
   * The page owns full screen instead of the board (the table page puts map AND side
   * panel in full screen). Without it, the board makes only itself full screen.
   */
  fullscreenControl?: { active: boolean; toggle: () => void };
}) {
  // Latest callbacks for the long-lived renderer (it is created once per mount).
  const liveRef = useRef(live);
  liveRef.current = live;
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<MapRenderer | null>(null);
  const [status, setStatus] = useState<Status>('starting');
  const [camera, setCamera] = useState<Camera | null>(null);
  const [cell, setCell] = useState<Cell | null>(null);
  const cellRef = useRef<Cell | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ownFullscreen, setFullscreen] = useState(false);
  const fullscreen = fullscreenControl ? fullscreenControl.active : ownFullscreen;
  const [locked, setLocked] = useState(false);
  useEffect(() => setLocked(readLock()), []);
  useEffect(() => {
    if (status === 'ready') rendererRef.current?.setViewLocked(locked);
  }, [status, locked]);
  const toggleLock = useCallback(() => {
    setLocked((was) => {
      const next = !was;
      try {
        window.localStorage.setItem(LOCK_KEY, next ? '1' : '0');
      } catch {
        // storage blocked: the lock still works for this page
      }
      return next;
    });
  }, []);

  // The browser may take the map's graphics away (too many in use, the graphics card reset).
  // The map is then built again by itself; after three times in a minute it asks first.
  const [generation, setGeneration] = useState(0);
  const lossesRef = useRef<number[]>([]);
  const rebuild = useCallback(() => {
    setProblem(null);
    setStatus('starting');
    setGeneration((g) => g + 1);
  }, []);

  // One Pixi app per mounted board. Strict-mode double mounts are handled by destroying
  // an app whose effect was already cleaned up by the time its async init finished.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let renderer: MapRenderer | null = null;
    import('@vtt/map-renderer/browser')
      .then(({ createMapRenderer }) =>
        createMapRenderer(host, {
          onCamera: (c) => setCamera(c),
          onTokenSelect: (id, additive) => {
            const live = liveRef.current;
            if (live?.toolActive && cellRef.current) {
              live.onCellClick?.(cellRef.current);
              return;
            }
            if (additive && id && live?.onGroupToggle) {
              live.onGroupToggle(id);
              return;
            }
            live?.onSelect(id);
          },
          onTokenDrag: (id, t) => liveRef.current?.onDrag(id, t),
          onTokenDrop: (id, t) => liveRef.current?.onDrop(id, t),
          onTokenLand: (id) => liveRef.current?.onLand?.(id),
          onArea: (from, to, mode) => liveRef.current?.onArea?.(from, to, mode),
          onPaint: (cells, mode) => liveRef.current?.onPaint?.(cells, mode),
          onTrace: (id, points) => liveRef.current?.onTrace?.(id, points),
          onTokenHover: (id) => liveRef.current?.onHoverToken?.(id),
          onPointerCell: (c) => {
            cellRef.current = c;
            setCell(c);
            liveRef.current?.onHoverCell?.(c);
          },
          onProblem: (p) => {
            if (p === 'background') {
              setProblem('The map image could not be loaded right now.');
              return;
            }
            if (disposed) return;
            const now = Date.now();
            lossesRef.current = [...lossesRef.current.filter((t) => now - t < 60_000), now];
            if (lossesRef.current.length > 3) setProblem(MAP_LOST);
            else window.setTimeout(() => !disposed && rebuild(), 500);
          },
        }),
      )
      .then((r) => {
        if (disposed) {
          r.destroy();
          return;
        }
        renderer = r;
        rendererRef.current = r;
        setStatus('ready');
      })
      .catch(() => {
        if (!disposed) setStatus('unsupported');
      });
    return () => {
      disposed = true;
      rendererRef.current = null;
      try {
        renderer?.destroy();
      } catch {
        // its graphics are already gone
      }
    };
  }, [generation, rebuild]);

  useEffect(() => {
    if (status !== 'ready') return;
    setProblem(null);
    void rendererRef.current?.setScene(view);
  }, [status, view]);

  const tokens = live?.tokens;
  const selectedId = live?.selectedId ?? null;
  const ghosts = live?.ghosts;
  const objects = live?.objects;
  const selectedObjectId = live?.selectedObjectId ?? null;
  const fog = live?.fog ?? null;
  const measure = live?.measure ?? null;
  const pings = live?.pings;
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setMeasure(measure);
  }, [status, view, measure]);
  const template = live?.template ?? null;
  useEffect(() => {
    rendererRef.current?.setTemplate(template);
  }, [status, view, template]);
  const moveRange = live?.moveRange ?? null;
  useEffect(() => {
    rendererRef.current?.setMoveRange(moveRange);
  }, [status, view, moveRange]);
  const rangeRings = live?.rangeRings ?? null;
  useEffect(() => {
    rendererRef.current?.setRangeRings(rangeRings);
  }, [status, view, rangeRings]);
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setPings(pings ?? []);
  }, [status, view, pings]);
  const startMarks = live?.startMarks;
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setStartMarks(startMarks ?? []);
  }, [status, view, startMarks]);
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setFog(fog);
  }, [status, view, fog]);
  const traceTool = live?.traceTool ?? false;
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setTraceTool(traceTool);
  }, [status, view, traceTool]);
  const traceFeed = live?.traceFeed;
  useEffect(() => {
    if (status !== 'ready' || !traceFeed) return;
    return traceFeed((id, points) => rendererRef.current?.addTrace(id, points));
  }, [status, view, traceFeed]);
  const areaTool = live?.areaTool ?? null;
  const brushSize = live?.brushSize ?? 0;
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setAreaTool(areaTool, brushSize);
  }, [status, view, areaTool, brushSize]);
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setObjects(objects ?? [], selectedObjectId);
  }, [status, view, objects, selectedObjectId]);
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setTokens(tokens ?? [], selectedId);
  }, [status, view, tokens, selectedId]);
  useEffect(() => {
    if (status !== 'ready') return;
    rendererRef.current?.setGhosts(ghosts ?? new Map());
  }, [status, view, ghosts]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const zoomIn = useCallback(() => rendererRef.current?.zoomBy(ZOOM_STEP), []);
  const zoomOut = useCallback(() => rendererRef.current?.zoomBy(1 / ZOOM_STEP), []);
  const fit = useCallback(() => rendererRef.current?.fit(), []);
  const externalToggle = fullscreenControl?.toggle;
  const toggleFullscreen = useCallback(() => {
    if (externalToggle) return externalToggle();
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frameRef.current?.requestFullscreen?.().catch(() => undefined);
  }, [externalToggle]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const r = rendererRef.current;
    if (!r) return;
    const act: Record<string, () => void> = {
      '+': zoomIn,
      '=': zoomIn,
      '-': zoomOut,
      '0': fit,
      f: toggleFullscreen,
      F: toggleFullscreen,
      l: toggleLock,
      L: toggleLock,
      ArrowLeft: () => r.panBy(KEY_PAN_PX, 0),
      ArrowRight: () => r.panBy(-KEY_PAN_PX, 0),
      ArrowUp: () => r.panBy(0, KEY_PAN_PX),
      ArrowDown: () => r.panBy(0, -KEY_PAN_PX),
    };
    const sel = live?.tokens.find((t) => t.id === live.selectedId);
    if (sel && live) {
      const steps: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const step = steps[e.key];
      if (step && sel.draggable) {
        e.preventDefault();
        live.onNudge(sel.id, step[0], step[1]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        live.onSelect(null);
        return;
      }
    }
    const fn = act[e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };

  const zoomPct = camera ? Math.round(camera.zoom * 100) : null;
  const ready = status === 'ready';

  return (
    <div
      ref={frameRef}
      className={`map-board${fullscreen ? ' is-fullscreen' : ''}`}
      data-testid="map-board"
      data-status={status}
      data-zoom={camera?.zoom}
      data-center-x={camera?.centerX}
      data-center-y={camera?.centerY}
    >
      <div className="map-toolbar map-view-controls" role="toolbar" aria-label="Map view controls">
        <button
          type="button"
          className={`map-lock${locked ? ' is-locked' : ''}`}
          onClick={toggleLock}
          disabled={!ready}
          aria-pressed={locked}
          aria-label={locked ? 'Unlock the view' : 'Lock the view'}
          title={locked ? 'Unlock the view (L)' : 'Lock the view: no panning or zooming (L)'}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
            <path
              d={locked ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 5.8-1'}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
        </button>
        <button
          type="button"
          onClick={zoomIn}
          disabled={!ready || locked}
          aria-label="Zoom in"
          title="Zoom in (+)"
        >
          +
        </button>
        <button
          type="button"
          onClick={zoomOut}
          disabled={!ready || locked}
          aria-label="Zoom out"
          title="Zoom out (−)"
        >
          −
        </button>
        <button
          type="button"
          onClick={fit}
          disabled={!ready || locked}
          aria-label="Fit"
          title="Fit the whole map (0)"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          disabled={!ready}
          aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
          title={fullscreen ? 'Exit full screen (F)' : 'Full screen (F)'}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d={
                fullscreen
                  ? 'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4'
                  : 'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4'
              }
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
          </svg>
        </button>
        <span className="map-readout muted small" data-testid="map-readout">
          {zoomPct !== null && <>{zoomPct}%</>}
          {cell && (
            <>
              {' · '}Cell {cell.col}, {cell.row}
            </>
          )}
        </span>
      </div>
      <div
        ref={hostRef}
        className="map-canvas-host"
        tabIndex={0}
        role="application"
        aria-label={`Map: ${title}. Drag to pan, scroll to zoom. Keys: plus and minus zoom, 0 fits, F full screen, L locks the view, arrows pan, or move your selected token one square. Escape clears the selection.`}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          if (!liveRef.current?.onExternalDrop) return;
          if (!e.dataTransfer.types.includes(MAP_DROP_TYPE)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          e.currentTarget.classList.add('drop-target');
        }}
        onDragLeave={(e) => e.currentTarget.classList.remove('drop-target')}
        onDrop={(e) => {
          e.currentTarget.classList.remove('drop-target');
          const payload = e.dataTransfer.getData(MAP_DROP_TYPE);
          const handler = liveRef.current?.onExternalDrop;
          if (!payload || !handler || !rendererRef.current) return;
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          const cell = rendererRef.current.cellAtViewportPoint({
            x: e.clientX - box.left,
            y: e.clientY - box.top,
          });
          if (cell) handler(payload, cell);
        }}
      />
      {status === 'starting' && <p className="muted small map-overlay-note">Loading map…</p>}
      {status === 'unsupported' && (
        <p role="alert" className="alert">
          This browser could not start the map view (WebGL is required).
        </p>
      )}
      {problem && (
        <p role="alert" className="alert">
          {problem}{' '}
          {problem === MAP_LOST && (
            <button
              type="button"
              onClick={() => {
                lossesRef.current = [];
                rebuild();
              }}
            >
              Try again
            </button>
          )}
        </p>
      )}
    </div>
  );
}
