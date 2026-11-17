'use client';

import type { RollEntry, RollMode } from '@vtt/shared';
import { useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * Dice tray and roll log (MVP-1). The browser only sends an expression and a mode; the
 * server rolls and decides who sees the result.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

const QUICK = [4, 6, 8, 10, 12, 20, 100] as const;
const MODE_TEXT: Record<RollMode, string> = {
  public: 'Everyone',
  dm_only: 'Me + DM',
  self_only: 'Only me',
};

function describe(r: RollEntry): string {
  return r.terms
    .map((t, i) => {
      const sign = t.sign < 0 ? '− ' : i === 0 ? '' : '+ ';
      if (t.kind === 'constant') return `${sign}${t.value}`;
      const faces = t.faces.map((f, j) => (t.kept.includes(j) ? String(f) : `~${f}~`)).join(', ');
      return `${sign}[${faces}]`;
    })
    .join(' ');
}

export function DicePanel({
  rolls,
  command,
  canRoll,
}: {
  rolls: RollEntry[];
  command: Command;
  canRoll: boolean;
}) {
  const [expression, setExpression] = useState('1d20');
  const [modifier, setModifier] = useState(0);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<RollMode>('public');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const roll = async (expr: string) => {
    setBusy(true);
    setError(null);
    const r = await command('roll.request', {
      expression: expr,
      reason: reason.trim(),
      rollMode: mode,
    });
    setBusy(false);
    if (!r.ok) setError(r.message);
  };
  const withMod = (base: string) =>
    modifier === 0 ? base : `${base}${modifier > 0 ? '+' : '-'}${Math.abs(modifier)}`;

  return (
    <section aria-labelledby="dice-heading" className="dice">
      <h2 id="dice-heading" className="small">
        Dice
      </h2>
      {canRoll && (
        <div className="stack">
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void roll(expression);
            }}
          >
            <label>
              Roll{' '}
              <input
                data-testid="dice-expression"
                value={expression}
                maxLength={100}
                size={12}
                onChange={(e) => setExpression(e.target.value)}
                aria-describedby="dice-help"
              />
            </label>
            <button type="submit" disabled={busy} data-testid="dice-roll">
              Roll
            </button>
          </form>
          <p id="dice-help" className="muted small">
            For example 1d20+5, 2d6+3, 2d20kh1 (advantage) or 2d20kl1 (disadvantage).
          </p>
          <div className="row">
            <label>
              Modifier{' '}
              <input
                type="number"
                value={modifier}
                min={-99}
                max={99}
                style={{ width: '4.5rem' }}
                onChange={(e) =>
                  setModifier(Math.max(-99, Math.min(99, Number(e.target.value) || 0)))
                }
              />
            </label>
            <label>
              For{' '}
              <input
                value={reason}
                maxLength={200}
                size={14}
                placeholder="Attack, Stealth…"
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label>
              Who sees it{' '}
              <select
                value={mode}
                data-testid="dice-mode"
                onChange={(e) => setMode(e.target.value as RollMode)}
              >
                {(Object.keys(MODE_TEXT) as RollMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_TEXT[m]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="row" role="group" aria-label="Quick rolls">
            {QUICK.map((d) => (
              <button
                key={d}
                type="button"
                disabled={busy}
                onClick={() => void roll(withMod(`1d${d}`))}
              >
                d{d}
              </button>
            ))}
            <button type="button" disabled={busy} onClick={() => void roll(withMod('2d20kh1'))}>
              Advantage
            </button>
            <button type="button" disabled={busy} onClick={() => void roll(withMod('2d20kl1'))}>
              Disadvantage
            </button>
          </div>
          {error && (
            <p role="alert" className="alert" data-testid="dice-error">
              {error}
            </p>
          )}
        </div>
      )}
      <ol className="plain roll-log" data-testid="roll-log" aria-live="polite">
        {rolls.length === 0 && <li className="muted small">No rolls yet.</li>}
        {rolls.map((r) => (
          <li key={r.id} data-roll-id={r.id} data-mode={r.rollMode}>
            <strong>{r.rolledBy.displayName}</strong>
            {r.reason && <> · {r.reason}</>}: <span className="muted small">{r.expression}</span>{' '}
            <span className="roll-total" data-testid="roll-total">
              {r.total}
            </span>{' '}
            <span className="muted small">{describe(r)}</span>
            {r.rollMode !== 'public' && (
              <span className="chip chip-muted">{MODE_TEXT[r.rollMode]}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
