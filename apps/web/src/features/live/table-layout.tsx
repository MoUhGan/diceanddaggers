'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';

/**
 * Table page layout controls (owner request 2026-11-19), all per-viewer conveniences kept
 * in this browser only:
 * - a drag bar between the map and the side panel sets how wide each one is;
 * - full screen covers the whole table page (map, side panel, turn pop-ups); there the
 *   side panel floats over the map, popping up on the right each time: drag it anywhere
 *   by its grip bar or title, resize it from its bottom-right corner.
 */

const WIDTH_KEY = 'vtt.table.sideWidth';
const MIN_SIDE = 260;
const MAX_SIDE_SHARE = 0.6; // the side panel never takes more than 60% of the table
const DEFAULT_SIDE = 360;
const KEY_STEP = 24;

/** Floating panel position inside the table (pixels from its top-left corner). */
type Float = { x: number; y: number };
const FLOAT_GAP = 12;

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

export function useTableLayout() {
  const pageRef = useRef<HTMLElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const [sideWidth, setSideWidth] = useState(DEFAULT_SIDE);
  const [float, setFloat] = useState<Float | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  /** Full screen only: the side panel tucked away to a small tab on the right. */
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const w = load(WIDTH_KEY, isNum);
    if (w) setSideWidth(w);
  }, []);

  useEffect(() => {
    const onChange = () => {
      const on = !!pageRef.current && document.fullscreenElement === pageRef.current;
      setFullscreen(on);
      // Every time full screen opens, the panel pops up on the right (placed once the
      // panel has its full-screen size; until then it is pinned right by CSS).
      setFloat(null);
      setCollapsed(false);
      if (on) {
        requestAnimationFrame(() => {
          const box = layoutRef.current?.clientWidth;
          const w = sideRef.current?.offsetWidth;
          if (box && w) setFloat({ x: Math.max(0, box - w - FLOAT_GAP), y: FLOAT_GAP });
        });
      }
    };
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

  // ---- floating side panel in full screen: drag it anywhere by its grip or title ----
  const INTERACTIVE = 'button, a, input, select, textarea, [role="tab"]';
  const onMoveDown = (e: PointerEvent<HTMLElement>) => {
    if (!fullscreen || e.button !== 0) return;
    if ((e.target as Element).closest(INTERACTIVE)) return;
    e.preventDefault();
    const box0 = layoutRef.current?.getBoundingClientRect();
    const side0 = sideRef.current?.getBoundingClientRect();
    const start = {
      x: e.clientX,
      y: e.clientY,
      fx: side0 && box0 ? side0.left - box0.left : (float?.x ?? 0),
      fy: side0 && box0 ? side0.top - box0.top : (float?.y ?? 0),
    };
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
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-moving-panel');
    };
    document.body.classList.add('is-moving-panel');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void pageRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  const layoutStyle: CSSProperties | undefined = fullscreen
    ? undefined
    : { gridTemplateColumns: `minmax(0, 1fr) auto ${sideWidth}px` };
  const sideStyle: CSSProperties | undefined = !fullscreen
    ? undefined
    : collapsed
      ? { right: FLOAT_GAP, top: FLOAT_GAP }
      : float
        ? { left: float.x, top: float.y, width: sideWidth }
        : { right: FLOAT_GAP, top: FLOAT_GAP, width: sideWidth };

  return {
    pageRef,
    layoutRef,
    sideRef,
    fullscreen,
    toggleFullscreen,
    /** Only meaningful in full screen; the normal layout always shows the panel. */
    collapsed: fullscreen && collapsed,
    setCollapsed,
    layoutStyle,
    sideStyle,
    splitterProps,
    /** Spread on the panel's grip bar and title: drag to move it in full screen. */
    moveProps: {
      onPointerDown: onMoveDown,
      title: fullscreen ? 'Drag to move this panel' : undefined,
    },
  };
}
