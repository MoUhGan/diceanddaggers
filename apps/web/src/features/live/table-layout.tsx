'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';

/**
 * Table page layout controls (owner request 2026-11-19), all per-viewer conveniences kept
 * in this browser only:
 * - a drag bar between the map and the side panel sets how wide each one is;
 * - full screen covers the whole table page (map, side panel, turn pop-ups), and there the side panel
 *   floats over the map: drag it by its title, resize it from its bottom-right corner.
 */

const WIDTH_KEY = 'vtt.table.sideWidth';
const FLOAT_KEY = 'vtt.table.sideFloat';
const MIN_SIDE = 260;
const MAX_SIDE_SHARE = 0.6; // the side panel never takes more than 60% of the table
const DEFAULT_SIDE = 360;
const KEY_STEP = 24;

type Float = { x: number; y: number };

const load = <T,>(key: string, ok: (v: unknown) => v is T): T | null => {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return ok(v) ? v : null;
  } catch {
    return null;
  }
};
const save = (key: string, value: unknown) => {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked: the setting still works for this page
  }
};
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isFloat = (v: unknown): v is Float =>
  typeof v === 'object' && v !== null && isNum((v as Float).x) && isNum((v as Float).y);

export function useTableLayout() {
  const pageRef = useRef<HTMLElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const [sideWidth, setSideWidth] = useState(DEFAULT_SIDE);
  const [float, setFloat] = useState<Float>({ x: 16, y: 16 });
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const w = load(WIDTH_KEY, isNum);
    if (w) setSideWidth(w);
    const f = load(FLOAT_KEY, isFloat);
    if (f) setFloat(f);
  }, []);

  useEffect(() => {
    const onChange = () =>
      setFullscreen(!!pageRef.current && document.fullscreenElement === pageRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const clampWidth = useCallback((w: number) => {
    const total = layoutRef.current?.clientWidth ?? 1200;
    return Math.round(Math.min(Math.max(w, MIN_SIDE), Math.max(MIN_SIDE, total * MAX_SIDE_SHARE)));
  }, []);

  const setWidth = useCallback(
    (w: number) => {
      const next = clampWidth(w);
      setSideWidth(next);
      save(WIDTH_KEY, next);
    },
    [clampWidth],
  );

  // ---- drag bar between map and side panel ----
  const onSplitDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const right = layoutRef.current?.getBoundingClientRect().right ?? window.innerWidth;
    const move = (ev: globalThis.PointerEvent) => setSideWidth(clampWidth(right - ev.clientX));
    const up = (ev: globalThis.PointerEvent) => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      setWidth(right - ev.clientX);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  };
  const onSplitKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') setWidth(sideWidth + KEY_STEP);
    else if (e.key === 'ArrowRight') setWidth(sideWidth - KEY_STEP);
    else return;
    e.preventDefault();
  };
  const splitterProps = {
    className: 'table-splitter',
    role: 'separator',
    'aria-orientation': 'vertical' as const,
    'aria-label': 'Drag to change the map and side panel widths',
    'aria-valuenow': sideWidth,
    tabIndex: 0,
    title: 'Drag to resize (double-click to reset)',
    onPointerDown: onSplitDown,
    onKeyDown: onSplitKey,
    onDoubleClick: () => setWidth(DEFAULT_SIDE),
  };

  // ---- floating side panel in full screen: drag by its title ----
  const onTitleDown = (e: PointerEvent<HTMLElement>) => {
    if (!fullscreen || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, fx: float.x, fy: float.y };
    const place = (ev: globalThis.PointerEvent): Float => {
      const box = layoutRef.current?.getBoundingClientRect();
      const side = sideRef.current?.getBoundingClientRect();
      const maxX = Math.max(0, (box?.width ?? window.innerWidth) - (side?.width ?? 300));
      const maxY = Math.max(0, (box?.height ?? window.innerHeight) - 48);
      return {
        x: Math.min(Math.max(start.fx + ev.clientX - start.x, 0), maxX),
        y: Math.min(Math.max(start.fy + ev.clientY - start.y, 0), maxY),
      };
    };
    const move = (ev: globalThis.PointerEvent) => setFloat(place(ev));
    const up = (ev: globalThis.PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      const end = place(ev);
      setFloat(end);
      save(FLOAT_KEY, end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void pageRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  const layoutStyle: CSSProperties | undefined = fullscreen
    ? undefined
    : { gridTemplateColumns: `minmax(0, 1fr) auto ${sideWidth}px` };
  const sideStyle: CSSProperties | undefined = fullscreen
    ? { left: float.x, top: float.y, width: sideWidth }
    : undefined;

  return {
    pageRef,
    layoutRef,
    sideRef,
    fullscreen,
    toggleFullscreen,
    layoutStyle,
    sideStyle,
    splitterProps,
    titleProps: {
      onPointerDown: onTitleDown,
      title: fullscreen ? 'Drag to move this panel' : undefined,
    },
  };
}
