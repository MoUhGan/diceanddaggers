'use client';

import { Icon } from '../ui/icon';
import { ABILITY_NAMES } from '@vtt/game-engine';
import type { RollMode } from '@vtt/shared';
import { useState } from 'react';
import { useMyCharacter } from './turn-panel';

/**
 * The DM asked this player for a roll (owner request 2026-11-18: turn-based rolling). It shows
 * even when it is not their turn, and rolls with the matching save or skill bonus from their
 * character. The server allows exactly the rolls the DM asked for.
 */
export const ASKABLE = [
  'Strength save',
  'Dexterity save',
  'Constitution save',
  'Intelligence save',
  'Wisdom save',
  'Charisma save',
  'Perception',
  'Stealth',
  'Athletics',
  'Acrobatics',
  'Insight',
  'Investigation',
  'Survival',
  'Persuasion',
] as const;

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

export function RollRequestCard({
  campaignId,
  refreshKey,
  requests,
  roll,
}: {
  campaignId: string;
  refreshKey: unknown;
  requests: { combatantId: string; name: string; label: string }[];
  roll: (expression: string, reason: string, mode: RollMode) => Promise<boolean>;
}) {
  const { d } = useMyCharacter(campaignId, refreshKey, requests.length > 0);
  const [busy, setBusy] = useState(false);
  const [edge, setEdge] = useState<'normal' | 'adv' | 'dis'>('normal');
  if (!requests.length) return null;
  const bonus = (label: string): number => {
    if (!d) return 0;
    const save = d.saves.find((s) => `${ABILITY_NAMES[s.ability]} save` === label);
    if (save) return save.bonus;
    const skill = d.skills.find((s) => s.name === label);
    return skill?.bonus ?? 0;
  };
  const d20 = edge === 'adv' ? '2d20kh1' : edge === 'dis' ? '2d20kl1' : '1d20';
  return (
    <div className="roll-request" role="alertdialog" aria-label="The DM asks for a roll">
      {requests.map((r) => {
        const b = bonus(r.label);
        return (
          <div key={r.combatantId} className="roll-request-row">
            <span>
              <span className="muted small">The DM asks {r.name} for</span>
              <br />
              <strong>{r.label}</strong> <span className="muted">{d ? signed(b) : ''}</span>
            </span>
            <span className="seg" role="radiogroup" aria-label="Roll with">
              {(['normal', 'adv', 'dis'] as const).map((e) => (
                <button
                  key={e}
                  type="button"
                  role="radio"
                  aria-checked={edge === e}
                  className={edge === e ? 'on' : ''}
                  onClick={() => setEdge(e)}
                >
                  {e === 'normal' ? 'Normal' : e === 'adv' ? 'Adv' : 'Dis'}
                </button>
              ))}
            </span>
            <button
              type="button"
              className="tray-roll"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void roll(`${d20}${b ? signed(b) : ''}`, `${r.name}: ${r.label}`, 'public').finally(
                  () => setBusy(false),
                );
              }}
            >
              <Icon name="dice" /> Roll
            </button>
          </div>
        );
      })}
    </div>
  );
}
