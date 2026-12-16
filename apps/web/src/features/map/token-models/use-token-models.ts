'use client';

import type { TokenModelManifest } from '@vtt/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadModelManifest } from './manifest';
import type { ModelStageStats, ModelTokenSpec, TokenModelStage, TokenVisual } from './stage';

/**
 * 3D figures on the live table (owner request 2026-12-16). Keeps one TokenModelStage in
 * step with the scene's tokens. Figures are still miniatures (owner request the same day:
 * no walking or actions, like the tabletop game); the map shows a move as the piece being
 * picked up and set down, and down/dead with its usual marks.
 * The stage loads only when a token on the scene actually has a figure.
 */

/** This device's choice (Settings): show 3D figures or the classic flat tokens. */
export const MODELS_PREF_KEY = 'vtt:3d-figures';
export const MODELS_PREF_EVENT = 'vtt:3d-figures-changed';
export function figuresEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  return window.localStorage.getItem(MODELS_PREF_KEY) !== 'off';
}

type TokenLike = {
  id: string;
  modelId?: string | null | undefined;
  position: { x: number; y: number };
  size: { width: number };
};

export type TokenModels = {
  /** A token's live figure (null: draw it flat). */
  visual: (tokenId: string) => TokenVisual | null;
  /** Bumps whenever figures appear or go (put it in the render list's deps). */
  version: number;
  manifest: TokenModelManifest | null;
  stats: () => ModelStageStats | null;
};

export function useTokenModels(
  tokens: readonly TokenLike[],
  states: ReadonlyMap<string, 'down' | 'dead'>,
): TokenModels {
  const stage = useRef<TokenModelStage | null>(null);
  const [manifest, setManifest] = useState<TokenModelManifest | null>(null);
  const [version, setVersion] = useState(0);
  const [enabled, setEnabled] = useState(true);
  const wants = enabled && tokens.some((t) => t.modelId);

  useEffect(() => {
    setEnabled(figuresEnabled());
    const again = () => setEnabled(figuresEnabled());
    window.addEventListener(MODELS_PREF_EVENT, again);
    window.addEventListener('storage', again);
    return () => {
      window.removeEventListener(MODELS_PREF_EVENT, again);
      window.removeEventListener('storage', again);
    };
  }, []);

  // Create the stage the first time a figure is needed; free it when none are, or on leave.
  useEffect(() => {
    if (!wants) return;
    let live = true;
    void (async () => {
      const [m, { TokenModelStage: S }] = await Promise.all([
        loadModelManifest(),
        import('./stage'),
      ]);
      if (!live || !m) return;
      const s = new S(() => setVersion((n) => n + 1), true);
      s.setManifest(m);
      stage.current = s;
      setManifest(m);
      setVersion((n) => n + 1);
    })();
    return () => {
      live = false;
      stage.current?.dispose();
      stage.current = null;
      setVersion((n) => n + 1);
    };
  }, [wants]);

  // Keep the stage's figures matching the tokens.
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    const specs: ModelTokenSpec[] = tokens.flatMap((t) =>
      t.modelId
        ? [{ tokenId: t.id, modelId: t.modelId, footprint: t.size.width, state: states.get(t.id) }]
        : [],
    );
    s.sync(specs);
  }, [tokens, states, manifest]);

  const visual = useCallback((id: string) => stage.current?.visual(id) ?? null, []);
  const stats = useCallback(() => stage.current?.stats() ?? null, []);
  return useMemo(() => ({ visual, version, manifest, stats }), [visual, version, manifest, stats]);
}
