'use client';

import { NO_FIGURE, TOKEN_MODEL_SIZES, type TokenModelEntry } from '@vtt/shared';
import { useEffect, useState } from 'react';
import { choosableModels, loadModelManifest } from './manifest';
import type { ModelStageStats } from './stage';
import { figuresEnabled, MODELS_PREF_EVENT, MODELS_PREF_KEY } from './use-token-models';

const GROUPS: { category: TokenModelEntry['category']; label: string }[] = [
  { category: 'hero', label: 'Heroes' },
  { category: 'enemy', label: 'Monsters' },
  { category: 'boss', label: 'Bosses' },
];

/**
 * Choose a token's 3D figure (owner request 2026-12-16). Players see the hero figures for
 * their own token; the DM sees every figure, and picking a creature also gives the token
 * that creature's size. The server checks both rules again.
 */
export function FigurePicker({
  modelId,
  size,
  canManage,
  busy,
  onChange,
  stats,
}: {
  modelId: string | null;
  size: number;
  canManage: boolean;
  busy: boolean;
  onChange: (changes: Record<string, unknown>) => void;
  stats?: (() => ModelStageStats | null) | undefined;
}) {
  const [models, setModels] = useState<TokenModelEntry[] | null>(null);
  const [all, setAll] = useState<TokenModelEntry[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [perf, setPerf] = useState<ModelStageStats | null>(null);
  useEffect(() => {
    let live = true;
    void loadModelManifest().then((m) => {
      if (!live) return;
      setModels(choosableModels(m, canManage));
      setAll(m?.models ?? []);
    });
    setEnabled(figuresEnabled());
    return () => {
      live = false;
    };
  }, [canManage]);
  useEffect(() => {
    if (!canManage || !stats) return;
    const t = setInterval(() => setPerf(stats()), 1000);
    return () => clearInterval(t);
  }, [canManage, stats]);

  if (!models || models.length === 0) return null;
  const pick = (id: string) => {
    const entry = models.find((m) => m.id === id);
    const changes: Record<string, unknown> = { modelId: id || NO_FIGURE };
    const cells = entry ? TOKEN_MODEL_SIZES[entry.size] : null;
    if (canManage && cells !== null && cells !== size)
      changes.size = { width: cells, height: cells };
    onChange(changes);
  };
  const toggle = (on: boolean) => {
    window.localStorage.setItem(MODELS_PREF_KEY, on ? 'on' : 'off');
    window.dispatchEvent(new Event(MODELS_PREF_EVENT));
    setEnabled(on);
  };
  return (
    <div className="stack" data-testid="figure-picker">
      <label>
        3D figure{' '}
        <select
          data-testid="token-figure"
          value={modelId ?? ''}
          disabled={busy}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">None (flat token)</option>
          {/* The DM may have given my token a figure I cannot choose: show it, greyed. */}
          {modelId && !models.some((m) => m.id === modelId) && (
            <option value={modelId} disabled>
              {all.find((m) => m.id === modelId)?.name ?? modelId} (chosen by the DM)
            </option>
          )}
          {GROUPS.map((g) => {
            const list = models.filter((m) => m.category === g.category);
            return list.length ? (
              <optgroup key={g.category} label={g.label}>
                {list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {canManage ? ` (${m.size})` : ''}
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </select>
      </label>
      <label className="small">
        <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} /> Show
        3D figures on this device
      </label>
      {canManage && perf && perf.instances > 0 && (
        <p className="muted small" data-testid="figure-stats">
          3D: {perf.instances} figures · {perf.modelsLoaded} models loaded · {perf.drawsPerSecond}{' '}
          redraws/s · {perf.drawMs} ms each
          {perf.failed.length ? ` · could not load: ${perf.failed.join(', ')}` : ''}
        </p>
      )}
    </div>
  );
}
