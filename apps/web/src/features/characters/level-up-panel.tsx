'use client';

import { Icon } from '../ui/icon';
import {
  ABILITIES,
  ABILITY_NAMES,
  checkLevelChoices,
  classById,
  deriveSheet,
  levelNeeds,
  MAX_SUPPORTED_LEVEL,
  speciesById,
  spellsFor,
  subclassFeaturesAt,
  type Ability,
  type AsiChoice,
  type CharacterBuild,
  type LevelChoices,
  type LevelEntry,
} from '@vtt/game-engine';
import { CharacterResponse, type CharacterSheet } from '@vtt/shared';
import { useMemo, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { SpellPicker } from './spell-picker';

/**
 * "Ready to level up!" — the level-up wizard (milestone leveling). The DM granted a level;
 * the owner (or DM) takes it here, one level at a time:
 *   • HP: the hit die's fixed average or a roll made by the server, + Con modifier;
 *   • for builder-made characters up to level 5: new features, subclass (level 3), Ability
 *     Score Improvement (level 4), new cantrips, spellbook spells (Wizard), prepared spells.
 * The server re-checks every choice.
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
  const build = sheet.build as CharacterBuild | null;
  const history = sheet.levels as LevelEntry[];
  const from = sheet.level ?? 1;
  const next = from + 1;
  const cls = build ? classById(build.classId) : undefined;
  const knownDie = cls?.hitDie;
  const speciesBonus = build ? (speciesById(build.speciesId)?.hpPerLevel ?? 0) : 0;
  const before = useMemo(() => {
    try {
      return build ? deriveSheet(build, history) : null;
    } catch {
      return null;
    }
  }, [build, history]);
  const wizard = !!build && !!before && next <= MAX_SUPPORTED_LEVEL;
  const need = wizard && build ? levelNeeds(build, history, next) : null;

  const [die, setDie] = useState<number | null>(knownDie ?? null);
  const [method, setMethod] = useState<'average' | 'roll'>('average');
  const [subclass, setSubclass] = useState('');
  const [asiMode, setAsiMode] = useState<'plus-two' | 'plus-one-one'>('plus-two');
  const [asiA, setAsiA] = useState<Ability | ''>('');
  const [asiB, setAsiB] = useState<Ability | ''>('');
  const [cantrips, setCantrips] = useState<string[]>([]);
  const [book, setBook] = useState<string[]>([]);
  const [arcanum, setArcanum] = useState('');
  const [prepared, setPrepared] = useState<string[]>(
    () => before?.spells.prepared.map((s) => s.id) ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!sheet.levelUpTo) return result ? <p className="notice">{result}</p> : null;

  const conMod = Math.floor(((before?.scores.con ?? sheet.abilityScores.con ?? 10) - 10) / 2);
  const average = die ? Math.max(1, (FIXED[die] ?? 1) + conMod) + speciesBonus : null;

  const asi: AsiChoice | undefined =
    need?.asi && asiA
      ? asiMode === 'plus-two'
        ? { mode: 'plus-two', ability: asiA }
        : asiB
          ? { mode: 'plus-one-one', first: asiA, second: asiB }
          : undefined
      : undefined;
  const choices: LevelChoices = need
    ? {
        ...(need.subclassOptions.length ? { subclass } : {}),
        ...(asi ? { asi } : {}),
        ...(need.newCantrips ? { cantrips } : {}),
        ...(need.spellbookAdd ? { spellbook: book } : {}),
        ...(need.prepared ? { spells: prepared } : {}),
        ...(need.arcanumLevel ? { arcanum } : {}),
      }
    : {};
  const problems =
    need && build && before
      ? checkLevelChoices(
          build,
          history,
          next,
          choices,
          {
            cantrips: before.spells.cantrips.map((s) => s.id),
            spellbook: before.spells.spellbook.map((s) => s.id),
          },
          before.scores,
        )
      : [];

  const knownCantrips = before?.spells.cantrips.map((s) => s.id) ?? [];
  const knownBook = before?.spells.spellbook.map((s) => s.id) ?? [];
  const spellLevels = need ? Array.from({ length: need.maxSpellLevel }, (_, i) => i + 1) : [];
  const classSpells = build ? spellLevels.flatMap((l) => spellsFor(build.classId, l)) : [];
  const bookOptions = spellLevels
    .flatMap((l) => spellsFor('wizard', l))
    .filter((s) => !knownBook.includes(s.id));
  const preparedOptions = need?.spellbookAdd
    ? classSpells.filter((s) => knownBook.includes(s.id) || book.includes(s.id))
    : classSpells;

  const levelUp = async () => {
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/level-up`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'if-match': `"${sheet.version}"` },
          body: JSON.stringify({
            hp: method,
            ...(knownDie ? {} : { hitDie: die }),
            ...(need ? { choices } : {}),
          }),
        },
      );
      const d = CharacterResponse.parse(json).data;
      if (d.view === 'full') {
        const gained = d.sheet.hpMax - sheet.hpMax;
        setResult(
          `Level ${d.sheet.level ?? next}! Max HP ${sheet.hpMax} → ${d.sheet.hpMax} (+${gained}).`,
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

  const subFeatures = build && subclass ? subclassFeaturesAt(build.classId, subclass, next) : [];

  return (
    <section
      className="card stack level-up"
      aria-labelledby="level-up-heading"
      data-testid="level-up"
    >
      <h2 id="level-up-heading">
        <Icon name="party" /> Ready to level up!
      </h2>
      <p>
        The DM has granted a new level:{' '}
        <strong>
          level {from} → {next}
        </strong>
        {sheet.levelUpTo > next
          ? ` (you may go up to level ${sheet.levelUpTo}, one at a time)`
          : ''}
        .
      </p>
      {!canLevel ? (
        <p className="muted small">The character’s player levels up here.</p>
      ) : (
        <>
          {need && (
            <>
              <h3 className="small">
                What you gain at level {next}
                {need.proficiencyBonus > (before?.proficiencyBonus ?? 2)
                  ? ` · Proficiency bonus becomes +${need.proficiencyBonus}`
                  : ''}
              </h3>
              {need.features.length + subFeatures.length > 0 ? (
                <ul className="plain stack">
                  {[...need.features, ...subFeatures].map((f) => (
                    <li key={`${f.subclass ?? ''}${f.name}`}>
                      <details>
                        <summary>
                          <strong>{f.name}</strong>
                        </summary>
                        <p className="small">{f.text}</p>
                      </details>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="small muted">No new class features at this level.</p>
              )}

              {need.subclassOptions.length > 0 && (
                <fieldset className="plain-fieldset">
                  <legend>Choose your subclass</legend>
                  {need.subclassOptions.map((s) => (
                    <label key={s.id} className="block">
                      <input
                        type="radio"
                        name="subclass"
                        checked={subclass === s.id}
                        onChange={() => setSubclass(s.id)}
                      />{' '}
                      <strong>{s.name}</strong> <span className="small muted">{s.summary}</span>
                    </label>
                  ))}
                  {/* The free rules give most classes one subclass; our own classes have several. */}
                  {need.subclassOptions.length === 1 && (
                    <p className="small muted">
                      Only the subclass from the free rules is listed; your DM can allow others by
                      editing the sheet.
                    </p>
                  )}
                </fieldset>
              )}

              {need.asi && before && (
                <fieldset className="plain-fieldset">
                  <legend>
                    {next === 19
                      ? 'Epic Boon (taken as an Ability Score Improvement)'
                      : 'Ability Score Improvement'}
                  </legend>
                  <label className="block">
                    <input
                      type="radio"
                      name="asi-mode"
                      checked={asiMode === 'plus-two'}
                      onChange={() => setAsiMode('plus-two')}
                    />{' '}
                    +2 to one ability
                  </label>
                  <label className="block">
                    <input
                      type="radio"
                      name="asi-mode"
                      checked={asiMode === 'plus-one-one'}
                      onChange={() => setAsiMode('plus-one-one')}
                    />{' '}
                    +1 to two abilities
                  </label>
                  <div className="row">
                    {[asiA, ...(asiMode === 'plus-one-one' ? [asiB] : [])].map((v, i) => (
                      <select
                        key={i}
                        value={v}
                        aria-label={i === 0 ? 'First ability' : 'Second ability'}
                        onChange={(e) =>
                          (i === 0 ? setAsiA : setAsiB)(e.target.value as Ability | '')
                        }
                      >
                        <option value="">Choose…</option>
                        {ABILITIES.map((a) => {
                          const cap = before.scores[a] + (asiMode === 'plus-two' ? 2 : 1) > 20;
                          const taken = asiMode === 'plus-one-one' && (i === 0 ? asiB : asiA) === a;
                          return (
                            <option key={a} value={a} disabled={cap || taken}>
                              {ABILITY_NAMES[a]} ({before.scores[a]})
                            </option>
                          );
                        })}
                      </select>
                    ))}
                  </div>
                  <p className="small muted">
                    Want a feat instead? Agree it with your DM and note it on your sheet.
                  </p>
                </fieldset>
              )}

              {need.newCantrips > 0 && build && (
                <SpellPicker
                  label="New cantrips"
                  options={spellsFor(build.classId, 0).filter((s) => !knownCantrips.includes(s.id))}
                  selected={cantrips}
                  max={need.newCantrips}
                  onChange={setCantrips}
                />
              )}
              {need.spellbookAdd > 0 && (
                <SpellPicker
                  label={`Add to your spellbook (up to level ${need.maxSpellLevel})`}
                  options={bookOptions}
                  selected={book}
                  max={need.spellbookAdd}
                  onChange={(ids) => {
                    setBook(ids);
                    setPrepared((p) => p.filter((x) => knownBook.includes(x) || ids.includes(x)));
                  }}
                />
              )}
              {need.arcanumLevel > 0 && build && (
                <SpellPicker
                  label={`Mystic Arcanum (one level ${need.arcanumLevel} spell, once per Long Rest without a slot)`}
                  options={spellsFor(build.classId, need.arcanumLevel)}
                  selected={arcanum ? [arcanum] : []}
                  max={1}
                  onChange={(ids) => setArcanum(ids[0] ?? '')}
                />
              )}
              {need.prepared > 0 && (
                <SpellPicker
                  label={`Prepared spells (level 1–${need.maxSpellLevel})`}
                  options={preparedOptions}
                  selected={prepared}
                  max={need.prepared}
                  onChange={setPrepared}
                />
              )}
            </>
          )}
          {!need && build && next > MAX_SUPPORTED_LEVEL && (
            <p className="small muted">
              Choices above level {MAX_SUPPORTED_LEVEL} (features, spells) aren’t in the wizard yet:
              agree them with your DM. HP is handled here.
            </p>
          )}

          {!knownDie && (
            <label className="field">
              <span>Your class’s hit die</span>
              <select value={die ?? ''} onChange={(e) => setDie(Number(e.target.value) || null)}>
                <option value="">Choose…</option>
                <option value={6}>d6 (Sorcerer, Wizard)</option>
                <option value={8}>d8 (Bard, Cleric, Druid, Monk, Rogue, Tinkerer, Warlock)</option>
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
          {!build && (
            <p className="small muted">
              This sheet wasn’t made with the builder, so add your new features and spells by hand
              after levelling up.
            </p>
          )}
          {problems.length > 0 && (
            <ul className="small muted">
              {problems.map((p) => (
                <li key={p.field}>{p.message}</li>
              ))}
            </ul>
          )}
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={busy || !die || problems.length > 0}
              onClick={() => void levelUp()}
              data-testid="level-up-button"
            >
              {busy ? 'Levelling up…' : `Level up to ${next}`}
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
