'use client';

import {
  ABILITIES,
  CharacterResponse,
  SIZES,
  missingFields,
  type CharacterFields,
  type CharacterSheet,
} from '@vtt/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callGameApi, GameApiError } from '../../lib/game-api';
import { registerPendingSave } from '../../lib/pending-saves';
import { FIELD_TEXT, STATUS_TEXT, nextStep } from './character-labels';
import { FIELD_KEYS, type FieldKey, type FormValues } from './sheet-form';
import { SheetSaver, type SaveResult, type SaverState } from './sheet-saver';

/**
 * The Phase 2 sheet editor (T2.04; fields per CHARACTER_SHEETS.md §4.1.1). Every change
 * autosaves to the server (T2.06); the status line says "Saved" only once the server has
 * it. Nothing is calculated here — all values are typed in.
 */

const ABILITY_TEXT = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
} as const;
const SIZE_TEXT = {
  tiny: 'Tiny',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  huge: 'Huge',
  gargantuan: 'Gargantuan',
} as const;
const SAVE_TEXT = {
  saved: 'All changes saved',
  unsaved: 'Unsaved changes…',
  saving: 'Saving…',
  error: 'Not saved',
  locked: 'Read-only',
} as const;

function transport(url: string): {
  patch(version: number, patch: CharacterFields): Promise<SaveResult>;
  load(): Promise<CharacterSheet>;
} {
  const full = (json: unknown) => {
    const d = CharacterResponse.parse(json).data;
    if (d.view !== 'full') throw new Error('not editable');
    return d.sheet;
  };
  return {
    async patch(version, patch) {
      try {
        const { json } = await callGameApi(url, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', 'if-match': `"${version}"` },
          body: JSON.stringify({ changes: patch }),
        });
        return { kind: 'ok', sheet: full(json) };
      } catch (err) {
        if (!(err instanceof GameApiError)) return { kind: 'failed' };
        const f = err.failure;
        if (f.status === 412) return { kind: 'stale' };
        if (f.status === 409 || f.status === 403) return { kind: 'locked', message: f.message };
        if (f.status === 422) {
          const errors: Partial<Record<FieldKey, string>> = {};
          for (const d of f.details) {
            const k = d.field.replace(/^changes\./, '');
            if ((FIELD_KEYS as readonly string[]).includes(k)) errors[k as FieldKey] = d.message;
          }
          return Object.keys(errors).length
            ? { kind: 'invalid', errors }
            : { kind: 'locked', message: f.message };
        }
        return { kind: 'failed' };
      }
    },
    async load() {
      return full((await callGameApi(url)).json);
    },
  };
}

/** The readiness checklist, from what is typed right now. */
function missingNow(profile: string, v: FormValues): string[] {
  const num = (s: string) => (s.trim() === '' || !/^-?\d+$/.test(s.trim()) ? null : Number(s));
  return missingFields(profile, {
    name: v.name,
    classLabel: v.classLabel.trim() === '' ? null : v.classLabel,
    level: num(v.level),
    abilityScores: Object.fromEntries(
      ABILITIES.map((a) => [a, num(v[`abilityScores.${a}`])]),
    ) as CharacterSheet['abilityScores'],
    armorClass: num(v.armorClass),
    speed: { walk: num(v['speed.walk']) } as CharacterSheet['speed'],
  });
}

export function SheetEditor({
  url,
  sheet,
  locked,
}: {
  /** The character's API path. */
  url: string;
  sheet: CharacterSheet;
  /** Why this viewer cannot edit, or null. */
  locked: string | null;
}) {
  const [state, setState] = useState<SaverState | null>(null);
  const saverRef = useRef<SheetSaver | null>(null);

  useEffect(() => {
    const saver = new SheetSaver({ sheet, transport: transport(url), onChange: setState, locked });
    saverRef.current = saver;
    setState(saver.state);
    const warn = (e: BeforeUnloadEvent) => {
      if (saver.dirty) e.preventDefault(); // the browser asks before leaving unsaved edits
    };
    window.addEventListener('beforeunload', warn);
    const unregister = registerPendingSave(() => saver.flush()); // sign-out waits for it
    return () => {
      unregister();
      window.removeEventListener('beforeunload', warn);
      void saver.flush().finally(() => saver.close());
    };
    // One saver per loaded character; later server copies arrive through the saver itself.
  }, [url, sheet.id]);

  const missing = useMemo(
    () => (state ? missingNow(sheet.completenessProfile, state.values) : []),
    [state, sheet.completenessProfile],
  );
  if (!state) return null;
  const s = state.sheet;
  const ro = state.status === 'locked';
  const set = (k: FieldKey) => (e: { target: { value: string } }) =>
    saverRef.current?.set(k, e.target.value);

  const input = (
    k: FieldKey,
    label: string,
    opts: { type?: 'text' | 'number'; min?: number; max?: number; maxLength?: number } = {},
  ) => {
    const id = `f-${k.replace('.', '-')}`;
    const err = state.errors[k];
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          name={k}
          type={opts.type ?? 'text'}
          inputMode={opts.type === 'number' ? 'numeric' : undefined}
          min={opts.min}
          max={opts.max}
          maxLength={opts.maxLength}
          value={state.values[k]}
          disabled={ro}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${id}-error` : undefined}
          onChange={set(k)}
        />
        {err && (
          <span id={`${id}-error`} className="field-error">
            {err}
          </span>
        )}
      </div>
    );
  };

  return (
    <div data-testid="character-sheet">
      <h1 data-testid="character-name">{state.values.name.trim() || s.name}</h1>
      <p className="chips">
        <span className="chip" data-testid="character-status" data-status={s.status}>
          {STATUS_TEXT[s.status]}
        </span>
        <span className="muted small">Played by {s.ownerDisplayName}</span>
      </p>
      <p className="save-status" role="status" data-testid="save-status" data-status={state.status}>
        {SAVE_TEXT[state.status]}
      </p>
      {state.notice && (
        <p className={ro ? 'notice' : 'alert'} role="alert" data-testid="save-notice">
          {state.notice}
        </p>
      )}
      <p>{nextStep(s.status)}</p>
      {s.latestReview?.note && (
        <p className="notice" data-testid="review-note">
          DM note: {s.latestReview.note}
        </p>
      )}

      <section className="card" aria-labelledby="missing-heading">
        <h2 id="missing-heading">Ready check</h2>
        {missing.length === 0 ? (
          <p data-testid="missing-none">Everything required is filled in.</p>
        ) : (
          <>
            <p>Still needed before it can be marked ready:</p>
            <ul data-testid="missing-fields">
              {missing.map((f) => (
                <li key={f}>{FIELD_TEXT[f] ?? f}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      <form
        className="sheet-form"
        onSubmit={(e) => e.preventDefault()}
        aria-label="Character sheet"
      >
        <fieldset className="card" disabled={ro}>
          <legend>Who they are</legend>
          {input('name', 'Character name', { maxLength: 80 })}
          {input('classLabel', 'Class or role', { maxLength: 60 })}
          {input('speciesLabel', 'Species (optional)', { maxLength: 60 })}
          {input('backgroundLabel', 'Background (optional)', { maxLength: 60 })}
          {input('level', 'Level', { type: 'number', min: 1, max: 30 })}
          <div className="field">
            <label htmlFor="f-size">Size (optional)</label>
            <select id="f-size" value={state.values.size} onChange={set('size')} disabled={ro}>
              <option value="">Not set</option>
              {SIZES.map((z) => (
                <option key={z} value={z}>
                  {SIZE_TEXT[z]}
                </option>
              ))}
            </select>
          </div>
        </fieldset>

        <fieldset className="card">
          <legend>Ability scores</legend>
          <div className="ability-grid">
            {ABILITIES.map((a) =>
              input(`abilityScores.${a}`, ABILITY_TEXT[a], { type: 'number', min: 1, max: 30 }),
            ).map((el, i) => (
              <div key={ABILITIES[i]}>{el}</div>
            ))}
          </div>
        </fieldset>

        <fieldset className="card">
          <legend>Health and defense</legend>
          <p className="hint">Maximum HP starts at 1 — set it to your character’s real value.</p>
          {input('hpMax', 'Maximum HP', { type: 'number', min: 1, max: 9999 })}
          {input('hpCurrent', 'Current HP', { type: 'number', min: 0, max: 9999 })}
          {input('tempHp', 'Temporary HP (optional)', { type: 'number', min: 0, max: 9999 })}
          {input('armorClass', 'Armor Class', { type: 'number', min: 0, max: 99 })}
          {input('speed.walk', 'Walking speed', { type: 'number', min: 0, max: 999 })}
        </fieldset>

        <fieldset className="card">
          <legend>About them (optional)</legend>
          <TextArea
            id="f-appearance"
            label="Appearance"
            max={4000}
            value={state.values.appearance}
            error={state.errors.appearance}
            disabled={ro}
            onChange={set('appearance')}
          />
          <TextArea
            id="f-backstory"
            label="Backstory & personality"
            max={8000}
            value={state.values.backstory}
            error={state.errors.backstory}
            disabled={ro}
            onChange={set('backstory')}
          />
          <p className="muted small">Portraits can be added in a later update.</p>
        </fieldset>
      </form>
    </div>
  );
}

function TextArea(p: {
  id: string;
  label: string;
  max: number;
  value: string;
  error: string | undefined;
  disabled: boolean;
  onChange: (e: { target: { value: string } }) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={p.id}>{p.label}</label>
      <textarea
        id={p.id}
        rows={5}
        maxLength={p.max}
        value={p.value}
        disabled={p.disabled}
        aria-invalid={p.error ? true : undefined}
        aria-describedby={`${p.id}-count${p.error ? ` ${p.id}-error` : ''}`}
        onChange={p.onChange}
      />
      <span id={`${p.id}-count`} className="hint">
        {p.value.length} / {p.max}
      </span>
      {p.error && (
        <span id={`${p.id}-error`} className="field-error">
          {p.error}
        </span>
      )}
    </div>
  );
}
