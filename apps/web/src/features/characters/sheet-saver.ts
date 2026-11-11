import type { CharacterFields, CharacterSheet } from '@vtt/shared';
import {
  FIELD_KEYS,
  fromSheet,
  rebase,
  toPatch,
  type FieldKey,
  type FormValues,
} from './sheet-form';

/**
 * Autosave for one character sheet (T2.04/T2.06; CHARACTER_SHEETS.md §6.5).
 *
 * - Edits are debounced, then sent as a patch of the changed fields with `If-Match`.
 *   One request at a time; edits made meanwhile are kept and sent next.
 * - "Saved" is shown only after the SERVER accepted the change.
 * - Version conflict (another tab, another device, the DM): load the latest sheet and
 *   `rebase` — my untouched-elsewhere fields are resent, fields changed on both sides take
 *   the other side's value and are reported. Nothing is silently overwritten.
 * - Invalid fields stay local with a message and are not sent; valid ones still save.
 * - Network/server failure: keep everything, retry later.
 * - Locked (awaiting review, rejected, retired): stop editing, show the reason.
 */

export type SaveResult =
  | { kind: 'ok'; sheet: CharacterSheet }
  | { kind: 'stale' }
  | { kind: 'invalid'; errors: Partial<Record<FieldKey, string>> }
  | { kind: 'locked'; message: string }
  | { kind: 'failed' };

export type SaverTransport = {
  patch(version: number, patch: CharacterFields): Promise<SaveResult>;
  load(): Promise<CharacterSheet>;
};

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error' | 'locked';

export type SaverState = {
  sheet: CharacterSheet;
  values: FormValues;
  errors: Partial<Record<FieldKey, string>>;
  status: SaveStatus;
  /** A one-off message (conflict outcome, lock reason, retrying). */
  notice: string | null;
  /** `info` for neutral news (locked, submitted); `warning` for conflicts and retries. */
  noticeTone: 'info' | 'warning';
};

type Timers = {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
};
const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export const LABEL: Partial<Record<FieldKey, string>> = {
  name: 'name',
  classLabel: 'class',
  speciesLabel: 'species',
  backgroundLabel: 'background',
  level: 'level',
  hpMax: 'maximum HP',
  hpCurrent: 'current HP',
  tempHp: 'temporary HP',
  armorClass: 'Armor Class',
  'speed.walk': 'speed',
  size: 'size',
  appearance: 'appearance',
  backstory: 'backstory',
};
const RETRYING = 'Could not save. Retrying…';
const label = (k: FieldKey) => LABEL[k] ?? k.replace('abilityScores.', '').toUpperCase();

export class SheetSaver {
  #t: SaverTransport;
  #timers: Timers;
  #debounceMs: number;
  #retryMs: number;
  #listener: (s: SaverState) => void;
  #state: SaverState;
  /** Values the server holds for `#state.sheet.version`. */
  #base: FormValues;
  #pending = new Set<FieldKey>();
  #inFlight = false;
  #timer: unknown = null;
  #closed = false;
  /** The save currently running, if any. */
  #current: Promise<void> | null = null;

  constructor(opts: {
    sheet: CharacterSheet;
    transport: SaverTransport;
    onChange: (s: SaverState) => void;
    locked?: string | null;
    debounceMs?: number;
    retryMs?: number;
    timers?: Timers;
  }) {
    this.#t = opts.transport;
    this.#timers = opts.timers ?? realTimers;
    this.#debounceMs = opts.debounceMs ?? 700;
    this.#retryMs = opts.retryMs ?? 3_000;
    this.#listener = opts.onChange;
    this.#base = fromSheet(opts.sheet);
    this.#state = {
      sheet: opts.sheet,
      values: { ...this.#base },
      errors: {},
      status: opts.locked ? 'locked' : 'saved',
      notice: opts.locked ?? null,
      noticeTone: 'info',
    };
  }

  get state(): SaverState {
    return this.#state;
  }

  /** True while something is not yet on the server. */
  get dirty(): boolean {
    return this.#pending.size > 0 || this.#inFlight;
  }

  set(key: FieldKey, value: string): void {
    if (this.#state.status === 'locked' || this.#closed) return;
    const values = { ...this.#state.values, [key]: value };
    if (value === this.#base[key]) this.#pending.delete(key);
    else this.#pending.add(key);
    const errors: Partial<Record<FieldKey, string>> = Object.fromEntries(
      Object.entries(this.#state.errors).filter(([k]) => k !== key),
    );
    this.#emit({
      values,
      errors,
      notice: null,
      status: this.#pending.size ? 'unsaved' : this.#idleStatus(),
    });
    this.#schedule(this.#debounceMs);
  }

  /** Save now (e.g. before leaving the page). */
  /**
   * Save now and wait until nothing is left (e.g. before signing out): waits for a save
   * already in flight, then sends what was typed meanwhile. Stops on an invalid field or
   * a lock, and after a few rounds, so it always ends.
   */
  async flush(): Promise<void> {
    for (let round = 0; round < 4; round++) {
      this.#cancelTimer();
      if (this.#current) await this.#current;
      if (this.#pending.size === 0 || this.#closed) return;
      if (this.#state.status === 'locked' || this.#state.status === 'error') {
        // An invalid field stays local; still try once to send the valid ones.
        if (round > 0) return;
      }
      await this.#save();
    }
  }

  close(): void {
    this.#closed = true;
    this.#cancelTimer();
  }

  /**
   * Take a newer server copy produced by another action (submit, review) while nothing is
   * unsaved here. `locked` re-evaluates whether this viewer may still edit it.
   */
  adopt(sheet: CharacterSheet, locked: string | null, notice: string | null = null): void {
    if (this.dirty) return; // never drop unsaved edits; the next save will reconcile
    this.#cancelTimer();
    this.#base = fromSheet(sheet);
    this.#emit({
      sheet,
      values: { ...this.#base },
      errors: {},
      status: locked ? 'locked' : 'saved',
      notice: locked ?? notice,
      noticeTone: 'info',
    });
  }

  #idleStatus(): SaveStatus {
    return this.#inFlight ? 'saving' : 'saved';
  }

  #emit(patch: Partial<SaverState>): void {
    this.#state = { ...this.#state, ...patch };
    if (!this.#closed) this.#listener(this.#state);
  }

  #cancelTimer(): void {
    if (this.#timer !== null) this.#timers.clear(this.#timer);
    this.#timer = null;
  }

  #schedule(ms: number): void {
    this.#cancelTimer();
    this.#timer = this.#timers.set(() => {
      this.#timer = null;
      void this.#save();
    }, ms);
  }

  #save(): Promise<void> {
    if (this.#current) return this.#current;
    const run = this.#saveOnce().finally(() => {
      if (this.#current === run) this.#current = null;
    });
    this.#current = run;
    return run;
  }

  async #saveOnce(): Promise<void> {
    if (this.#inFlight || this.#closed || this.#state.status === 'locked') return;
    if (this.#pending.size === 0) return;
    const keys = FIELD_KEYS.filter((k) => this.#pending.has(k));
    const checked = toPatch(this.#state.values, keys);
    let sendKeys = keys;
    let localErrors: Partial<Record<FieldKey, string>> = {};
    if (!checked.ok) {
      localErrors = checked.errors;
      sendKeys = keys.filter((k) => !(k in checked.errors));
    }
    const valid = toPatch(this.#state.values, sendKeys);
    if (sendKeys.length === 0 || !valid.ok) {
      this.#emit({ errors: { ...this.#state.errors, ...localErrors }, status: 'error' });
      return;
    }
    const sent: Partial<FormValues> = {};
    for (const k of sendKeys) sent[k] = this.#state.values[k];

    this.#inFlight = true;
    this.#emit({ status: 'saving', errors: { ...this.#state.errors, ...localErrors } });
    let r: SaveResult;
    try {
      r = await this.#t.patch(this.#state.sheet.version, valid.patch);
    } catch {
      r = { kind: 'failed' };
    }
    this.#inFlight = false;
    if (this.#closed) return;

    switch (r.kind) {
      case 'ok': {
        // Server values for what we sent; keep anything typed while the request was out.
        const serverValues = fromSheet(r.sheet);
        const values = { ...serverValues };
        this.#pending.clear();
        for (const k of FIELD_KEYS) {
          const typedSince = this.#state.values[k] !== (k in sent ? sent[k] : this.#base[k]);
          if (typedSince || k in localErrors) {
            values[k] = this.#state.values[k];
            if (values[k] !== serverValues[k]) this.#pending.add(k);
          }
        }
        this.#base = serverValues;
        const status: SaveStatus = Object.keys(localErrors).length
          ? 'error'
          : this.#pending.size
            ? 'unsaved'
            : 'saved';
        // A conflict message stays until the next edit; a retry message is resolved now.
        const notice = this.#state.notice === RETRYING ? null : this.#state.notice;
        this.#emit({ sheet: r.sheet, values, status, notice });
        if (this.#pending.size && status !== 'error') this.#schedule(this.#debounceMs);
        return;
      }
      case 'stale': {
        let latest: CharacterSheet;
        try {
          latest = await this.#t.load();
        } catch {
          this.#emit({ status: 'error', notice: RETRYING, noticeTone: 'warning' });
          this.#schedule(this.#retryMs);
          return;
        }
        if (this.#closed) return;
        const remote = fromSheet(latest);
        const merged = rebase(this.#base, this.#state.values, remote, this.#pending);
        this.#base = remote;
        this.#pending = new Set(merged.resend);
        const notice = merged.overwritten.length
          ? `This character was changed somewhere else at the same time. Their ${merged.overwritten
              .map(label)
              .join(', ')} was kept.`
          : null;
        this.#emit({
          sheet: latest,
          values: merged.values,
          status: this.#pending.size ? 'unsaved' : 'saved',
          notice,
          noticeTone: 'warning',
        });
        if (this.#pending.size) this.#schedule(0);
        return;
      }
      case 'invalid':
        this.#emit({
          errors: { ...this.#state.errors, ...localErrors, ...r.errors },
          status: 'error',
        });
        return;
      case 'locked':
        this.#cancelTimer();
        this.#emit({ status: 'locked', notice: r.message, noticeTone: 'info' });
        return;
      case 'failed':
        this.#emit({ status: 'error', notice: RETRYING, noticeTone: 'warning' });
        this.#schedule(this.#retryMs);
        return;
    }
  }
}
