'use client';

import { Icon } from '../../../../features/ui/icon';
import type { Scene } from '@vtt/shared';
import type { CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * DM fog tools (MVP-4). The server decides what players receive; this only sends changes.
 * Brushes (owner request 2026-11-26): press and drag a box on the map to reveal it, or
 * with the hide brush to cover it with fog again.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

export function FogControls({
  scene,
  command,
  onDone,
  brush,
  setBrush,
}: {
  scene: Scene;
  command: Command;
  onDone: (msg: string | null) => void;
  /** The brush in hand, or null when not drawing fog. */
  brush: 'reveal' | 'hide' | null;
  setBrush: (b: 'reveal' | 'hide' | null) => void;
}) {
  const send = async (change: unknown) => {
    const r = await command('fog.update', { sceneId: scene.id, change });
    onDone(r.ok ? null : r.message);
  };
  const { enabled, reveals } = scene.fog;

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
            <p className="small muted" role="status">
              {brush === 'reveal'
                ? 'Press on the map and drag over the area to uncover, then let go.'
                : 'Press on the map and drag over the area to cover with fog, then let go.'}{' '}
              Click the button again to stop.
            </p>
          )}
          {reveals.length > 0 && (
            <ul className="plain small">
              {reveals.map((r, i) => (
                <li key={r.id} className="row">
                  Area {i + 1}: {r.w}×{r.h} cells
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => void send({ op: 'cover', revealId: r.id })}
                  >
                    Cover again
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
