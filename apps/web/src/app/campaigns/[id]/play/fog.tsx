'use client';

import type { Scene } from '@vtt/shared';
import type { CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * DM fog tools (MVP-4). The server decides what players receive; this only sends changes.
 * Reveal mode: click two cells on empty map to uncover the rectangle between them.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

export function FogControls({
  scene,
  command,
  onDone,
  mode,
  corner,
  setMode,
}: {
  scene: Scene;
  command: Command;
  onDone: (msg: string | null) => void;
  mode: boolean;
  corner: { col: number; row: number } | null;
  setMode: (on: boolean) => void;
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
            <button type="button" aria-pressed={mode} onClick={() => setMode(!mode)}>
              {mode ? 'Stop revealing' : 'Reveal an area'}
            </button>
            <button type="button" onClick={() => void send({ op: 'reset', revealAll: true })}>
              Reveal all
            </button>
            <button type="button" onClick={() => void send({ op: 'reset', revealAll: false })}>
              Cover all
            </button>
          </div>
          {mode && (
            <p className="small muted" role="status">
              {corner
                ? `Now click the opposite corner (first corner: column ${corner.col + 1}, row ${corner.row + 1}).`
                : 'Click an empty spot on the map for the first corner.'}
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
