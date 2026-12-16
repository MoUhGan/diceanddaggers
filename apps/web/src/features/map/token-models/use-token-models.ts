'use client';

import { HEALTH_BANDS, type CombatView, type TokenModelManifest } from '@vtt/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadModelManifest } from './manifest';
import type { ModelStageStats, ModelTokenSpec, TokenModelStage, TokenVisual } from './stage';

/**
 * 3D figures on the live table (owner request 2026-12-16). Keeps one TokenModelStage in
 * step with the scene's tokens and turns what happens in the game into animation:
 * - a token whose position changes walks there (runs if far) and turns to face that way;
 * - a combatant whose turn log gains an attack plays its attack;
 * - a combatant that loses HP (or drops a health band) flinches;
 * - down or dead holds the death pose.
 * Nothing here is authoritative: positions, HP and deaths come from the server as before.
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
  combat: CombatView | null,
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
      const s = new S(() => setVersion((n) => n + 1));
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

  // Moves: compare with where each token was last time.
  const lastPos = useRef(new Map<string, { x: number; y: number }>());
  useEffect(() => {
    const s = stage.current;
    const next = new Map<string, { x: number; y: number }>();
    for (const t of tokens) {
      next.set(t.id, t.position);
      const was = lastPos.current.get(t.id);
      if (s && was && t.modelId && (was.x !== t.position.x || was.y !== t.position.y)) {
        s.moved(t.id, t.position.x - was.x, t.position.y - was.y);
      }
    }
    lastPos.current = next;
  }, [tokens, manifest]);

  // Attacks and hits, from the combat as the server sends it.
  const lastCombat = useRef(
    new Map<string, { log: number; hp: number | null; band: string | null }>(),
  );
  useEffect(() => {
    const s = stage.current;
    const next = new Map<string, { log: number; hp: number | null; band: string | null }>();
    const bands: readonly string[] = HEALTH_BANDS;
    for (const c of combat?.combatants ?? []) {
      const now = {
        log: c.economy.log.length,
        hp: c.hp ? c.hp.current + c.hp.temp : null,
        band: c.health,
      };
      next.set(c.id, now);
      const was = lastCombat.current.get(c.id);
      if (!s || !was || !c.tokenId) continue;
      const newest = c.economy.log[c.economy.log.length - 1];
      if (now.log > was.log && newest?.kind === 'attack') s.act(c.tokenId, 'attack');
      const hurt =
        (now.hp !== null && was.hp !== null && now.hp < was.hp) ||
        (now.band !== null &&
          was.band !== null &&
          bands.indexOf(now.band) > bands.indexOf(was.band) &&
          bands.indexOf(was.band) >= 0);
      if (hurt) s.act(c.tokenId, 'hit');
    }
    lastCombat.current = next;
  }, [combat, manifest]);

  const visual = useCallback((id: string) => stage.current?.visual(id) ?? null, []);
  const stats = useCallback(() => stage.current?.stats() ?? null, []);
  return useMemo(() => ({ visual, version, manifest, stats }), [visual, version, manifest, stats]);
}
