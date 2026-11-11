'use client';

import type { Camera, Cell } from '@vtt/game-engine';
import type { MapRenderer, MapSceneView } from '@vtt/map-renderer';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The PixiJS map board (T2.30; MAP_ENGINE §4, UI_UX_SPEC map controls). React owns the
 * DOM shell, the toolbar and the readouts; one long-lived Pixi app owns the canvas. The
 * renderer is loaded with a dynamic import so it never runs on the server.
 *
 * Camera moves are local only. Keyboard: + / − zoom, 0 fit, F fullscreen, arrows pan —
 * only while the board itself has focus, so typing elsewhere is never intercepted.
 */

const ZOOM_STEP = 1.25;
const KEY_PAN_PX = 80;

type Status = 'starting' | 'ready' | 'unsupported';

export function MapBoard({ view, title }: { view: MapSceneView; title: string }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<MapRenderer | null>(null);
  const [status, setStatus] = useState<Status>('starting');
  const [camera, setCamera] = useState<Camera | null>(null);
  const [cell, setCell] = useState<Cell | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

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
          onPointerCell: (c) => setCell(c),
          onProblem: (p) =>
            setProblem(
              p === 'background'
                ? 'The map image could not be loaded right now.'
                : 'The graphics context was lost. Reload the page to continue.',
            ),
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
      renderer?.destroy();
    };
  }, []);

  useEffect(() => {
    if (status !== 'ready') return;
    setProblem(null);
    void rendererRef.current?.setScene(view);
  }, [status, view]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const zoomIn = useCallback(() => rendererRef.current?.zoomBy(ZOOM_STEP), []);
  const zoomOut = useCallback(() => rendererRef.current?.zoomBy(1 / ZOOM_STEP), []);
  const fit = useCallback(() => rendererRef.current?.fit(), []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frameRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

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
      ArrowLeft: () => r.panBy(KEY_PAN_PX, 0),
      ArrowRight: () => r.panBy(-KEY_PAN_PX, 0),
      ArrowUp: () => r.panBy(0, KEY_PAN_PX),
      ArrowDown: () => r.panBy(0, -KEY_PAN_PX),
    };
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
      <div className="map-toolbar" role="toolbar" aria-label="Map view controls">
        <button type="button" onClick={zoomIn} disabled={!ready} aria-label="Zoom in">
          +
        </button>
        <button type="button" onClick={zoomOut} disabled={!ready} aria-label="Zoom out">
          −
        </button>
        <button type="button" onClick={fit} disabled={!ready}>
          Fit
        </button>
        <button type="button" onClick={toggleFullscreen} disabled={!ready}>
          {fullscreen ? 'Exit full screen' : 'Full screen'}
        </button>
        <span className="map-readout muted small" data-testid="map-readout">
          {zoomPct !== null && <>Zoom {zoomPct}%</>}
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
        aria-label={`Map: ${title}. Drag to pan, scroll to zoom. Keys: plus and minus zoom, 0 fits, F full screen, arrows pan.`}
        onKeyDown={onKeyDown}
      />
      {status === 'starting' && <p className="muted small map-overlay-note">Loading map…</p>}
      {status === 'unsupported' && (
        <p role="alert" className="alert">
          This browser could not start the map view (WebGL is required).
        </p>
      )}
      {problem && (
        <p role="alert" className="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
