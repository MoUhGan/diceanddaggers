import type { CharacterFields, CharacterSheet } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { SheetSaver, type SaveResult, type SaverState } from './sheet-saver';

/** T2.04/T2.06 — autosave behaviour against a scripted fake server and manual timers. */

const base = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Wren',
  classLabel: null,
  speciesLabel: null,
  backgroundLabel: null,
  level: 1,
  abilityScores: { str: null, dex: null, con: null, int: null, wis: null, cha: null },
  hpMax: 10,
  hpCurrent: 10,
  tempHp: 0,
  armorClass: null,
  speed: { walk: null, fly: null, swim: null, climb: null, burrow: null },
  size: null,
  appearance: '',
  backstory: '',
  status: 'draft',
  version: 0,
} as unknown as CharacterSheet;

/** A fake server holding one sheet with optimistic versions. */
function server(start = base) {
  let current = start;
  const calls: { version: number; patch: CharacterFields }[] = [];
  let next: ((p: CharacterFields) => SaveResult) | null = null;
  let gate: Promise<void> | null = null;
  const apply = (p: CharacterFields): CharacterSheet => {
    const { abilityScores, speed, ...rest } = p;
    current = {
      ...current,
      ...rest,
      abilityScores: { ...current.abilityScores, ...abilityScores },
      speed: { ...current.speed, ...speed },
      version: current.version + 1,
    } as CharacterSheet;
    return current;
  };
  return {
    calls,
    get current() {
      return current;
    },
    /** Someone else edits the sheet. */
    otherDevice(p: CharacterFields) {
      apply(p);
    },
    once(fn: (p: CharacterFields) => SaveResult) {
      next = fn;
    },
    hold() {
      let release: () => void = () => undefined;
      gate = new Promise<void>((r) => (release = r));
      return () => release();
    },
    transport: {
      async patch(version: number, p: CharacterFields): Promise<SaveResult> {
        calls.push({ version, patch: p });
        if (gate) {
          const g = gate;
          gate = null;
          await g;
        }
        if (next) {
          const fn = next;
          next = null;
          return fn(p);
        }
        if (version !== current.version) return { kind: 'stale' };
        return { kind: 'ok', sheet: apply(p) };
      },
      async load() {
        return current;
      },
    },
  };
}

function manualTimers() {
  const due: { fn: () => void; ms: number; id: number }[] = [];
  let id = 0;
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        due.push({ fn, ms, id: ++id });
        return id;
      },
      clear: (h: unknown) => {
        const i = due.findIndex((d) => d.id === h);
        if (i >= 0) due.splice(i, 1);
      },
    },
    /** Run every scheduled timer (and the ones they schedule), letting promises settle. */
    async run() {
      for (let n = 0; n < 20 && due.length; n++) {
        const d = due.shift();
        d?.fn();
        await new Promise((r) => setTimeout(r, 0));
      }
    },
    get pending() {
      return due.length;
    },
  };
}

function setup(start = base, locked: string | null = null) {
  const srv = server(start);
  const clock = manualTimers();
  const seen: SaverState[] = [];
  const saver = new SheetSaver({
    sheet: start,
    transport: srv.transport,
    onChange: (s) => seen.push(s),
    locked,
    timers: clock.timers,
  });
  return { srv, clock, saver, seen };
}

describe('SheetSaver (T2.04/T2.06)', () => {
  it('debounces edits into one patch of only the changed fields; Saved only after the server accepts', async () => {
    const { srv, clock, saver } = setup();
    saver.set('name', 'W');
    saver.set('name', 'Wren the Bold');
    saver.set('level', '2');
    expect(saver.state.status).toBe('unsaved');
    expect(srv.calls).toHaveLength(0);
    await clock.run();
    expect(srv.calls).toEqual([{ version: 0, patch: { name: 'Wren the Bold', level: 2 } }]);
    expect(saver.state.status).toBe('saved');
    expect(saver.state.sheet.version).toBe(1);
    expect(saver.dirty).toBe(false);
  });

  it('typing back the saved value is not a change', async () => {
    const { srv, clock, saver } = setup();
    saver.set('name', 'X');
    saver.set('name', 'Wren');
    await clock.run();
    expect(srv.calls).toHaveLength(0);
    expect(saver.state.status).toBe('saved');
  });

  it('edits made while a save is in flight are kept and sent next, against the new version', async () => {
    const { srv, clock, saver } = setup();
    const release = srv.hold();
    saver.set('level', '2');
    const first = clock.run();
    await new Promise((r) => setTimeout(r, 0));
    expect(saver.state.status).toBe('saving');
    saver.set('backstory', 'Typed during the save');
    release();
    await first;
    await clock.run();
    expect(srv.calls.map((c) => [c.version, c.patch])).toEqual([
      [0, { level: 2 }],
      [1, { backstory: 'Typed during the save' }],
    ]);
    expect(saver.state.values.backstory).toBe('Typed during the save');
    expect(saver.state.status).toBe('saved');
  });

  it('conflict: my field nobody else touched is resent; a field changed on both sides keeps theirs, and I am told', async () => {
    const { srv, clock, saver } = setup();
    srv.otherDevice({ backstory: 'Written on the phone', appearance: 'Tall' }); // now version 1
    saver.set('level', '3');
    saver.set('backstory', 'Written on the laptop');
    await clock.run();
    expect(srv.calls[0]?.version).toBe(0); // refused as stale
    expect(srv.calls[1]).toEqual({ version: 1, patch: { level: 3 } });
    expect(srv.current).toMatchObject({
      level: 3,
      backstory: 'Written on the phone',
      appearance: 'Tall',
      version: 2,
    });
    expect(saver.state.values.backstory).toBe('Written on the phone');
    expect(saver.state.notice).toMatch(/changed somewhere else.*backstory was kept/);
    expect(saver.state.status).toBe('saved');
  });

  it('invalid fields stay local with a message; valid ones still save', async () => {
    const { srv, clock, saver } = setup();
    saver.set('abilityScores.str', '40');
    saver.set('classLabel', 'Ranger');
    await clock.run();
    expect(srv.calls).toEqual([{ version: 0, patch: { classLabel: 'Ranger' } }]);
    expect(saver.state.errors['abilityScores.str']).toBe('Use a whole number from 1 to 30.');
    expect(saver.state.values['abilityScores.str']).toBe('40');
    expect(saver.state.status).toBe('error');
    saver.set('abilityScores.str', '18');
    await clock.run();
    expect(srv.calls[1]).toEqual({ version: 1, patch: { abilityScores: { str: 18 } } });
    expect(saver.state.status).toBe('saved');
  });

  it('a failed request keeps the edit and retries', async () => {
    const { srv, clock, saver } = setup();
    srv.once(() => ({ kind: 'failed' }));
    saver.set('level', '5');
    await clock.run(); // fails, then the retry timer runs and succeeds
    expect(srv.calls).toHaveLength(2);
    expect(srv.current.level).toBe(5);
    expect(saver.state.status).toBe('saved');
  });

  it('locked by the server: stops editing and shows why; a locked sheet starts read-only', async () => {
    const { srv, clock, saver } = setup();
    srv.once(() => ({ kind: 'locked', message: 'Waiting for the DM' }));
    saver.set('level', '5');
    await clock.run();
    expect(saver.state).toMatchObject({ status: 'locked', notice: 'Waiting for the DM' });
    saver.set('level', '6');
    expect(saver.state.values.level).toBe('5');
    const ro = setup(base, 'Retired');
    ro.saver.set('name', 'x');
    expect(ro.saver.state.values.name).toBe('Wren');
    expect(ro.clock.pending).toBe(0);
  });

  it('flush() saves immediately', async () => {
    const { srv, saver } = setup();
    saver.set('level', '7');
    await saver.flush();
    expect(srv.current.level).toBe(7);
  });
});

describe('SheetSaver.flush before sign-out (T2.06)', () => {
  it('waits for a save already in flight, then sends edits typed meanwhile', async () => {
    const { srv, clock, saver } = setup();
    const release = srv.hold();
    saver.set('level', '2');
    void clock.run(); // the debounced save starts and is held by the server
    await new Promise((r) => setTimeout(r, 0));
    saver.set('backstory', 'Typed while saving');
    const flushed = saver.flush();
    release();
    await flushed;
    expect(srv.current).toMatchObject({ level: 2, backstory: 'Typed while saving' });
    expect(saver.dirty).toBe(false);
  });

  it('with an invalid field, the valid ones are still sent and flush ends', async () => {
    const { srv, saver } = setup();
    saver.set('abilityScores.str', '99');
    saver.set('classLabel', 'Ranger');
    await saver.flush();
    expect(srv.current.classLabel).toBe('Ranger');
    expect(saver.state.status).toBe('error');
  });
});

describe('SheetSaver.adopt after submit (T2.10)', () => {
  it('takes the server copy and re-evaluates the lock; never while edits are unsaved', async () => {
    const { saver } = setup();
    const ready = { ...base, status: 'ready', version: 1, submittedRevision: 1 } as CharacterSheet;
    saver.adopt(ready, null, 'Marked ready.');
    expect(saver.state).toMatchObject({
      status: 'saved',
      notice: 'Marked ready.',
      noticeTone: 'info',
    });
    expect(saver.state.sheet.status).toBe('ready');
    const review = { ...ready, status: 'pending_review', version: 2 } as CharacterSheet;
    saver.adopt(review, 'Waiting for the DM');
    expect(saver.state).toMatchObject({ status: 'locked', notice: 'Waiting for the DM' });

    const other = setup();
    other.saver.set('level', '9');
    other.saver.adopt(ready, null);
    expect(other.saver.state.values.level).toBe('9'); // unsaved edit kept
    expect(other.saver.state.sheet.version).toBe(0);
  });
});
