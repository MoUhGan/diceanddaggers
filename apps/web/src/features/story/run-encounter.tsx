'use client';

import { Icon } from '../ui/icon';
import { creatureName, parseMonsterList } from '@vtt/game-engine';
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
  sceneId,
  activeSceneId,
  activate,
}: {
  monsters: string;
  /** For invented creatures: picks a stand-in that fits the party. */
  partyLevel?: number | undefined;
  command: Command;
  combatRunning: boolean;
  onStarted: () => void;
  /** The map built for this encounter's place, if any. */
  sceneId?: string | undefined;
  /** The scene in play at the table now. */
  activeSceneId?: string | null;
  /** Put a scene in play for everyone; resolves to a problem message or null. */
  activate?: (sceneId: string | null) => Promise<string | null>;
}) {
  const list = parseMonsterList(monsters, partyLevel);
  const [hidden, setHidden] = useState(false);
  const [withTokens, setWithTokens] = useState(true);
  const [bringPlayers, setBringPlayers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = list.reduce((n, m) => n + m.count, 0);
  if (total === 0) return null;

  // This place has its own map, and it is not the one in play yet.
  const canMove = !!sceneId && !!activate && sceneId !== activeSceneId;
  const onItsMap = !!sceneId && (sceneId === activeSceneId || (canMove && bringPlayers));

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (canMove && bringPlayers && sceneId && activate) {
        const problem = await activate(sceneId);
        if (problem) throw new Error(problem);
      }
      if (!combatRunning) {
        const r = await command('combat.act', {
          action: 'start',
          addSceneTokens: onItsMap || withTokens,
        });
        if (!r.ok) throw new Error(r.message);
        // The map built from the story already holds these creatures as hidden tokens,
        // and they joined the fight with their stat blocks; adding the list again would
        // put each one in twice.
        if (onItsMap) {
          onStarted();
          return;
        }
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
            // Part of starting this fight; joining one already running asks the DM first.
            confirmed: !combatRunning,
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
          {busy ? (
            'Adding…'
          ) : (
            <>
              <Icon name="swords" /> {combatRunning ? 'Add to combat' : 'Run this encounter'} (
              {total})
            </>
          )}
        </button>
        {combatRunning || !onItsMap ? (
          <label>
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />{' '}
            hidden from players
          </label>
        ) : (
          <span className="muted">uses the creatures waiting hidden on the map</span>
        )}
        {canMove && (
          <label title="Puts this place's map in play for everyone at the table">
            <input
              type="checkbox"
              checked={bringPlayers}
              onChange={(e) => setBringPlayers(e.target.checked)}
            />{' '}
            <Icon name="megaphone" /> bring the players to this map
          </label>
        )}
        {!combatRunning && !onItsMap && (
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

/** Moved to the game engine so the server can name map tokens the same way. */
export { creatureName } from '@vtt/game-engine';
