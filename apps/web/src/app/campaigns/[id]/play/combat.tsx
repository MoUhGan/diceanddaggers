'use client';

import {
  adjustDamage,
  concentrationDc,
  DAMAGE_TYPES,
  findMonster,
  monsterForCombatant,
  MONSTERS,
} from '@vtt/game-engine';
import {
  CONDITIONS,
  conditionInfo,
  type CombatView,
  type CombatantView,
  type HealthBand,
  type RollEntry,
  type RollMode,
} from '@vtt/shared';
import { useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';
import { EncounterDifficulty } from '../../../../features/combat/encounter-difficulty';
import { MonsterRolls } from '../../../../features/combat/monster-rolls';
import { EconomyPips } from '../../../../features/combat/economy';
import { ASKABLE } from '../../../../features/combat/roll-request';
import type { OnAim } from '../../../../features/map/aim';
import { MAP_DROP_TYPE } from '../../../../features/map/map-board';
import { DmNote } from '../../../../features/story/dm-note';
import { StatBlock } from '../../../../features/story/stat-block';

/**
 * Combat tracker (MVP-3). Everything shown here is already filtered by the server for this
 * viewer: players never receive hidden combatants, notes or other people's exact HP.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

/** SRD size → token footprint in squares. */
function monsterSize(size: string | undefined): number {
  const s = (size ?? '').toLowerCase();
  if (s.startsWith('large')) return 2;
  if (s.startsWith('huge')) return 3;
  if (s.startsWith('gargantuan')) return 4;
  return 1;
}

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
  rolls = [],
  onMap,
  campaignId,
  onAim,
  onPick,
}: {
  /** A combatant's name was clicked (the table reopens its turn panel when it is acting). */
  onPick?: ((combatantId: string) => void) | undefined;
  /** Aim a monster's action on the map. */
  onAim?: OnAim | undefined;
  /** For the DM's encounter difficulty. */
  campaignId?: string;
  /** DM, a scene in play: names of tokens already on it (combatants can be dragged onto the map). */
  onMap?: ReadonlySet<string> | undefined;
  combat: CombatView | null;
  command: Command;
  /** The live roll log (for each monster's latest roll). */
  rolls?: readonly RollEntry[];
  /** DM / co-DM with combat.manage. */
  canStart: boolean;
  /** Not a spectator. */
  canAct: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [addScene, setAddScene] = useState(true);

  const roll = async (expression: string, reason: string, rollMode: RollMode) => {
    setError(null);
    const r = await command('roll.request', { expression, reason, rollMode });
    if (!r.ok) setError(r.message);
    return r.ok;
  };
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
  const missingInit = combat.combatants.filter((c) => c.initiative === null).length;
  const myMissing = combat.combatants.some((c) => c.isMine && c.initiative === null);

  return (
    <section aria-labelledby="combat-heading" className="combat">
      <div className="combat-head">
        <h2 id="combat-heading" className="small">
          Round {combat.round}
        </h2>
        <p className="small combat-turn" data-testid="combat-turn">
          {active ? (
            <>
              <strong>{active.name}</strong>
              {myTurn ? ' — your turn!' : '’s turn'}
            </>
          ) : (
            <span className="muted">{manage ? 'Press Next to begin.' : 'Waiting for the DM…'}</span>
          )}
        </p>
        {manage && (
          <div className="row combat-controls">
            {manage && combat.canUndo && (
              <button
                type="button"
                title="Put back the HP from the last attack or spell"
                onClick={() => void act({ action: 'undo' })}
              >
                ↶ Undo attack
              </button>
            )}
            <button
              type="button"
              title="Undo turn (back to the previous creature)"
              aria-label="Undo turn"
              onClick={() => void act({ action: 'turn', direction: 'prev' }, combat.version)}
            >
              ◀
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void act({ action: 'turn', direction: 'next' }, combat.version)}
            >
              Next ▶
            </button>
            <button
              type="button"
              className="danger small"
              onClick={() => {
                if (window.confirm('End this combat? The tracker will be cleared.'))
                  void act({ action: 'end' });
              }}
            >
              End
            </button>
          </div>
        )}
        {manage && (
          <div className="row init-controls">
            <button
              type="button"
              className={missingInit ? 'primary' : undefined}
              onClick={() => void act({ action: 'rollInitiative', scope: 'missing' })}
              disabled={missingInit === 0}
              title="Roll d20 + initiative bonus for everyone who has none yet"
            >
              🎲 Roll initiative{missingInit ? ` (${missingInit})` : ''}
            </button>
            <select
              aria-label="Reroll initiative for"
              value=""
              onChange={(e) => {
                const scope = e.target.value;
                if (!scope) return;
                if (window.confirm('Reroll initiative? The current numbers are replaced.'))
                  void act({ action: 'rollInitiative', scope });
              }}
            >
              <option value="">Reroll…</option>
              <option value="all">Everyone</option>
              <option value="monsters">Monsters only</option>
              <option value="party">Party only</option>
            </select>
          </div>
        )}
        {!manage && myMissing && (
          <button
            type="button"
            className="primary"
            onClick={() => void act({ action: 'rollInitiative', scope: 'mine' })}
          >
            🎲 Roll my initiative
          </button>
        )}
        {!manage && myTurn && (
          <button
            type="button"
            className="primary"
            onClick={() => void act({ action: 'turn', direction: 'next' }, combat.version)}
          >
            End my turn
          </button>
        )}
      </div>
      {manage && campaignId && <EncounterDifficulty campaignId={campaignId} combat={combat} />}
      {manage && (
        <div className="balance-row small">
          <label>
            ⚖ Auto-balance{' '}
            <select
              value={combat.balance?.target ?? 'off'}
              onChange={(e) => void act({ action: 'balance', target: e.target.value })}
              title="Scale the monsters' HP to the party in this fight (SRD XP budget)"
            >
              <option value="off">Off</option>
              <option value="low">Low</option>
              <option value="moderate">Moderate</option>
              <option value="high">High</option>
            </select>
          </label>
          {combat.balance?.note && <span className="muted">{combat.balance.note}</span>}
        </div>
      )}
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
            roll={roll}
            onMap={onMap}
            onAim={onAim}
            onPick={onPick}
            lastRoll={rolls.find((x) => x.reason.startsWith(`${c.name}: `)) ?? null}
          />
        ))}
      </ol>
      {combat.log.length > 0 && (
        <details className="battle-log" open>
          <summary className="small">📜 Battle log</summary>
          <ol className="plain">
            {combat.log.map((l) => (
              <li key={l.id}>
                <span className="log-round">R{l.round}</span> {l.text}
              </li>
            ))}
          </ol>
        </details>
      )}
      {manage && (
        <details className="fold">
          <summary>+ Add to combat</summary>
          <div className="fold-body">
            <AddCombatant act={act} />
          </div>
        </details>
      )}
    </section>
  );
}

function Row({
  c,
  active,
  manage,
  canAct,
  act,
  roll,
  lastRoll,
  onMap,
  onAim,
  onPick,
}: {
  onPick?: ((combatantId: string) => void) | undefined;
  onAim?: OnAim | undefined;
  onMap?: ReadonlySet<string> | undefined;
  roll: (expression: string, reason: string, mode: RollMode) => Promise<boolean>;
  lastRoll: RollEntry | null;
  c: CombatantView;
  active: boolean;
  manage: boolean;
  canAct: boolean;
  act: (payload: unknown) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState('');
  const [dmgType, setDmgType] = useState('');
  const [hpNote, setHpNote] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const editInit = manage || (c.isMine && canAct);
  const editHp = (manage || (c.isMine && canAct)) && c.hp !== null;
  const hasControls = editInit || editHp || manage;
  const hp = (sign: 1 | -1) => {
    const raw = Math.abs(Math.trunc(Number(amount)));
    if (!raw) return;
    // Damage: apply the monster's immunity / resistance / vulnerability to that type.
    const adj = sign < 0 ? adjustDamage(raw, dmgType, monster) : { amount: raw, note: null };
    const n = adj.amount;
    const notes: string[] = [];
    if (adj.note) notes.push(`${raw} → ${n}: ${adj.note}`);
    if (sign < 0 && n > 0 && c.conditions.some((x) => x.toLowerCase() === 'concentrating')) {
      notes.push(`🧠 Concentration save: DC ${concentrationDc(n)} Constitution`);
    }
    setHpNote(notes.length ? notes.join(' · ') : null);
    if (n === 0) {
      setAmount('');
      return;
    }
    void act({ action: 'hp', combatantId: c.id, delta: sign * n }).then(
      (ok) => ok && setAmount(''),
    );
  };
  const pct = c.hp ? Math.max(0, Math.min(100, Math.round((c.hp.current / c.hp.max) * 100))) : 0;
  // DM side only: the SRD creature behind this combatant (by name), for AC and attacks.
  const monster = manage && !c.isMine ? monsterForCombatant(c.statBlock ?? c.name) : null;
  const [renaming, setRenaming] = useState<string | null>(null);
  // DM: a combatant without a token on the scene can be dragged onto the map.
  const isOnMap = !!onMap?.has(c.name);
  const placeable = manage && !!onMap && !c.isMine && !isOnMap;

  return (
    <li
      className={`combatant${active ? ' active' : ''}${c.isHidden ? ' hidden-combatant' : ''}${placeable ? ' placeable' : ''}`}
      draggable={placeable}
      onDragStart={(e) => {
        if (!placeable) return;
        e.dataTransfer.setData(
          MAP_DROP_TYPE,
          JSON.stringify({ name: c.name, hidden: !!c.isHidden, size: monsterSize(monster?.size) }),
        );
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title={placeable ? `Drag ${c.name} onto the map` : undefined}
    >
      <button
        type="button"
        className="combatant-line"
        aria-expanded={hasControls ? open : undefined}
        aria-label={`${c.name}${active ? ', acting now' : ''}`}
        disabled={!hasControls}
        onClick={() => {
          setOpen((o) => !o);
          onPick?.(c.id);
        }}
      >
        {placeable && (
          <span className="drag-grip" aria-hidden="true">
            ⠿
          </span>
        )}
        <span className="init-badge" title="Initiative">
          {c.initiative ?? '–'}
        </span>
        <span className="combatant-main">
          <span
            className="combatant-name"
            title={c.statBlock && c.statBlock !== c.name ? `${c.name} (${c.statBlock})` : c.name}
          >
            <span className="name-text">{c.name}</span>
            {c.hp && (
              <span
                className={`name-hp${c.hp.current <= 0 ? ' down' : c.hp.current <= c.hp.max / 2 ? ' low' : ''}`}
                title={`${c.hp.current} of ${c.hp.max} HP${c.hp.temp ? `, ${c.hp.temp} temporary` : ''}`}
              >
                {c.hp.current}/{c.hp.max}
                {c.hp.temp > 0 && <span className="temp-hp">+{c.hp.temp}</span>}
              </span>
            )}
          </span>
          {(c.isMine || c.isHidden || (manage && onMap && isOnMap) || c.conditions.length > 0) && (
            <span className="combatant-tags">
              {c.isMine && <span className="tag tag-accent">You</span>}
              {c.isHidden && <span className="tag">Hidden</span>}
              {manage && onMap && isOnMap && <span className="tag">On map</span>}
              {c.conditions.map((x) => {
                const info = conditionInfo(x);
                const left = c.conditionRounds[x];
                return (
                  <span
                    key={x}
                    className="cond-icon"
                    title={`${x}${left ? ` — ${left} round${left > 1 ? 's' : ''} left` : ''}${info.summary ? `: ${info.summary}` : ''}`}
                    aria-label={`${x}${left ? `, ${left} rounds left` : ''}`}
                  >
                    {info.icon}
                    {left ? <span className="cond-rounds">{left}</span> : null}
                  </span>
                );
              })}
            </span>
          )}
        </span>
        <span className="combatant-stats">
          {monster && (
            <span className="ac-shield" title={`Armor Class ${monster.ac}`}>
              {monster.ac}
            </span>
          )}
          <span className="combatant-hp small">
            {c.hp ? (
              <>
                <span className="hp-bar" aria-hidden="true">
                  <span style={{ width: `${pct}%` }} />
                </span>
              </>
            ) : c.health ? (
              <span className={`health health-${c.health}`}>{BAND_TEXT[c.health]}</span>
            ) : null}
          </span>
        </span>
      </button>
      {(active || c.economy.reactionUsed) && (
        <div className="eco-row small">
          <EconomyPips
            e={c.economy}
            compact={!active}
            onRestore={
              manage
                ? (kind) => void act({ action: 'restore', combatantId: c.id, kind })
                : undefined
            }
          />
        </div>
      )}
      {manage && c.movement && (
        <div className="ask-roll small">
          <select
            aria-label={`Ask ${c.name} for a roll`}
            value=""
            onChange={(e) => {
              if (e.target.value)
                void act({ action: 'requestRoll', combatantId: c.id, label: e.target.value });
            }}
          >
            <option value="">🎲 Ask for a roll…</option>
            {ASKABLE.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
          {c.rollRequest && <span className="muted">Waiting for: {c.rollRequest.label}</span>}
        </div>
      )}
      {c.movement && active && (
        <div className="move-meter small" aria-label="Movement this turn">
          <span title="Movement used this turn">
            🥾 {Math.max(0, c.movement.speedFt * (c.movement.dashed ? 2 : 1) - c.movement.usedFt)}{' '}
            ft left
            <span className="muted">
              {' '}
              of {c.movement.speedFt * (c.movement.dashed ? 2 : 1)}
              {c.movement.dashed ? ' (dashed)' : ''}
            </span>
          </span>
          {!c.movement.dashed && (manage || c.isMine) && (
            <button
              type="button"
              className="roll-btn hit"
              onClick={() => void act({ action: 'dash', combatantId: c.id })}
              title="Dash: double your movement this turn"
            >
              💨 Dash
            </button>
          )}
        </div>
      )}
      {manage && !c.movement && (
        <div className="rename-row small">
          {renaming === null ? (
            <button
              type="button"
              className="link-button small"
              onClick={() => setRenaming(c.name)}
              title="Give this creature a name (its stat block stays the same)"
            >
              ✎ Rename{c.statBlock && c.statBlock !== c.name ? ` (${c.statBlock})` : ''}
            </button>
          ) : (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const name = renaming.trim();
                if (name && name !== c.name) {
                  void act({ action: 'update', combatantId: c.id, name }).then(
                    (ok) => ok && setRenaming(null),
                  );
                } else setRenaming(null);
              }}
            >
              <input
                autoFocus
                value={renaming}
                maxLength={120}
                aria-label={`New name for ${c.name}`}
                onChange={(e) => setRenaming(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
              />
              <button type="submit">Save</button>
              <button type="button" className="link-button small" onClick={() => setRenaming(null)}>
                Cancel
              </button>
            </form>
          )}
        </div>
      )}
      {c.deathSaves && (
        <div className="death-saves small" aria-label="Death saving throws">
          <span title="Successes">
            ✔{' '}
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`pip ok${i < (c.deathSaves?.successes ?? 0) ? ' on' : ''}`}
              />
            ))}
          </span>
          <span title="Failures">
            ✖{' '}
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`pip bad${i < (c.deathSaves?.failures ?? 0) ? ' on' : ''}`}
              />
            ))}
          </span>
          {c.deathSaves.successes >= 3 ? (
            <>
              <strong
                className="death-stable"
                title="SRD: stays at 0 HP and regains 1 HP after 1d4 hours"
              >
                Stable (0 HP)
              </strong>
              {manage && (
                <button
                  type="button"
                  className="roll-btn heal"
                  onClick={() => void act({ action: 'revive', combatantId: c.id })}
                >
                  ⚕ Wake with 1 HP
                </button>
              )}
            </>
          ) : c.deathSaves.failures >= 3 ? (
            <strong className="death-dead">Dead</strong>
          ) : (
            (manage || c.isMine) && (
              <button
                type="button"
                className="roll-btn hit"
                onClick={() => void act({ action: 'deathSave', combatantId: c.id })}
              >
                🎲 Death save
              </button>
            )
          )}
          {c.deathSaves.lastRoll !== null && (
            <span className="muted">last roll {c.deathSaves.lastRoll}</span>
          )}
        </div>
      )}
      {manage && c.notes && (
        <div className="combatant-note">
          <DmNote>{c.notes}</DmNote>
        </div>
      )}
      {open && hasControls && (
        <div className="combatant-controls stack small">
          {editInit && (
            <label>
              Initiative{' '}
              <input
                type="number"
                aria-label={`Initiative for ${c.name}`}
                defaultValue={c.initiative ?? ''}
                key={`init-${c.initiative ?? ''}`}
                style={{ width: '4rem' }}
                onBlur={(e) => {
                  const v = e.target.value === '' ? null : Math.trunc(Number(e.target.value));
                  if (v !== c.initiative)
                    void act({ action: 'update', combatantId: c.id, initiative: v });
                }}
              />
            </label>
          )}
          {editHp && (
            <div className="row">
              <input
                type="number"
                min={1}
                aria-label={`HP amount for ${c.name}`}
                placeholder="HP"
                value={amount}
                style={{ width: '4.5rem' }}
                onChange={(e) => setAmount(e.target.value)}
              />
              {manage && monster && (
                <select
                  aria-label="Damage type"
                  value={dmgType}
                  onChange={(e) => setDmgType(e.target.value)}
                  title="Applies resistances, immunities and vulnerabilities"
                >
                  <option value="">Type…</option>
                  {DAMAGE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                      {monster.immunities.includes(t)
                        ? ' (immune)'
                        : monster.resistances.includes(t)
                          ? ' (resists)'
                          : monster.vulnerabilities.includes(t)
                            ? ' (vulnerable)'
                            : ''}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" onClick={() => hp(-1)}>
                Damage
              </button>
              <button type="button" onClick={() => hp(1)}>
                Heal
              </button>
              <button
                type="button"
                title="Set temporary HP (replaces the current temporary HP)"
                onClick={() => {
                  const n = Math.abs(Math.trunc(Number(amount)));
                  void act({ action: 'tempHp', combatantId: c.id, value: n }).then(
                    (ok) => ok && setAmount(''),
                  );
                }}
              >
                Set temp HP
              </button>
            </div>
          )}
          {hpNote && (
            <p className="hp-note small" role="status">
              {hpNote}
            </p>
          )}
          {monster && (
            <MonsterRolls
              combatantName={c.name}
              monster={monster}
              roll={roll}
              lastRoll={lastRoll}
              onAim={onAim}
              tokenId={c.tokenId}
            />
          )}
          {manage && <ConditionPicker c={c} act={act} />}
          {manage && <EditCombatant c={c} act={act} />}
        </div>
      )}
    </li>
  );
}

/**
 * DM: switch conditions on and off with one tap (SRD list + custom), and optionally give one
 * a duration in rounds — it counts down at the start of the creature's turn.
 */
/** A copy of the rounds map without one condition. */
const without = (rounds: Record<string, number>, name: string) =>
  Object.fromEntries(Object.entries(rounds).filter(([k]) => k !== name));

function ConditionPicker({
  c,
  act,
}: {
  c: CombatantView;
  act: (payload: unknown) => Promise<boolean>;
}) {
  const [custom, setCustom] = useState('');
  const has = (n: string) => c.conditions.some((x) => x.toLowerCase() === n.toLowerCase());
  const send = (conditions: string[], conditionRounds: Record<string, number>) =>
    void act({ action: 'update', combatantId: c.id, conditions, conditionRounds });
  const toggle = (n: string) => {
    if (has(n)) {
      const rest = c.conditions.filter((x) => x.toLowerCase() !== n.toLowerCase());
      send(rest, without(c.conditionRounds, n));
    } else {
      send([...c.conditions, n].slice(0, 12), c.conditionRounds);
    }
  };
  const setRounds = (n: string, v: string) => {
    const k = Math.trunc(Number(v));
    send(
      c.conditions,
      k >= 1 && k <= 100 ? { ...c.conditionRounds, [n]: k } : without(c.conditionRounds, n),
    );
  };
  const customs = c.conditions.filter(
    (x) => !CONDITIONS.some((k) => k.name.toLowerCase() === x.toLowerCase()),
  );
  return (
    <fieldset className="condition-picker">
      <legend>Conditions</legend>
      <div className="cond-grid">
        {[...CONDITIONS.map((k) => k.name), ...customs].map((n) => {
          const info = conditionInfo(n);
          const on = has(n);
          return (
            <span key={n} className={`cond-toggle${on ? ' on' : ''}`}>
              <button
                type="button"
                aria-pressed={on}
                title={info.summary || n}
                onClick={() => toggle(n)}
              >
                <span aria-hidden="true">{info.icon}</span> {n}
              </button>
              {on && (
                <input
                  type="number"
                  min={1}
                  max={100}
                  placeholder="rds"
                  title="Rounds (empty = until removed)"
                  aria-label={`Rounds of ${n}`}
                  defaultValue={c.conditionRounds[n] ?? ''}
                  key={`${n}-${c.conditionRounds[n] ?? ''}`}
                  onBlur={(e) => {
                    if (String(c.conditionRounds[n] ?? '') !== e.target.value)
                      setRounds(n, e.target.value);
                  }}
                />
              )}
            </span>
          );
        })}
      </div>
      <div className="row">
        <input
          value={custom}
          maxLength={40}
          placeholder="Other condition…"
          aria-label="Other condition"
          onChange={(e) => setCustom(e.target.value)}
        />
        <button
          type="button"
          disabled={!custom.trim() || has(custom.trim())}
          onClick={() => {
            toggle(custom.trim());
            setCustom('');
          }}
        >
          Add
        </button>
      </div>
    </fieldset>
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
  const [hpMax, setHpMax] = useState(c.hp?.max ? String(c.hp.max) : '');
  const [notes, setNotes] = useState(c.notes ?? '');
  const [hidden, setHidden] = useState(c.isHidden ?? false);
  const save = () => {
    const payload: Record<string, unknown> = {
      action: 'update',
      combatantId: c.id,
      name: name.trim() || c.name,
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

/**
 * Add someone to the fight. Typing suggests SRD creatures; picking one fills its HP and shows
 * its stats. "How many" adds numbered copies (Bandit 1, Bandit 2…).
 */
function AddCombatant({ act }: { act: (payload: unknown) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const [init, setInit] = useState('');
  const [hpMax, setHpMax] = useState('');
  const [count, setCount] = useState(1);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const monster = name.trim() ? findMonster(name) : null;

  const pick = (value: string) => {
    setName(value);
    const m = findMonster(value);
    if (m && hpMax === '') setHpMax(String(m.hp));
  };

  const add = async () => {
    const base = name.trim();
    if (!base) return;
    setBusy(true);
    const n = Math.max(1, Math.min(20, count));
    let ok = true;
    for (let i = 1; i <= n && ok; i++) {
      ok = await act({
        action: 'add',
        name: n > 1 ? `${base} ${i}` : base,
        initiative: init === '' ? null : Math.trunc(Number(init)),
        hpMax: hpMax === '' ? null : Math.max(1, Math.trunc(Number(hpMax))),
        isHidden: hidden,
      });
    }
    setBusy(false);
    if (ok) {
      setName('');
      setInit('');
      setHpMax('');
      setCount(1);
    }
  };

  return (
    <form
      className="stack small"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <div className="row">
        <input
          aria-label="Name"
          placeholder="Name or SRD monster (e.g. Goblin Warrior)"
          list="srd-monsters"
          value={name}
          maxLength={120}
          onChange={(e) => pick(e.target.value)}
        />
        <datalist id="srd-monsters">
          {MONSTERS.map((m) => (
            <option key={m.id} value={m.name} />
          ))}
        </datalist>
        <input
          aria-label="How many"
          type="number"
          min={1}
          max={20}
          value={count}
          title="How many"
          style={{ width: '3.5rem' }}
          onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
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
        <button type="submit" disabled={busy || !name.trim()}>
          {busy ? 'Adding…' : 'Add'}
        </button>
      </div>
      {monster && (
        <details>
          <summary className="small">
            SRD: <strong>{monster.name}</strong> — AC {monster.ac} · HP {monster.hp} (
            {monster.hitDice}) · CR {monster.cr}
          </summary>
          <StatBlock monster={monster} />
        </details>
      )}
    </form>
  );
}
