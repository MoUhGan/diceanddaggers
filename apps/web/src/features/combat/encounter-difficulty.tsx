'use client';

import { encounterDifficulty, monsterForCombatant } from '@vtt/game-engine';
import { CharacterListResponse, type CombatView } from '@vtt/shared';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';

/**
 * DM: how hard is this fight? (SRD 5.2.1 XP Budget per Character.) The party is each
 * player's chosen character; the monsters are the SRD creatures in the combat.
 */
export function EncounterDifficulty({
  campaignId,
  combat,
}: {
  campaignId: string;
  combat: CombatView;
}) {
  const [party, setParty] = useState<{ name: string; level: number }[] | null>(null);
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`)
      .then(({ json }) => {
        if (!live) return;
        setParty(
          CharacterListResponse.parse(json)
            .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
            .filter((s) => s.isSelected && s.status !== 'retired')
            .map((s) => ({ name: s.name, level: s.level ?? 1 })),
        );
      })
      .catch(() => live && setParty([]));
    return () => {
      live = false;
    };
  }, [campaignId]);
  if (!party || party.length === 0) return null;

  const partyNames = new Set(party.map((p) => p.name));
  const xp = combat.combatants
    .filter((c) => !partyNames.has(c.name))
    .reduce((t, c) => t + (monsterForCombatant(c.statBlock ?? c.name)?.xp ?? 0), 0);
  if (xp === 0) return null;
  const d = encounterDifficulty(
    party.map((p) => p.level),
    xp,
  );
  const fmt = (n: number) => n.toLocaleString();
  return (
    <p
      className={`encounter-difficulty diff-${d.rating.toLowerCase().replace(' ', '-')}`}
      title={`Party: ${party.map((p) => `${p.name} (L${p.level})`).join(', ')}`}
    >
      <strong>{d.rating}</strong> · {fmt(xp)} XP{' '}
      <span className="muted small">
        (budget low {fmt(d.budget.low)} / moderate {fmt(d.budget.moderate)} / high{' '}
        {fmt(d.budget.high)})
      </span>
    </p>
  );
}
