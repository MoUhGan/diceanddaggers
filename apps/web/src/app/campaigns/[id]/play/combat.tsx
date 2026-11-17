'use client';

import type { CombatView, CombatantView, HealthBand } from '@vtt/shared';
import { useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';

/**
 * Combat tracker (MVP-3). Everything shown here is already filtered by the server for this
 * viewer: players never receive hidden combatants, notes or other people's exact HP.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

const BAND_TEXT: Record<HealthBand, string> = {
  healthy: 'Healthy',
  wounded: 'Wounded',
  down: 'Down',
};

export function CombatPanel({
  combat,
  command,
  canStart,
  canAct,
}: {
  combat: CombatView | null;
  command: Command;
  /** DM / co-DM with combat.manage. */
  canStart: boolean;
  /** Not a spectator. */
  canAct: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [addScene, setAddScene] = useState(true);

  const act = async (payload: unknown, expectedVersion?: number) => {
    setError(null);
    const r = await command('combat.act', payload, expectedVersion);
    if (!r.ok) setError(r.message);
    return r.ok;
  };

  if (!combat) {
    if (!canStart) return null;
    return (
      <section aria-labelledby="combat-heading" className="combat">
        <h2 id="combat-heading" className="small">
          Combat
        </h2>
        <div className="row">
          <label className="small">
            <input
              type="checkbox"
              checked={addScene}
              onChange={(e) => setAddScene(e.target.checked)}
            />{' '}
            Add every token on the scene
          </label>
          <button
            type="button"
            onClick={() => void act({ action: 'start', addSceneTokens: addScene })}
          >
            Start combat
          </button>
        </div>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  const manage = combat.canManage;
  const active = combat.combatants.find((c) => c.id === combat.activeCombatantId) ?? null;
  const myTurn = active?.isMine ?? false;

  return (
    <section aria-labelledby="combat-heading" className="combat">
      <h2 id="combat-heading" className="small">
        Combat · Round {combat.round}
      </h2>
      <p className="small" data-testid="combat-turn">
        {active ? (
          <>
            Turn: <strong>{active.name}</strong>
            {myTurn && ' (you!)'}
          </>
        ) : (
          <span className="muted">{manage ? 'Press Next to begin.' : 'Waiting for the DM…'}</span>
        )}
      </p>
      <div className="row">
        {manage && (
          <button
            type="button"
            onClick={() => void act({ action: 'turn', direction: 'prev' }, combat.version)}
          >
            ◀ Previous
          </button>
        )}
        {(manage || myTurn) && (
          <button
            type="button"
            onClick={() => void act({ action: 'turn', direction: 'next' }, combat.version)}
          >
            {manage ? 'Next ▶' : 'End my turn'}
          </button>
        )}
        {manage && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (window.confirm('End this combat? The tracker will be cleared.'))
                void act({ action: 'end' });
            }}
          >
            End combat
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <ol className="plain combat-list" data-testid="combat-list">
        {combat.combatants.map((c) => (
          <Row
            key={c.id}
            c={c}
            active={c.id === combat.activeCombatantId}
            manage={manage}
            canAct={canAct}
            act={act}
          />
        ))}
      </ol>
      {manage && <AddCombatant act={act} />}
    </section>
  );
}

function Row({
  c,
  active,
  manage,
  canAct,
  act,
}: {
  c: CombatantView;
  active: boolean;
  manage: boolean;
  canAct: boolean;
  act: (payload: unknown) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState('');
  const [open, setOpen] = useState(false);
  const editInit = manage || (c.isMine && canAct);
  const editHp = (manage || (c.isMine && canAct)) && c.hp !== null;
  const hp = (sign: 1 | -1) => {
    const n = Math.abs(Math.trunc(Number(amount)));
    if (!n) return;
    void act({ action: 'hp', combatantId: c.id, delta: sign * n }).then(
      (ok) => ok && setAmount(''),
    );
  };

  return (
    <li className={`combatant${active ? ' active' : ''}${c.isHidden ? ' hidden-combatant' : ''}`}>
      <div className="row">
        <span aria-label={active ? 'Acting now' : undefined}>{active ? '▶' : ' '}</span>
        {editInit ? (
          <input
            type="number"
            aria-label={`Initiative for ${c.name}`}
            defaultValue={c.initiative ?? ''}
            key={`init-${c.initiative ?? ''}`}
            style={{ width: '3.5rem' }}
            onBlur={(e) => {
              const v = e.target.value === '' ? null : Math.trunc(Number(e.target.value));
              if (v !== c.initiative)
                void act({ action: 'update', combatantId: c.id, initiative: v });
            }}
          />
        ) : (
          <span className="muted small" style={{ width: '3.5rem' }}>
            {c.initiative ?? '—'}
          </span>
        )}
        <strong>{c.name}</strong>
        {c.isMine && <span className="chip chip-accent">You</span>}
        {c.isHidden && <span className="chip chip-muted">Hidden</span>}
        <span className="small">
          {c.hp ? `${c.hp.current}/${c.hp.max} HP` : c.health ? BAND_TEXT[c.health] : ''}
        </span>
      </div>
      {c.conditions.length > 0 && <p className="small muted">{c.conditions.join(', ')}</p>}
      {editHp && (
        <div className="row">
          <input
            type="number"
            min={1}
            aria-label={`HP amount for ${c.name}`}
            value={amount}
            style={{ width: '4.5rem' }}
            onChange={(e) => setAmount(e.target.value)}
          />
          <button type="button" onClick={() => hp(-1)}>
            Damage
          </button>
          <button type="button" onClick={() => hp(1)}>
            Heal
          </button>
        </div>
      )}
      {manage && (
        <>
          <button type="button" className="link-button small" onClick={() => setOpen((o) => !o)}>
            {open ? 'Close' : 'Edit'}
          </button>
          {open && <EditCombatant c={c} act={act} />}
        </>
      )}
    </li>
  );
}

function EditCombatant({
  c,
  act,
}: {
  c: CombatantView;
  act: (payload: unknown) => Promise<boolean>;
}) {
  const [name, setName] = useState(c.name);
  const [conditions, setConditions] = useState(c.conditions.join(', '));
  const [hpMax, setHpMax] = useState(c.hp?.max ? String(c.hp.max) : '');
  const [notes, setNotes] = useState(c.notes ?? '');
  const [hidden, setHidden] = useState(c.isHidden ?? false);
  const save = () => {
    const payload: Record<string, unknown> = {
      action: 'update',
      combatantId: c.id,
      name: name.trim() || c.name,
      conditions: conditions
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 12),
      notes,
      isHidden: hidden,
    };
    // A PC's max HP lives on the sheet; only send it for others.
    if (!c.isMine && hpMax !== '' && c.hp?.max !== Number(hpMax))
      payload.hpMax = Math.trunc(Number(hpMax));
    void act(payload);
  };
  return (
    <div className="stack small">
      <label>
        Name <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Conditions (comma separated){' '}
        <input
          value={conditions}
          onChange={(e) => setConditions(e.target.value)}
          placeholder="prone, poisoned"
        />
      </label>
      <label>
        Max HP{' '}
        <input
          type="number"
          min={1}
          value={hpMax}
          onChange={(e) => setHpMax(e.target.value)}
          style={{ width: '5rem' }}
        />
      </label>
      <label>
        DM notes{' '}
        <textarea
          value={notes}
          maxLength={1000}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <label>
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />{' '}
        Hidden from players
      </label>
      <div className="row">
        <button type="button" onClick={save}>
          Save
        </button>
        <button
          type="button"
          className="danger"
          onClick={() => void act({ action: 'remove', combatantId: c.id })}
        >
          Remove from combat
        </button>
      </div>
    </div>
  );
}

function AddCombatant({ act }: { act: (payload: unknown) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [init, setInit] = useState('');
  const [hpMax, setHpMax] = useState('');
  const [hidden, setHidden] = useState(false);
  return (
    <form
      className="stack small"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        void act({
          action: 'add',
          name: name.trim(),
          initiative: init === '' ? null : Math.trunc(Number(init)),
          hpMax: hpMax === '' ? null : Math.max(1, Math.trunc(Number(hpMax))),
          isHidden: hidden,
        }).then((ok) => {
          if (ok) {
            setName('');
            setInit('');
            setHpMax('');
          }
        });
      }}
    >
      <strong>Add to combat</strong>
      <div className="row">
        <input
          aria-label="Name"
          placeholder="Goblin"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="Initiative"
          type="number"
          placeholder="Init"
          value={init}
          style={{ width: '4rem' }}
          onChange={(e) => setInit(e.target.value)}
        />
        <input
          aria-label="Max HP"
          type="number"
          min={1}
          placeholder="HP"
          value={hpMax}
          style={{ width: '4rem' }}
          onChange={(e) => setHpMax(e.target.value)}
        />
        <label>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />{' '}
          Hidden
        </label>
        <button type="submit">Add</button>
      </div>
    </form>
  );
}
