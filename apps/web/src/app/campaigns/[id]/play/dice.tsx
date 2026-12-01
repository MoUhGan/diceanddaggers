'use client';

import { Icon } from '../../../../features/ui/icon';
import type { RollEntry, RollMode } from '@vtt/shared';
import { useRef, useState } from 'react';
import {
  diceAnimationOn,
  diceWaitOn,
  disarmDice,
  setDiceAnimation,
} from '../../../../features/dice/dice-overlay';
import { DieFace, MODE_TEXT, RollCard, type ApplyRoll } from '../../../../features/dice/roll-card';
import type { CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * Dice tray and roll log (owner request 2026-11-18, modelled on common online dice trays): click dice to
 * build a pool (2d6 + 1d4 + 3), pick who sees it, roll. The browser only sends the
 * expression; the server rolls and decides who sees the result.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

const DICE = [4, 6, 8, 10, 12, 20, 100] as const;

/** {20: 1, 6: 2} + 3 → "1d20+2d6+3" (bigger dice first). */
function poolExpression(pool: Record<number, number>, modifier: number): string {
  const dice = DICE.slice()
    .reverse()
    .filter((d) => (pool[d] ?? 0) > 0)
    .map((d) => `${pool[d]}d${d}`)
    .join('+');
  if (!dice) return '';
  return modifier ? `${dice}${modifier > 0 ? '+' : '-'}${Math.abs(modifier)}` : dice;
}

export function DicePanel({
  rolls,
  command,
  canRoll,
  viewerProfileId = null,
  onApply,
  waitingFor = null,
}: {
  /** In combat, not this player's turn: whose it is. */
  waitingFor?: string | null;
  onApply?: ApplyRoll | undefined;
  rolls: RollEntry[];
  command: Command;
  canRoll: boolean;
  viewerProfileId?: string | null;
}) {
  const [pool, setPool] = useState<Record<number, number>>({});
  const [modifier, setModifier] = useState(0);
  const [expression, setExpression] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<RollMode>('public');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [animate, setAnimate] = useState(diceAnimationOn);

  const send = async (expr: string, why: string, m: RollMode) => {
    setBusy(true);
    setError(null);
    const r = await command('roll.request', { expression: expr, reason: why.trim(), rollMode: m });
    setBusy(false);
    if (!r.ok) setError(r.message);
    return r.ok;
  };
  const built = poolExpression(pool, modifier);
  // Clicking a die puts the pool on screen at once, waiting for a click to roll (owner
  // request 2026-11-28); more dice or a modifier replace the waiting pool. The payload stays
  // open so a reason or "who sees it" picked while it waits still goes with the roll.
  const waiting = useRef<{ expression: string; reason: string; rollMode: RollMode } | null>(null);
  const armGen = useRef(0);
  const arm = (nextPool: Record<number, number>, nextMod: number) => {
    if (!diceWaitOn()) return;
    const expr = poolExpression(nextPool, nextMod);
    const g = ++armGen.current;
    if (!expr) {
      waiting.current = null;
      disarmDice();
      return;
    }
    const payload = { expression: expr, reason: reason.trim(), rollMode: mode };
    waiting.current = payload;
    setError(null);
    void command('roll.request', payload).then((r) => {
      if (g !== armGen.current) return; // a newer pool took its place
      waiting.current = null;
      if (r.ok) {
        setPool({});
        setModifier(0);
      } else if (r.message !== 'Roll cancelled.') setError(r.message);
    });
  };
  const add = (d: number, n: 1 | -1) => {
    const next = { ...pool, [d]: Math.max(0, Math.min(20, (pool[d] ?? 0) + n)) };
    setPool(next);
    arm(next, modifier);
  };
  const changeModifier = (m: number) => {
    setModifier(m);
    if (built) arm(pool, m);
  };
  const clear = () => {
    setPool({});
    setModifier(0);
    if (waiting.current) {
      armGen.current++;
      waiting.current = null;
      disarmDice();
    }
  };

  return (
    <section aria-labelledby="dice-heading" className="dice">
      <h2 id="dice-heading" className="small">
        Dice
      </h2>
      {waitingFor && (
        <p className="turn-wait small" role="status">
          <Icon name="hourglass" /> It is <strong>{waitingFor}</strong>&rsquo;s turn. You can roll
          on your turn, for a reaction, or when the DM asks.
        </p>
      )}
      {canRoll && (
        <div className="dice-tray">
          <div className="tray-dice" role="group" aria-label="Add dice (right-click removes)">
            {DICE.map((d) => (
              <button
                key={d}
                type="button"
                className="tray-die"
                title={`Add a d${d} (right-click to remove)`}
                onClick={() => add(d, 1)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  add(d, -1);
                }}
              >
                <DieFace sides={d} value={d} />
                <span className="tray-die-label">d{d}</span>
                {(pool[d] ?? 0) > 0 && <span className="tray-count">{pool[d]}</span>}
              </button>
            ))}
          </div>

          <div className="tray-build">
            <span className="tray-expr" aria-live="polite">
              {built || <span className="muted">Click dice to build a roll</span>}
            </span>
            <span className="tray-mod">
              <button
                type="button"
                aria-label="Modifier minus one"
                onClick={() => changeModifier(Math.max(-99, modifier - 1))}
              >
                −
              </button>
              <span title="Modifier">{modifier >= 0 ? `+${modifier}` : modifier}</span>
              <button
                type="button"
                aria-label="Modifier plus one"
                onClick={() => changeModifier(Math.min(99, modifier + 1))}
              >
                +
              </button>
            </span>
          </div>

          <div className="tray-actions">
            <input
              value={reason}
              maxLength={200}
              placeholder="What for? (Stealth, Fireball…)"
              aria-label="What the roll is for"
              onChange={(e) => {
                setReason(e.target.value);
                if (waiting.current) waiting.current.reason = e.target.value.trim();
              }}
            />
            <span className="seg" role="radiogroup" aria-label="Who sees it">
              {(Object.keys(MODE_TEXT) as RollMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  className={mode === m ? 'on' : ''}
                  onClick={() => {
                    setMode(m);
                    if (waiting.current) waiting.current.rollMode = m;
                  }}
                >
                  {MODE_TEXT[m]}
                </button>
              ))}
            </span>
            <div className="tray-buttons">
              <button
                type="button"
                className="tray-roll"
                disabled={busy || !built}
                onClick={() => void send(built, reason, mode).then((ok) => ok && clear())}
              >
                <Icon name="dice" /> Roll {built}
              </button>
              <button
                type="button"
                disabled={busy}
                title="Two d20s, keep the higher"
                onClick={() =>
                  void send(
                    `2d20kh1${modifier ? (modifier > 0 ? '+' : '') + modifier : ''}`,
                    reason || 'Advantage',
                    mode,
                  )
                }
              >
                Advantage
              </button>
              <button
                type="button"
                disabled={busy}
                title="Two d20s, keep the lower"
                onClick={() =>
                  void send(
                    `2d20kl1${modifier ? (modifier > 0 ? '+' : '') + modifier : ''}`,
                    reason || 'Disadvantage',
                    mode,
                  )
                }
              >
                Disadvantage
              </button>
              {built && (
                <button type="button" className="link-button small" onClick={clear}>
                  Clear
                </button>
              )}
            </div>
          </div>

          <details className="tray-advanced">
            <summary className="small">Type a roll</summary>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (expression.trim()) void send(expression.trim(), reason, mode);
              }}
            >
              <input
                data-testid="dice-expression"
                value={expression}
                maxLength={100}
                size={12}
                placeholder="1d20+5"
                onChange={(e) => setExpression(e.target.value)}
                aria-describedby="dice-help"
                aria-label="Dice expression"
              />
              <select
                value={mode}
                data-testid="dice-mode"
                aria-label="Who sees it"
                onChange={(e) => setMode(e.target.value as RollMode)}
              >
                {(Object.keys(MODE_TEXT) as RollMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_TEXT[m]}
                  </option>
                ))}
              </select>
              <button type="submit" disabled={busy} data-testid="dice-roll">
                Roll
              </button>
            </form>
            <p id="dice-help" className="muted small">
              For example 1d20+5, 2d6+3, 2d20kh1 (advantage) or 2d20kl1 (disadvantage).
            </p>
          </details>

          <label className="small tray-anim">
            <input
              type="checkbox"
              checked={animate}
              onChange={(e) => {
                setAnimate(e.target.checked);
                setDiceAnimation(e.target.checked);
              }}
            />{' '}
            Show dice rolling on screen
          </label>
          {error && (
            <p role="alert" className="alert" data-testid="dice-error">
              {error}
            </p>
          )}
        </div>
      )}
      <ol className="plain roll-log" data-testid="roll-log">
        {rolls.length === 0 && <li className="muted small">No rolls yet.</li>}
        {rolls.map((r) => (
          <li key={r.id}>
            <RollCard
              roll={r}
              viewerProfileId={viewerProfileId}
              onApply={onApply}
              onRoll={canRoll ? (e, why, m) => void send(e, why, m) : undefined}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}
