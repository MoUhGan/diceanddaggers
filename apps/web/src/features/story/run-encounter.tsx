'use client';

import { parseMonsterList } from '@vtt/game-engine';
import { useState } from 'react';
import type { CommandResult } from '../live/use-campaign-live';

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

/** d20 from the browser's crypto RNG (the DM sets monster initiative anyway). */
function d20(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return ((a[0] ?? 0) % 20) + 1;
}

/**
 * DM: put a story encounter's monsters into combat in one click (owner roadmap). Starts a
 * combat if none is running, then adds each creature with its SRD hit points and a rolled
 * initiative (d20 + Dex); "4 Goblins" becomes Goblin 1–4. Creatures not found in the SRD are
 * added by name without HP. Optionally hidden so the DM can reveal them when they appear.
 */
export function RunEncounterButton({
  monsters,
  partyLevel,
  command,
  combatRunning,
  onStarted,
}: {
  monsters: string;
  /** For invented creatures: picks a stand-in that fits the party. */
  partyLevel?: number | undefined;
  command: Command;
  combatRunning: boolean;
  onStarted: () => void;
}) {
  const list = parseMonsterList(monsters, partyLevel);
  const [hidden, setHidden] = useState(false);
  const [withTokens, setWithTokens] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = list.reduce((n, m) => n + m.count, 0);
  if (total === 0) return null;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!combatRunning) {
        const r = await command('combat.act', { action: 'start', addSceneTokens: withTokens });
        if (!r.ok) throw new Error(r.message);
      }
      let sent = 0;
      for (const m of list) {
        // An invented creature keeps its own name and fights with its stand-in's stats.
        const name = m.standIn || !m.monster ? creatureName(m.label) : m.monster.name;
        const dex = m.monster?.abilities.dex ?? 10;
        for (let i = 1; i <= m.count; i++) {
          // Stay under the live rate limit (burst 30, then 10/s) for big hordes.
          if (++sent > 20) await new Promise((ok) => setTimeout(ok, 120));
          const r = await command('combat.act', {
            action: 'add',
            name: m.count > 1 ? `${name} ${i}` : name,
            initiative: d20() + Math.floor((dex - 10) / 2),
            hpMax: m.monster?.hp ?? null,
            statBlock: m.monster?.name ?? null,
            isHidden: hidden,
          });
          if (!r.ok) throw new Error(r.message);
        }
      }
      onStarted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the encounter.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="run-encounter stack small">
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void run()}>
          {busy
            ? 'Adding…'
            : `⚔ ${combatRunning ? 'Add to combat' : 'Run this encounter'} (${total})`}
        </button>
        <label>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />{' '}
          hidden from players
        </label>
        {!combatRunning && (
          <label>
            <input
              type="checkbox"
              checked={withTokens}
              onChange={(e) => setWithTokens(e.target.checked)}
            />{' '}
            + scene tokens
          </label>
        )}
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** "flying swords" → "Flying Sword", "scrap wolves" → "Scrap Wolf": one combatant's name. */
export function creatureName(label: string): string {
  const one = label
    .trim()
    .replace(/ies$/i, 'y')
    .replace(/(wol|el|dwar|thie)ves$/i, '$1f')
    .replace(/([^s])s$/i, '$1');
  return one.replace(/(^|[\s-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}
