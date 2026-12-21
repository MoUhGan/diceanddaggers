'use client';

import { Icon } from '../../../../features/ui/icon';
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
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';
import { EncounterDifficulty } from '../../../../features/combat/encounter-difficulty';
import { MonsterRolls } from '../../../../features/combat/monster-rolls';
import { EconomyPips } from '../../../../features/combat/economy';
import { ASKABLE } from '../../../../features/combat/roll-request';
import type { OnAim } from '../../../../features/map/aim';
import { MAP_DROP_TYPE } from '../../../../features/map/map-board';
import { DmNote } from '../../../../features/story/dm-note';
import { END_ANY_TIME } from '../../../../features/combat/fate';
import { StatBlock } from '../../../../features/story/stat-block';

/**
 * Combat tracker (MVP-3). Everything shown here is already filtered by the server for this
 * viewer: players never receive hidden combatants, notes or other people's exact HP.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

/** SRD size → token footprint in squares. */
export function monsterSize(size: string | undefined): number {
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
  focus,
  addSignal,
  offFight = [],
  onHidden,
  stripShown = false,
}: {
  /** DM: a fighter was hidden or shown; its token on the map follows. */
  onHidden?: ((c: CombatantView, hidden: boolean) => Promise<void>) | undefined;
  /** DM: tokens on the map in play that are not in this fight (one click adds them). */
  offFight?: readonly OffFightToken[] | undefined;
  /** A token in the fight was clicked on the map: open its card here (`at` makes each click count). */
  focus?: { id: string; at: number } | null | undefined;
  /** Bumped to open "+ Add to combat" (e.g. the DM chose "Rescue arrives"). */
  addSignal?: number | undefined;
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
  /**
   * The turn-order strip is on screen above the map (combat clean-up E, 2026-12-16): it
   * already says who acts, so this header doesn't repeat it.
   */
  stripShown?: boolean | undefined;
}) {
  const [error, setError] = useState<string | null>(null);
  const [addScene, setAddScene] = useState(true);
  /** The creature card that is open, and the row it pops up beside. */
  const [card, setCard] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  useEffect(() => {
    if (addSignal) setShowAdd(true);
  }, [addSignal]);
  // Open the clicked token's card beside its row (after the Combat tab is shown).
  useEffect(() => {
    if (!focus) return;
    const frame = requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(
        `[data-combatant-id="${CSS.escape(focus.id)}"] .combatant-line`,
      );
      if (!row) return;
      row.scrollIntoView({ block: 'nearest' });
      if (!row.hasAttribute('disabled')) {
        setCard({ id: focus.id, anchor: row.getBoundingClientRect() });
      }
      row.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);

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
    // Hiding or showing a fighter does the same to its token on the map.
    const p = payload as { action?: string; combatantId?: string; isHidden?: unknown };
    if (r.ok && p.action === 'update' && typeof p.isHidden === 'boolean' && onHidden) {
      const c = combat?.combatants.find((x) => x.id === p.combatantId);
      if (c) await onHidden(c, p.isHidden);
    }
    return r.ok;
  };
  /** DM: show every hidden fighter (and its token) at once, e.g. when the ambush springs. */
  const revealAll = async () => {
    for (const c of combat?.combatants ?? []) {
      if (c.isHidden) await act({ action: 'update', combatantId: c.id, isHidden: false });
    }
  };
  const hiddenCount = combat?.combatants.filter((c) => c.isHidden).length ?? 0;
  const revealButton = combat?.canManage && hiddenCount > 0 && (
    <button
      type="button"
      className="reveal-all"
      data-testid="reveal-all"
      onClick={() => void revealAll()}
      title="Show every hidden creature in this fight, on the map too"
    >
      <Icon name="eye" /> Reveal hidden ({hiddenCount})
    </button>
  );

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
            className="primary"
            onClick={() => void act({ action: 'start', addSceneTokens: addScene })}
          >
            Set up a fight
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
  // The DM rolls for monsters only; players roll their own (owner request 2026-11-30).
  const missingInit = combat.combatants.filter((c) => !c.pc && c.initiative === null).length;
  const myMissing = combat.combatants.some((c) => c.isMine && c.initiative === null);
  // Setup = nobody has had a turn yet. The DM sees every combatant, so "nobody acting" is
  // exact for them; a player also sees nobody acting while a hidden monster acts, so for
  // players it is setup only while the log is still empty too.
  const setup =
    combat.activeCombatantId === null && combat.round === 1 && (manage || combat.log.length === 0);
  const cardFor = card ? (combat.combatants.find((c) => c.id === card.id) ?? null) : null;

  const list = (
    <ol className="plain combat-list" data-testid="combat-list">
      {combat.combatants.map((c) => (
        <Row
          key={c.id}
          c={c}
          active={c.id === combat.activeCombatantId}
          manage={manage}
          canAct={canAct}
          onMap={onMap}
          cardOpen={card?.id === c.id}
          onOpen={(id, anchor) => {
            // A player on their own turn: their name opens the turn panel (attacks and
            // spells), not the HP card (owner request 2026-11-30).
            if (!manage && c.isMine && c.id === combat.activeCombatantId) {
              setCard(null);
              onPick?.(id);
              return;
            }
            setCard((was) => (was?.id === id ? null : { id, anchor }));
            onPick?.(id);
          }}
        />
      ))}
    </ol>
  );
  const errorLine = error && (
    <p role="alert" className="alert">
      {error}
    </p>
  );
  const creatureCard = cardFor && card && (
    <CreatureCard
      key={cardFor.id}
      c={cardFor}
      anchor={card.anchor}
      manage={manage}
      canAct={canAct}
      act={act}
      roll={roll}
      onAim={onAim}
      lastRoll={rolls.find((x) => x.reason.startsWith(`${cardFor.name}: `)) ?? null}
      onClose={() => setCard(null)}
    />
  );
  const rollInit = manage && (
    <div className="row init-controls">
      <button
        type="button"
        className={missingInit ? 'primary' : undefined}
        onClick={() => void act({ action: 'rollInitiative', scope: 'missing' })}
        disabled={missingInit === 0}
        title="Roll d20 + initiative bonus for each monster that has none yet (players roll their own)"
      >
        <Icon name="dice" /> Roll initiative{missingInit ? ` (${missingInit})` : ''}
      </button>
      <RerollSelect act={act} />
    </div>
  );
  const houseRule = manage && (
    <label
      className="small house-rule"
      title="What happens when a character drops to 0 HP again and again"
    >
      <Icon name="skull" /> Knockdowns{' '}
      <select
        value={combat.knockdownRule ?? 'none'}
        onChange={(e) => void act({ action: 'houseRule', knockdownRule: e.target.value })}
      >
        <option value="none">Official rules (no limit)</option>
        <option value="exhaustion">House rule: +1 Exhaustion each time</option>
        <option value="rising_dc">House rule: death save DC +5 each time</option>
      </select>
    </label>
  );
  const offhandRule = manage && (
    <label
      className="small house-rule"
      title="The official rule: after attacking with a Light weapon (dagger, shortsword…), a second Light weapon may attack as a Bonus Action, every turn"
    >
      <input
        type="checkbox"
        checked={combat.offhandAttacks !== false}
        onChange={(e) => void act({ action: 'offhandRule', allowed: e.target.checked })}
      />{' '}
      <Icon name="swords" /> Allow off-hand attacks (second light weapon as a bonus action)
    </label>
  );
  const balance = manage && (
    <div className="balance-row small">
      <label>
        <Icon name="scale" /> Auto-balance{' '}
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
  );
  const myInit = !manage && myMissing && (
    <button
      type="button"
      className="primary"
      onClick={() => void act({ action: 'rollInitiative', scope: 'mine' })}
    >
      <Icon name="dice" /> Roll my initiative
    </button>
  );

  // ---- Setup: before the first turn (owner plan 2026-11-19, phase A) ----
  if (setup) {
    return (
      <section aria-labelledby="combat-heading" className="combat combat-setup">
        <div className="combat-head">
          <h2 id="combat-heading" className="small">
            {manage ? (
              <>
                <Icon name="swords" /> New fight
              </>
            ) : (
              'A fight is starting'
            )}
          </h2>
        </div>
        {!manage && (
          <p className="small muted combat-hint">
            {myMissing
              ? 'Roll your initiative. The DM starts the fight when everyone is ready.'
              : 'The DM is setting up the fight.'}
          </p>
        )}
        {rollInit}
        {myInit}
        {errorLine}
        {list}
        {revealButton}
        {manage && <JoinFromMap tokens={offFight} act={act} />}
        {manage && (
          <details className="fold combat-settings">
            <summary>
              <Icon name="settings" /> Fight settings
            </summary>
            <div className="fold-body stack">
              {campaignId && <EncounterDifficulty campaignId={campaignId} combat={combat} />}
              {balance}
              {houseRule}
              {offhandRule}
            </div>
          </details>
        )}
        {manage && (
          <details className="fold">
            <summary>+ Add by name</summary>
            <div className="fold-body">
              <AddCombatant act={act} />
            </div>
          </details>
        )}
        {manage && (
          <div className="combat-start stack">
            <button
              type="button"
              className="primary combat-start-btn"
              disabled={combat.combatants.length === 0}
              onClick={() => void act({ action: 'turn', direction: 'next' }, combat.version)}
            >
              <Icon name="swords" /> Start round 1
            </button>
            {missingInit > 0 && combat.combatants.length > 0 && (
              <span className="small muted">
                {missingInit} still without initiative: they go last until it is rolled.
              </span>
            )}
            <button
              type="button"
              className="link-button small"
              onClick={() => {
                if (window.confirm('Cancel this fight? The tracker will be cleared.'))
                  void act({ action: 'end' });
              }}
            >
              Cancel the fight
            </button>
          </div>
        )}
        {creatureCard}
      </section>
    );
  }

  // ---- Running: a short header, the list, everything else in the ⋯ menu ----
  return (
    <section aria-labelledby="combat-heading" className="combat">
      <div className="combat-head">
        <h2 id="combat-heading" className="small">
          Round {combat.round}
        </h2>
        <p className="small combat-turn" data-testid="combat-turn">
          {active && stripShown && !myTurn ? null : active ? (
            <>
              <strong>{active.name}</strong>
              {myTurn ? ' — your turn!' : '’s turn'}
            </>
          ) : (
            <span className="muted">{manage ? 'Press Next to go on.' : 'Waiting for the DM…'}</span>
          )}
        </p>
        {manage && (
          <>
            <button
              type="button"
              className="primary"
              onClick={() => void act({ action: 'turn', direction: 'next' }, combat.version)}
            >
              Next <Icon name="play" />
            </button>
            <CombatMenu>
              {combat.canUndo && (
                <button
                  type="button"
                  title="Put back the HP from the last attack or spell"
                  onClick={() => void act({ action: 'undo' })}
                >
                  <Icon name="undo" /> Undo last attack
                </button>
              )}
              <button
                type="button"
                onClick={() => void act({ action: 'turn', direction: 'prev' }, combat.version)}
              >
                <Icon name="chevron-left" /> Back one turn
              </button>
              {missingInit > 0 && (
                <button
                  type="button"
                  onClick={() => void act({ action: 'rollInitiative', scope: 'missing' })}
                >
                  <Icon name="dice" /> Roll missing initiative ({missingInit})
                </button>
              )}
              <RerollSelect act={act} />
              <button type="button" onClick={() => setShowAdd(true)}>
                + Add to combat
              </button>
              {balance}
              {houseRule}
              {offhandRule}
              {campaignId && <EncounterDifficulty campaignId={campaignId} combat={combat} />}
              <button type="button" className="danger" onClick={() => setShowEnd(true)}>
                <Icon name="flag" /> End the fight…
              </button>
            </CombatMenu>
            <button
              type="button"
              className="end-fight-btn"
              title="End the fight now: they fled, surrendered, made peace…"
              onClick={() => setShowEnd(true)}
            >
              <Icon name="flag" /> End
            </button>
          </>
        )}
        {myInit}
      </div>
      {errorLine}
      {list}
      {revealButton}
      {manage && <JoinFromMap tokens={offFight} act={act} />}
      {manage && showAdd && (
        <div className="fold">
          <div className="row">
            <strong className="small">+ Add to combat</strong>
            <button type="button" className="link-button small" onClick={() => setShowAdd(false)}>
              Close
            </button>
          </div>
          <div className="fold-body">
            <AddCombatant act={act} />
          </div>
        </div>
      )}
      {creatureCard}
      {showEnd && (
        <div className="notice-backdrop fate-light" onClick={() => setShowEnd(false)}>
          <div
            className="fight-decide"
            role="dialog"
            aria-modal="true"
            aria-label="End the fight"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>
              <Icon name="flag" /> End the fight
            </h2>
            <p className="small muted">
              How does it end? Everyone sees the ending until you close it.
            </p>
            <div className="fight-choices">
              {END_ANY_TIME.map(([choice, icon, label, detail]) => (
                <button
                  key={choice}
                  type="button"
                  className="fight-choice"
                  onClick={() => {
                    setShowEnd(false);
                    void act({ action: 'outcome', choice });
                  }}
                >
                  <span className="chip-icon" aria-hidden="true">
                    <Icon name={icon} />
                  </span>
                  <span className="chip-text">
                    <strong>{label}</strong>
                    <small>{detail}</small>
                  </span>
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: '0.7rem' }}>
              <button type="button" onClick={() => setShowEnd(false)}>
                Keep fighting
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function RerollSelect({ act }: { act: (payload: unknown) => Promise<boolean> }) {
  return (
    <select
      aria-label="Reroll initiative for"
      value=""
      onChange={(e) => {
        const scope = e.target.value;
        if (!scope) return;
        if (window.confirm("Reroll the monsters' initiative? Their current numbers are replaced."))
          void act({ action: 'rollInitiative', scope });
      }}
    >
      <option value="">
        <Icon name="dice" /> Reroll initiative…
      </option>
      <option value="monsters">All monsters</option>
    </select>
  );
}

/** The DM's ⋯ menu: everything that is not "next turn" while a fight runs. */
function CombatMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      const d = ref.current;
      if (d?.open && !d.contains(e.target as Node)) d.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current) ref.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  return (
    <details className="combat-menu" ref={ref}>
      <summary aria-label="More combat controls" title="More combat controls">
        <Icon name="more" />
      </summary>
      <div
        className="combat-menu-body stack small"
        onClick={(e) => {
          // A plain button press closes the menu; selects and inputs keep it open.
          if ((e.target as Element).closest('button') && ref.current) ref.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

/** One line per creature (phase B): initiative, name, HP, conditions; tools are in its card. */
function Row({
  c,
  active,
  manage,
  canAct,
  onMap,
  cardOpen,
  onOpen,
}: {
  onMap?: ReadonlySet<string> | undefined;
  c: CombatantView;
  active: boolean;
  manage: boolean;
  canAct: boolean;
  cardOpen: boolean;
  onOpen: (id: string, anchor: DOMRect) => void;
}) {
  const hasControls = manage || (c.isMine && canAct);
  // DM side only: the SRD creature behind this combatant (by name), for AC and size.
  const monster = manage && !c.isMine ? monsterForCombatant(c.statBlock ?? c.name) : null;
  // DM: a combatant without a token on the scene can be dragged onto the map.
  const isOnMap = !!onMap?.has(c.name);
  const placeable = manage && !!onMap && !c.isMine && !isOnMap;

  return (
    <li
      data-combatant-id={c.id}
      className={`combatant${active ? ' active' : ''}${c.isHidden ? ' hidden-combatant' : ''}${placeable ? ' placeable' : ''}${cardOpen ? ' card-open' : ''}`}
      draggable={placeable}
      onDragStart={(e) => {
        if (!placeable) return;
        e.dataTransfer.setData(
          MAP_DROP_TYPE,
          JSON.stringify({
            name: c.name,
            hidden: !!c.isHidden,
            size: monsterSize(monster?.size),
            combatantId: c.id,
          }),
        );
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title={placeable ? `Drag ${c.name} onto the map` : undefined}
    >
      <button
        type="button"
        className="combatant-line"
        aria-haspopup={hasControls ? 'dialog' : undefined}
        aria-expanded={hasControls ? cardOpen : undefined}
        aria-label={`${c.name}${active ? ', acting now' : ''}`}
        disabled={!hasControls}
        onClick={(e) => onOpen(c.id, e.currentTarget.getBoundingClientRect())}
      >
        {placeable && (
          <span className="drag-grip" aria-hidden="true">
            <Icon name="grip" />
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
          {(c.isMine ||
            c.isHidden ||
            (manage && onMap && isOnMap) ||
            c.rollRequest ||
            c.economy.reactionUsed ||
            c.deathSaves ||
            c.conditions.length > 0) && (
            <span className="combatant-tags">
              {c.isMine && <span className="tag tag-accent">You</span>}
              {c.isHidden && <span className="tag">Hidden</span>}
              {manage && onMap && isOnMap && <span className="tag">On map</span>}
              {c.rollRequest && (
                <span className="tag" title={`Waiting for: ${c.rollRequest.label}`}>
                  <Icon name="dice" /> {c.rollRequest.label}
                </span>
              )}
              {c.deathSaves && <DeathTag d={c.deathSaves} />}
              {c.economy.reactionUsed && (
                <span className="tag" title="Reaction used this round">
                  <Icon name="reaction" /> used
                </span>
              )}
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
                    <Icon name={info.icon} />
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
            {c.hp ? null : c.health ? (
              <span className={`health health-${c.health}`}>{BAND_TEXT[c.health]}</span>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  );
}

/** DM: bring a dead character back (SRD: Revivify, Raise Dead … or the story). */
function ReviveDead({ c, act }: { c: CombatantView; act: (payload: unknown) => Promise<boolean> }) {
  const [how, setHow] = useState('Revivify');
  return (
    <div className="revive-box stack">
      <strong>
        <Icon name="skull" /> {c.name} has died.
      </strong>
      <span className="muted">
        Only magic or the story brings them back. Revivify works within 1 minute (300 gp diamond);
        Raise Dead within 10 days.
      </span>
      <div className="row">
        <select
          value={how}
          onChange={(e) => setHow(e.target.value)}
          aria-label="How they come back"
        >
          <option>Revivify</option>
          <option>Raise Dead</option>
          <option>Reincarnate</option>
          <option>Resurrection</option>
          <option>True Resurrection</option>
          <option>Divine intervention</option>
          <option>A deal with a dark power</option>
          <option>The story</option>
        </select>
        <button
          type="button"
          className="roll-btn heal"
          onClick={() => void act({ action: 'revive', combatantId: c.id, how })}
        >
          <Icon name="sparkles" /> Revive with 1 HP
        </button>
      </div>
    </div>
  );
}

/** Death saves as one small tag: ✔ successes ✖ failures, or Stable / Dead. */
function DeathTag({ d }: { d: NonNullable<CombatantView['deathSaves']> }) {
  if (d.failures >= 3) return <span className="tag death-dead">Dead</span>;
  if (d.successes >= 3)
    return (
      <span className="tag death-stable" title="Stays at 0 HP and regains 1 HP after 1d4 hours">
        Stable
      </span>
    );
  return (
    <span
      className="tag death-tag"
      title={`Dying: ${d.successes} successes, ${d.failures} failures${d.lastRoll !== null ? ` (last roll ${d.lastRoll})` : ''}`}
    >
      <Icon name="skull" /> <Icon name="check" />
      {d.successes} <Icon name="x" />
      {d.failures}
      {d.dc && d.dc !== 10 ? ` · DC ${d.dc}` : ''}
    </span>
  );
}

const CARD_W = 340;
const CARD_GAP = 8;

/**
 * A creature's card (owner decision 2026-11-19: it pops up NEXT TO the list, so the list
 * never jumps). DM: HP, initiative, a roll request, monster rolls, conditions, edit.
 * A player on their own line: HP and initiative only. Closes with ✕, Escape or a click
 * outside. The server still checks every change.
 */
function CreatureCard({
  c,
  anchor,
  manage,
  canAct,
  act,
  roll,
  onAim,
  lastRoll,
  onClose,
}: {
  c: CombatantView;
  anchor: DOMRect;
  manage: boolean;
  canAct: boolean;
  act: (payload: unknown) => Promise<boolean>;
  roll: (expression: string, reason: string, mode: RollMode) => Promise<boolean>;
  onAim?: OnAim | undefined;
  lastRoll: RollEntry | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>(() => place(anchor, 0));
  const [amount, setAmount] = useState('');
  const [dmgType, setDmgType] = useState('');
  const [hpNote, setHpNote] = useState<string | null>(null);
  const editInit = manage || (c.isMine && canAct);
  const editHp = (manage || (c.isMine && canAct)) && c.hp !== null;
  const monster = manage && !c.isMine ? monsterForCombatant(c.statBlock ?? c.name) : null;

  // Keep the whole card on screen once its real height is known.
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0;
    setPos(place(anchor, h));
  }, [anchor]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Element;
      if (ref.current?.contains(t)) return;
      if (t.closest?.('.combatant-line')) return; // its own row toggles it
      onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [onClose]);

  const hp = (sign: 1 | -1) => {
    const raw = Math.abs(Math.trunc(Number(amount)));
    if (!raw) return;
    // Damage: apply the monster's immunity / resistance / vulnerability to that type.
    const adj = sign < 0 ? adjustDamage(raw, dmgType, monster) : { amount: raw, note: null };
    const n = adj.amount;
    const notes: string[] = [];
    if (adj.note) notes.push(`${raw} → ${n}: ${adj.note}`);
    if (sign < 0 && n > 0 && c.conditions.some((x) => x.toLowerCase() === 'concentrating')) {
      notes.push(`Concentration save: DC ${concentrationDc(n)} Constitution`);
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

  return (
    <div
      ref={ref}
      className="creature-card"
      role="dialog"
      aria-label={`${c.name}: tools`}
      style={{ left: pos.left, top: pos.top, width: CARD_W }}
    >
      <div className="creature-card-head">
        <strong>{c.name}</strong>
        {c.statBlock && c.statBlock !== c.name && (
          <span className="muted small">({c.statBlock})</span>
        )}
        {c.hp && (
          <span className="small">
            HP {c.hp.current}/{c.hp.max}
            {c.hp.temp > 0 ? ` +${c.hp.temp}` : ''}
          </span>
        )}
        {monster && <span className="small">AC {monster.ac}</span>}
        <button type="button" className="creature-card-x" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="creature-card-body stack small">
        {manage && c.notes && (
          <div className="combatant-note">
            <DmNote>{c.notes}</DmNote>
          </div>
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
              onKeyDown={(e) => e.key === 'Enter' && hp(-1)}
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
              Temp HP
            </button>
          </div>
        )}
        {hpNote && (
          <p className="hp-note small" role="status">
            {hpNote}
          </p>
        )}
        {manage && c.deathSaves && c.deathSaves.failures >= 3 && <ReviveDead c={c} act={act} />}
        {manage && c.deathSaves && c.deathSaves.failures < 3 && (
          <div className="row">
            <DeathTag d={c.deathSaves} />
            {c.deathSaves.successes >= 3 ? (
              <button
                type="button"
                className="roll-btn heal"
                onClick={() => void act({ action: 'revive', combatantId: c.id })}
              >
                <Icon name="heal" /> Wake with 1 HP
              </button>
            ) : (
              <button
                type="button"
                className="roll-btn hit"
                title="Roll a death save for them now"
                onClick={() => void act({ action: 'deathSave', combatantId: c.id })}
              >
                <Icon name="dice" /> Death save
              </button>
            )}
          </div>
        )}
        {manage && (c.economy.actionUsed || c.economy.bonusUsed || c.economy.reactionUsed) && (
          <div className="row">
            <span className="muted">Give back:</span>
            <EconomyPips
              e={c.economy}
              compact
              onRestore={(kind) => void act({ action: 'restore', combatantId: c.id, kind })}
            />
          </div>
        )}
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
        {manage && c.movement && (
          <div className="ask-roll">
            <select
              aria-label={`Ask ${c.name} for a roll`}
              value=""
              onChange={(e) => {
                if (e.target.value)
                  void act({ action: 'requestRoll', combatantId: c.id, label: e.target.value });
              }}
            >
              <option value="">
                <Icon name="dice" /> Ask for a roll…
              </option>
              {ASKABLE.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
            {c.rollRequest && <span className="muted"> Waiting for: {c.rollRequest.label}</span>}
          </div>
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
        {manage && (
          <details className="fold">
            <summary>Conditions{c.conditions.length ? ` (${c.conditions.length})` : ''}</summary>
            <ConditionPicker c={c} act={act} />
          </details>
        )}
        {manage && (
          <details className="fold">
            <summary>Edit: name, max HP, notes, hidden</summary>
            <EditCombatant c={c} act={act} />
          </details>
        )}
      </div>
    </div>
  );
}

/** Card position: left of the row it belongs to, or over the row when there is no room. */
function place(anchor: DOMRect, height: number): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = anchor.left - CARD_W - CARD_GAP;
  if (left < CARD_GAP) left = Math.min(anchor.left, vw - CARD_W - CARD_GAP);
  const top = Math.max(CARD_GAP, Math.min(anchor.top, vh - height - CARD_GAP));
  return { left: Math.max(CARD_GAP, left), top };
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
                <span aria-hidden="true">
                  <Icon name={info.icon} />
                </span>{' '}
                {n}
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

export type OffFightToken = {
  id: string;
  label: string;
  /** A player character's token (it joins as that character). */
  isCharacter: boolean;
  /** Players cannot see it: it joins hidden. */
  hidden: boolean;
};

/**
 * DM: who is on the map but not in the fight (owner report 2026-11-28: a player's token was on
 * the map and there was no way to add them). One click adds them linked to their token: a
 * character as itself, a creature with its stat block and HP.
 */
function JoinFromMap({
  tokens,
  act,
}: {
  tokens: readonly OffFightToken[];
  act: (payload: unknown) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  if (tokens.length === 0) return null;
  const join = async (t: OffFightToken) => {
    setBusy(t.id);
    await act({
      action: 'add',
      name: t.label || 'Token',
      tokenId: t.id,
      initiative: null,
      hpMax: t.isCharacter ? null : (findMonster(t.label)?.hp ?? null),
      isHidden: t.hidden,
    });
    setBusy(null);
  };
  return (
    <div className="join-from-map small" data-testid="join-from-map">
      <span className="muted">On the map, not in the fight:</span>
      {tokens.map((t) => (
        <button
          key={t.id}
          type="button"
          className="chip-button"
          disabled={busy !== null}
          onClick={() => void join(t)}
          title={`Add ${t.label || 'this token'} to the fight`}
        >
          {busy === t.id ? '…' : <Icon name="plus" />} {t.isCharacter ? <Icon name="user" /> : ''}
          {t.label || 'Unnamed token'}
          {t.hidden ? ' (hidden)' : ''}
        </button>
      ))}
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
