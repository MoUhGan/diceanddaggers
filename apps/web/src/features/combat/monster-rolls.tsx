'use client';

import { Icon } from '../ui/icon';
import {
  critDamage,
  monsterActionTargeting,
  monsterActions,
  type MonsterDef,
} from '@vtt/game-engine';
import { registerFollowUp } from '../dice/follow-ups';
import type { OnAim } from '../map/aim';
import type { RollEntry, RollMode } from '@vtt/shared';
import { useState } from 'react';
import { StatBlock } from '../story/stat-block';

/**
 * DM-only: a monster's rollable attacks in the combat tracker (owner request 2026-11-18).
 * Each attack has a to-hit button (d20 + bonus, with advantage/disadvantage) and its damage
 * dice; save-based actions show their DC. Rolls go through the normal server dice roller
 * (secret to the DM by default), and the latest result for this combatant shows here.
 */

type Roll = (expression: string, reason: string, mode: RollMode) => Promise<boolean>;
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const SECTION: Record<string, string> = {
  bonus: 'Bonus action',
  reaction: 'Reaction',
  legendary: 'Legendary',
};

export function MonsterRolls({
  combatantName,
  monster,
  roll,
  lastRoll,
  onAim,
  tokenId,
}: {
  onAim?: OnAim | undefined;
  tokenId?: string | null | undefined;
  combatantName: string;
  monster: MonsterDef;
  roll: Roll;
  lastRoll: RollEntry | null;
}) {
  const [secret, setSecret] = useState(true);
  const [crit, setCrit] = useState(false);
  const [edge, setEdge] = useState<'normal' | 'adv' | 'dis'>('normal');
  const [busy, setBusy] = useState(false);
  const actions = monsterActions(monster).filter(
    (a) => a.toHit !== null || a.damage.length > 0 || a.save,
  );
  const mode: RollMode = secret ? 'dm_only' : 'public';
  const go = async (expr: string, what: string) => {
    setBusy(true);
    await roll(expr, `${combatantName}: ${what}`, mode);
    setBusy(false);
  };
  const d20 = edge === 'adv' ? '2d20kh1' : edge === 'dis' ? '2d20kl1' : '1d20';

  return (
    <div className="monster-rolls">
      <div className="monster-rolls-head">
        <span className="monster-rolls-stats">
          <span>
            <strong>AC</strong> {monster.ac}
          </span>
          <span>
            <strong>HP</strong> {monster.hp} ({monster.hitDice})
          </span>
          <span>
            <strong>Speed</strong> {monster.speed}
          </span>
          <span>
            <strong>CR</strong> {monster.cr}
          </span>
        </span>
        <span className="seg" role="radiogroup" aria-label="Attack roll">
          {(
            [
              ['normal', 'Normal'],
              ['adv', 'Adv'],
              ['dis', 'Dis'],
            ] as const
          ).map(([v, label]) => (
            <label
              key={v}
              title={v === 'adv' ? 'Advantage' : v === 'dis' ? 'Disadvantage' : 'Normal roll'}
            >
              <input
                type="radio"
                name={`edge-${combatantName}`}
                checked={edge === v}
                onChange={() => setEdge(v)}
              />
              {label}
            </label>
          ))}
        </span>
        <label
          className={`crit-toggle${crit ? ' on' : ''}`}
          title="Critical hit: damage dice are rolled twice"
        >
          <input type="checkbox" checked={crit} onChange={(e) => setCrit(e.target.checked)} /> Crit
        </label>
        <span className="seg" role="radiogroup" aria-label="Who sees the roll">
          <label>
            <input
              type="radio"
              name={`vis-${combatantName}`}
              checked={secret}
              onChange={() => setSecret(true)}
            />
            Secret
          </label>
          <label>
            <input
              type="radio"
              name={`vis-${combatantName}`}
              checked={!secret}
              onChange={() => setSecret(false)}
            />
            Show the table
          </label>
        </span>
      </div>

      {lastRoll && <LastRoll roll={lastRoll} prefix={`${combatantName}: `} />}

      {actions.length === 0 ? (
        <p className="muted small">No attacks to roll — see the stat block.</p>
      ) : (
        <ul className="plain attack-list">
          {actions.map((a, i) => (
            <li key={`${a.name}-${i}`} className="attack-row">
              <div className="attack-name">
                <strong>{a.name}</strong>
                <span className="muted small">
                  {SECTION[a.section] ? `${SECTION[a.section]} · ` : ''}
                  {a.kind ? `${a.kind} attack` : a.save ? 'saving throw' : ''}
                </span>
              </div>
              <div className="attack-buttons">
                {onAim && monsterActionTargeting(a.text) && (
                  <button
                    type="button"
                    className="aim-btn"
                    title={`Aim ${a.name} on the map`}
                    aria-label={`Aim ${a.name} on the map`}
                    onClick={() =>
                      onAim({
                        label: `${combatantName}: ${a.name}`,
                        tokenId,
                        targeting: monsterActionTargeting(a.text) ?? { rangeFt: 5 },
                      })
                    }
                  >
                    <Icon name="crosshair" />
                  </button>
                )}
                {a.toHit !== null && (
                  <button
                    type="button"
                    className="roll-btn hit"
                    disabled={busy}
                    title={`Roll ${d20}${signed(a.toHit)} to hit`}
                    onClick={() => {
                      // The card for this attack then offers its damage (all types together).
                      registerFollowUp(
                        `${combatantName}: ${a.name} to hit`,
                        a.damage.map((d) => d.dice).join('+'),
                        `${combatantName}: ${a.name} damage (${a.damage.map((d) => d.type).join(' + ')})`,
                      );
                      void go(`${d20}${signed(a.toHit ?? 0)}`, `${a.name} to hit`);
                    }}
                  >
                    To hit {signed(a.toHit)}
                  </button>
                )}
                {a.save && (
                  <span className="save-chip" title={`${a.save.ability} saving throw`}>
                    DC {a.save.dc} {a.save.ability.slice(0, 3)}
                  </span>
                )}
                {a.damage.map((d, j) => (
                  <button
                    key={j}
                    type="button"
                    className="roll-btn dmg"
                    disabled={busy}
                    title={`Roll ${crit ? critDamage(d.dice) : d.dice} ${d.type} damage`}
                    onClick={() =>
                      void go(
                        crit ? critDamage(d.dice) : d.dice,
                        `${a.name} ${d.type} damage${crit ? ' (critical)' : ''}`,
                      )
                    }
                  >
                    {crit ? critDamage(d.dice) : d.dice} {d.type}
                  </button>
                ))}
                {/* Damage that counts only sometimes: its own button, saying when. */}
                {a.extraDamage.map((d, j) => (
                  <button
                    key={`x${j}`}
                    type="button"
                    className="roll-btn dmg"
                    disabled={busy}
                    title={`${d.instead ? 'Instead: ' : 'Extra: '}${d.dice} ${d.type} if ${d.when}`}
                    onClick={() =>
                      void go(
                        crit ? critDamage(d.dice) : d.dice,
                        `${a.name} ${d.type} damage if ${d.when}${crit ? ' (critical)' : ''}`,
                      )
                    }
                  >
                    {d.instead ? 'or ' : '+'}
                    {crit ? critDamage(d.dice) : d.dice} {d.type} if {d.when}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      <details className="monster-statblock">
        <summary className="small">Full stat block</summary>
        <StatBlock monster={monster} />
      </details>
    </div>
  );
}

function LastRoll({ roll, prefix }: { roll: RollEntry; prefix: string }) {
  const firstDice = roll.terms.find((t) => t.kind === 'dice');
  const isD20 = firstDice?.kind === 'dice' && firstDice.sides === 20;
  // `kept` holds positions into `faces`.
  const kept = firstDice?.kind === 'dice' ? firstDice.faces[firstDice.kept[0] ?? 0] : undefined;
  const crit = isD20 && kept === 20;
  const fumble = isD20 && kept === 1;
  return (
    <div className={`last-roll${crit ? ' crit' : ''}${fumble ? ' fumble' : ''}`} aria-live="polite">
      <span className="last-roll-total">{roll.total}</span>
      <span className="small">
        {roll.reason.startsWith(prefix) ? roll.reason.slice(prefix.length) : roll.reason}
        <span className="muted">
          {' '}
          · {roll.expression}
          {roll.rollMode === 'dm_only' ? ' · secret' : ''}
          {crit ? ' · natural 20!' : fumble ? ' · natural 1' : ''}
        </span>
      </span>
    </div>
  );
}
