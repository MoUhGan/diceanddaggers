'use client';

import { Icon } from '../../../../features/ui/icon';
import type { Scene } from '@vtt/shared';
import type { CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * DM fog tools (MVP-4). The server decides what players receive; this only sends changes.
 * Brushes (owner request 2026-11-26, freehand since the playtest of 2026-12-20): paint over
 * the map, or drag a box, to reveal it or cover it with fog again.
 */

const BRUSHES = [
  { size: 1, label: 'Small' },
  { size: 3, label: 'Medium' },
  { size: 5, label: 'Large' },
  { size: 0, label: 'Box' },
];

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

export function FogControls({
  scene,
  command,
  onDone,
  brush,
  setBrush,
  size,
  setSize,
}: {
  scene: Scene;
  command: Command;
  onDone: (msg: string | null) => void;
  /** The brush in hand, or null when not drawing fog. */
  brush: 'reveal' | 'hide' | null;
  setBrush: (b: 'reveal' | 'hide' | null) => void;
  /** Squares across; 0 = drag a box. */
  size: number;
  setSize: (n: number) => void;
}) {
  const send = async (change: unknown) => {
    const r = await command('fog.update', { sceneId: scene.id, change });
    onDone(r.ok ? null : r.message);
  };
  const { enabled } = scene.fog;

  return (
    <section aria-labelledby="fog-heading" className="stack">
      <h2 id="fog-heading" className="small">
        Fog
      </h2>
      <label>
        <input
          type="checkbox"
          checked={enabled}
          data-testid="fog-enabled"
          onChange={(e) => void send({ op: 'enable', enabled: e.target.checked })}
        />{' '}
        Fog on (players only see revealed areas)
      </label>
      {enabled && (
        <>
          <div className="row">
            <button
              type="button"
              aria-pressed={brush === 'reveal'}
              data-testid="fog-brush-reveal"
              onClick={() => setBrush(brush === 'reveal' ? null : 'reveal')}
            >
              <Icon name="sun" /> Draw to reveal
            </button>
            <button
              type="button"
              aria-pressed={brush === 'hide'}
              data-testid="fog-brush-hide"
              onClick={() => setBrush(brush === 'hide' ? null : 'hide')}
            >
              <Icon name="fog" /> Draw fog
            </button>
            <button type="button" onClick={() => void send({ op: 'reset', revealAll: true })}>
              Reveal all
            </button>
            <button type="button" onClick={() => void send({ op: 'reset', revealAll: false })}>
              Cover all
            </button>
          </div>
          {brush && (
            <>
              <div className="row small" role="group" aria-label="Brush size">
                Brush:
                {BRUSHES.map((b) => (
                  <button
                    key={b.size}
                    type="button"
                    className="small"
                    aria-pressed={size === b.size}
                    onClick={() => setSize(b.size)}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
              <p className="small muted" role="status">
                {brush === 'reveal' ? 'Uncovering' : 'Covering with fog'}: press on the map and{' '}
                {size === 0 ? 'drag a box over the area' : 'paint over the area'}, then let go.
                Click the button again to stop.
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
