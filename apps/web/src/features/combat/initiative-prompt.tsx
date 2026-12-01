'use client';

import { Icon } from '../ui/icon';
import { useState } from 'react';
import { useMyCharacter } from './turn-panel';

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/**
 * A fight starts (owner request 2026-11-23): each player whose character still needs
 * initiative gets this pop-up. Roll with the on-screen dice, type in what their own physical
 * d20 showed (the bonus is added for them). The DM never rolls for a player (2026-11-30).
 */
export function InitiativePrompt({
  campaignId,
  names,
  onRoll,
  onOwnDice,
}: {
  campaignId: string;
  /** This player's characters still without initiative. */
  names: string[];
  onRoll: () => Promise<boolean>;
  onOwnDice: (d20: number) => Promise<boolean>;
}) {
  const { d } = useMyCharacter(campaignId, names.join('|'), names.length > 0);
  const [own, setOwn] = useState(false);
  const [face, setFace] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (names.length === 0) return null;
  // While the on-screen dice wait for a click, step aside so they are not covered.
  if (busy && !own) return null;
  const bonus = d?.initiative;
  const n = Number(face);
  const valid = Number.isInteger(n) && n >= 1 && n <= 20;

  const run = async (f: () => Promise<boolean>) => {
    setBusy(true);
    setError(null);
    const ok = await f();
    setBusy(false);
    if (!ok) setError('That did not work. Try again.');
  };

  return (
    <div className="notice-backdrop fate-light">
      <div
        className="initiative-prompt"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="init-prompt-title"
      >
        <p className="initiative-prompt-icon" aria-hidden="true">
          <Icon name="swords" />
        </p>
        <h2 id="init-prompt-title">Roll for initiative!</h2>
        <p className="muted">
          A fight is starting. {names.join(' and ')}
          {bonus !== undefined ? (
            <>
              {' '}
              rolls a d20 <strong>{signed(bonus)}</strong>.
            </>
          ) : (
            ' rolls a d20 plus initiative.'
          )}
        </p>

        {!own ? (
          <div className="initiative-prompt-actions">
            <button
              type="button"
              className="primary initiative-roll-btn"
              disabled={busy}
              onClick={() => void run(onRoll)}
            >
              <Icon name="dice" /> Roll initiative
            </button>
            <button type="button" disabled={busy} onClick={() => setOwn(true)}>
              <Icon name="crosshair" /> I&rsquo;ll roll my own dice
            </button>
          </div>
        ) : (
          <form
            className="initiative-own"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) void run(() => onOwnDice(n));
            }}
          >
            <label>
              <span>What did your d20 show?</span>
              <input
                type="number"
                min={1}
                max={20}
                inputMode="numeric"
                autoFocus
                value={face}
                onChange={(e) => setFace(e.target.value)}
              />
            </label>
            {valid && bonus !== undefined && (
              <p className="small muted">
                {n} {signed(bonus)} = initiative <strong>{n + bonus}</strong>
              </p>
            )}
            <div className="initiative-prompt-actions">
              <button type="submit" className="primary" disabled={!valid || busy}>
                Use this roll
              </button>
              <button type="button" className="link-button" onClick={() => setOwn(false)}>
                Back
              </button>
            </div>
          </form>
        )}

        {error && (
          <p role="alert" className="alert small">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
