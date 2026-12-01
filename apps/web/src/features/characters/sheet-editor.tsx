'use client';

import { Icon } from '../ui/icon';
import {
  ABILITIES,
  CharacterResponse,
  SIZES,
  missingFields,
  type CharacterFields,
  type CharacterSheet,
} from '@vtt/shared';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { callGameApi, GameApiError } from '../../lib/game-api';
import { registerPendingSave } from '../../lib/pending-saves';
import { FIELD_TEXT, STATUS_TEXT, nextStep } from './character-labels';
import { FIELD_KEYS, type FieldKey, type FormValues } from './sheet-form';
import { CharacterPortrait } from './character-portrait';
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
  lockFor,
  submitAs,
  profile,
  canReview = false,
  tools,
  portraitAction,
  hideHero = false,
  formBehindButton = false,
  hideReadyCheck = false,
  actions,
  onSaved,
}: {
  /** More character options shown in one row with "✏️ Edit details" (PDF, download, delete). */
  actions?: ReactNode;
  /** The page shows the ready check elsewhere (at the top, with the builder). */
  hideReadyCheck?: boolean;
  /** Keep the long form closed until "✏️ Edit details" is pressed (owner request 2026-11-24). */
  formBehindButton?: boolean;
  /** Inside the sheet's ✏️ Edit tab: the sheet above already shows who they are. */
  hideHero?: boolean;
  /** Each saved copy of the sheet (so the sheet view stays current). */
  onSaved?: (s: CharacterSheet) => void;
  /** Under the picture: the upload button (when this viewer may change it). */
  portraitAction?: ReactNode;
  /** Character tools shown under the header (level-up, builder, PDF). */
  tools?: ReactNode;
  /** The character's API path. */
  url: string;
  sheet: CharacterSheet;
  /** Why this viewer cannot edit a given copy of the sheet, or null. */
  lockFor: (s: CharacterSheet) => string | null;
  /** The owner's submit action (T2.10): mark ready, or send for review; null = not the owner. */
  submitAs: 'ready' | 'review' | null;
  /** The campaign's CURRENT readiness rule: the one the server checks at submit (T2.08). */
  profile: string;
  /** This viewer may review this character (T2.11). */
  canReview?: boolean;
}) {
  // The first frame already shows the form (no blank flash when the Edit tab opens): the
  // saver's starting state is plain data, so it is built here and the real saver takes over.
  const [state, setState] = useState<SaverState | null>(
    () =>
      new SheetSaver({
        sheet,
        transport: transport(url),
        onChange: () => undefined,
        locked: lockFor(sheet),
      }).state,
  );
  const [formOpen, setFormOpen] = useState(!formBehindButton);
  const saverRef = useRef<SheetSaver | null>(null);

  useEffect(() => {
    const saver = new SheetSaver({
      sheet,
      transport: transport(url),
      onChange: setState,
      locked: lockFor(sheet),
    });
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

  const savedSheet = state?.sheet;
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);
  useEffect(() => {
    if (savedSheet) onSavedRef.current?.(savedSheet);
  }, [savedSheet]);
  const missing = useMemo(() => (state ? missingNow(profile, state.values) : []), [state, profile]);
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
    <div data-testid="character-sheet" className="character-page">
      {hideHero ? (
        <p
          className="save-status"
          role="status"
          data-testid="save-status"
          data-status={state.status}
        >
          {SAVE_TEXT[state.status]}
        </p>
      ) : (
        <header className="character-hero">
          <div className="character-hero-photo">
            <CharacterPortrait
              campaignId={s.campaignId}
              portraitAssetId={s.portraitAssetId}
              classLabel={state.values.classLabel || s.classLabel}
              size={128}
              name={s.name}
            />
            {portraitAction}
          </div>
          <div className="character-hero-body">
            <h1 data-testid="character-name">{state.values.name.trim() || s.name}</h1>
            <p className="character-hero-line">
              {[
                state.values.classLabel || s.classLabel,
                state.values.level.trim() ? `Level ${state.values.level.trim()}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'No class yet'}
            </p>
            <p className="chips">
              <span className="chip" data-testid="character-status" data-status={s.status}>
                {STATUS_TEXT[s.status]}
              </span>
              {s.isSelected && (
                <span className="chip chip-accent" data-testid="character-playing">
                  Playing
                </span>
              )}
              <span className="muted small">Played by {s.ownerDisplayName}</span>
            </p>
            <p
              className="save-status"
              role="status"
              data-testid="save-status"
              data-status={state.status}
            >
              {SAVE_TEXT[state.status]}
            </p>
          </div>
        </header>
      )}
      {state.notice && (
        <p
          className={state.noticeTone === 'info' ? 'notice' : 'alert'}
          role={state.noticeTone === 'info' ? 'status' : 'alert'}
          data-testid="save-notice"
        >
          {state.notice}
        </p>
      )}
      {!hideReadyCheck && <p className="next-step">{nextStep(s.status)}</p>}
      {s.latestReview?.note && (
        <p className="notice" data-testid="review-note">
          DM note: {s.latestReview.note}
        </p>
      )}

      {tools && <div className="sheet-tools">{tools}</div>}

      {canReview && s.status === 'pending_review' && saverRef.current && (
        <ReviewPanel url={url} saver={saverRef.current} lockFor={lockFor} />
      )}

      {!hideReadyCheck && (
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
          {submitAs &&
            !ro &&
            (s.status === 'draft' || s.status === 'changes_requested') &&
            saverRef.current && (
              <Submit
                url={url}
                saver={saverRef.current}
                as={submitAs}
                blocked={missing.length > 0}
                lockFor={lockFor}
              />
            )}
        </section>
      )}

      {formBehindButton && (
        <div className="sheet-actions" aria-label="Character options">
          <button
            type="button"
            className={formOpen ? '' : 'primary'}
            aria-expanded={formOpen || Object.keys(state.errors).length > 0}
            aria-controls="sheet-details-form"
            title="Name, scores, HP, Armor Class, appearance and story"
            onClick={() => setFormOpen((o) => !o)}
          >
            {formOpen ? (
              'Done editing'
            ) : (
              <>
                <Icon name="pencil" /> Edit details
              </>
            )}
          </button>
          {actions}
        </div>
      )}
      {(formOpen || Object.keys(state.errors).length > 0) && (
        <form
          id="sheet-details-form"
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
          </fieldset>
        </form>
      )}
    </div>
  );
}

/**
 * Mark ready / submit for review (T2.10). Saves anything pending first, then asks the
 * server, which validates what it has STORED — the checklist above is only a preview.
 */
function Submit({
  url,
  saver,
  as,
  blocked,
  lockFor,
}: {
  url: string;
  saver: SheetSaver;
  as: 'ready' | 'review';
  blocked: boolean;
  lockFor: (s: CharacterSheet) => string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const label = as === 'ready' ? 'Mark ready' : 'Submit for DM review';

  const go = async () => {
    setBusy(true);
    setResult(null);
    try {
      await saver.flush();
      if (saver.dirty || saver.state.status === 'error') {
        setResult({ ok: false, text: 'Fix the highlighted fields first, then try again.' });
        return;
      }
      const { json } = await callGameApi(`${url}/submit`, {
        method: 'POST',
        headers: { 'if-match': `"${saver.state.sheet.version}"` },
      });
      const d = CharacterResponse.parse(json).data;
      if (d.view !== 'full') throw new Error('unexpected view');
      const done =
        as === 'ready' ? 'Marked ready. You can still edit it.' : 'Sent to the DM for review.';
      saver.adopt(d.sheet, lockFor(d.sheet), done);
      setResult({ ok: true, text: done });
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 412) {
        setResult({
          ok: false,
          text: 'This character changed somewhere else. Check it, then try again.',
        });
      } else if (err instanceof GameApiError && err.failure.status === 422) {
        setResult({ ok: false, text: 'Some required fields are still empty (see the list).' });
      } else if (err instanceof GameApiError) {
        setResult({ ok: false, text: err.failure.message });
      } else {
        setResult({ ok: false, text: 'Could not reach the game server. Try again.' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {result && (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={result.ok ? 'notice' : 'alert'}
          data-testid="submit-result"
        >
          {result.text}
        </p>
      )}
      <p className="hint" id="submit-hint">
        {blocked
          ? 'Fill in everything on the list first.'
          : as === 'ready'
            ? 'Marking it ready lets you play with it.'
            : 'The DM reviews it before you can play. You cannot edit it while it waits.'}
      </p>
      <button
        type="button"
        className="primary"
        disabled={busy || blocked}
        aria-describedby="submit-hint"
        onClick={() => void go()}
      >
        {busy ? 'Submitting…' : label}
      </button>
    </div>
  );
}

/**
 * DM review (T2.11): approve, ask for changes, or reject, with an optional note for the
 * player. The decision is tied to the submitted revision; the server refuses anything else.
 */
function ReviewPanel({
  url,
  saver,
  lockFor,
}: {
  url: string;
  saver: SheetSaver;
  lockFor: (s: CharacterSheet) => string | null;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const DONE = {
    approve: 'Approved. The player can now play this character.',
    request_changes: 'Changes requested. The player will see your note.',
    reject: 'Rejected. The player can no longer use this character.',
  } as const;

  const decide = async (decision: 'approve' | 'request_changes' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      await saver.flush();
      const revision = saver.state.sheet.submittedRevision;
      if (revision === null) throw new Error('not submitted');
      const { json } = await callGameApi(`${url}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, revision, ...(note.trim() ? { note: note.trim() } : {}) }),
      });
      const d = CharacterResponse.parse(json).data;
      if (d.view !== 'full') throw new Error('unexpected view');
      saver.adopt(d.sheet, lockFor(d.sheet), DONE[decision]);
    } catch (err) {
      setError(
        err instanceof GameApiError
          ? err.failure.message
          : 'Could not reach the game server. Try again.',
      );
      setBusy(false);
      setConfirmReject(false);
    }
  };

  return (
    <section className="card" aria-labelledby="review-heading" data-testid="review-panel">
      <h2 id="review-heading">Review this character</h2>
      <p>Check the sheet below, then decide. The player sees your decision and note.</p>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="field">
        <label htmlFor="review-note">Note to the player (optional)</label>
        <textarea
          id="review-note"
          rows={3}
          maxLength={1000}
          value={note}
          disabled={busy}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => void decide('approve')}
        >
          Approve
        </button>
        <button type="button" disabled={busy} onClick={() => void decide('request_changes')}>
          Request changes
        </button>
        {confirmReject ? (
          <>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void decide('reject')}
            >
              Confirm reject
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmReject(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => setConfirmReject(true)}>
            Reject…
          </button>
        )}
      </div>
      {confirmReject && (
        <p className="hint">Rejecting is final: the player cannot edit or play this character.</p>
      )}
    </section>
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
