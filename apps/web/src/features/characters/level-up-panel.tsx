'use client';

import { classById, speciesById } from '@vtt/game-engine';
import { CharacterResponse, type CharacterSheet } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';

/**
 * "Ready to level up!" (milestone leveling): the DM granted a level, the owner (or DM) takes
 * it here. HP: the hit die's fixed average or a roll (made by the server), + Con modifier.
 * The level-up wizard (features, subclass, ASI, spells) will extend this step.
 */

const FIXED: Record<number, number> = { 6: 4, 8: 5, 10: 6, 12: 7 };

export function LevelUpPanel({
  campaignId,
  sheet,
  canLevel,
  onDone,
}: {
  campaignId: string;
  sheet: CharacterSheet;
  canLevel: boolean;
  onDone: () => void;
}) {
  const build = sheet.build;
  const knownDie = build ? classById(build.classId)?.hitDie : undefined;
  const speciesBonus = build ? (speciesById(build.speciesId)?.hpPerLevel ?? 0) : 0;
  const [die, setDie] = useState<number | null>(knownDie ?? null);
  const [method, setMethod] = useState<'average' | 'roll'>('average');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!sheet.levelUpTo) return result ? <p className="notice">{result}</p> : null;
  const from = sheet.level ?? 1;
  const conMod = Math.floor(((sheet.abilityScores.con ?? 10) - 10) / 2);
  const average = die ? Math.max(1, (FIXED[die] ?? 1) + conMod) + speciesBonus : null;

  const levelUp = async () => {
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/level-up`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'if-match': `"${sheet.version}"` },
          body: JSON.stringify({ hp: method, ...(knownDie ? {} : { hitDie: die }) }),
        },
      );
      const d = CharacterResponse.parse(json).data;
      if (d.view === 'full') {
        const gained = d.sheet.hpMax - sheet.hpMax;
        setResult(
          `🎉 Level ${d.sheet.level ?? from + 1}! Max HP ${sheet.hpMax} → ${d.sheet.hpMax} (+${gained}).`,
        );
      }
      onDone();
    } catch (err) {
      setError(
        err instanceof GameApiError && err.failure.status === 412
          ? 'Your sheet changed meanwhile. Reload the page and try again.'
          : describeFailure(err),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="card stack level-up"
      aria-labelledby="level-up-heading"
      data-testid="level-up"
    >
      <h2 id="level-up-heading">🎉 Ready to level up!</h2>
      <p>
        The DM has granted a new level:{' '}
        <strong>
          level {from} → {from + 1}
        </strong>
        {sheet.levelUpTo > from + 1
          ? ` (you may go up to level ${sheet.levelUpTo}, one at a time)`
          : ''}
        .
      </p>
      {!canLevel ? (
        <p className="muted small">The character’s player levels up here.</p>
      ) : (
        <>
          {!knownDie && (
            <label className="field">
              <span>Your class’s hit die</span>
              <select value={die ?? ''} onChange={(e) => setDie(Number(e.target.value) || null)}>
                <option value="">Choose…</option>
                <option value={6}>d6 (Sorcerer, Wizard)</option>
                <option value={8}>d8 (Bard, Cleric, Druid, Monk, Rogue, Warlock)</option>
                <option value={10}>d10 (Fighter, Paladin, Ranger)</option>
                <option value={12}>d12 (Barbarian)</option>
              </select>
            </label>
          )}
          <fieldset className="plain-fieldset">
            <legend>Hit points</legend>
            <label className="block">
              <input
                type="radio"
                name="hp-method"
                checked={method === 'average'}
                onChange={() => setMethod('average')}
              />{' '}
              Take the average{average !== null ? `: +${average} HP` : ''}
            </label>
            <label className="block">
              <input
                type="radio"
                name="hp-method"
                checked={method === 'roll'}
                onChange={() => setMethod('roll')}
              />{' '}
              Roll {die ? `1d${die}` : 'the hit die'}
              {conMod !== 0 ? ` ${conMod > 0 ? '+' : '−'} ${Math.abs(conMod)} (Con)` : ''} — the
              game rolls it for you
            </label>
          </fieldset>
          <p className="small muted">
            New class features, subclass and spells for your new level: check them with your DM for
            now — the level-up wizard will walk you through them.
          </p>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={busy || !die}
              onClick={() => void levelUp()}
              data-testid="level-up-button"
            >
              {busy ? 'Levelling up…' : `Level up to ${from + 1}`}
            </button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </section>
  );
}
