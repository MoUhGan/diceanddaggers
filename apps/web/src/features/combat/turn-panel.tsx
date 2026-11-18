'use client';

import {
  checkBuild,
  deriveSheet,
  monsterActions,
  monsterActionTargeting,
  spellEffect,
  spellTargeting,
  weaponTargeting,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
  type MonsterDef,
  type SpellDef,
  type Targeting,
} from '@vtt/game-engine';
import { CharacterListResponse, type CharacterSheet, type RollEntry } from '@vtt/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { CharacterHover, HoverCard } from '../characters/character-card';
import { canUse, EconomyPips, type Economy, type EconomyKind } from './economy';
import { MonsterCard } from './monster-card';

/**
 * The turn panel (owner decision 2026-11-18, combat Phase C): one bar under the map for
 * whoever's turn it is. Pick what to do first (an attack, a spell, a monster action, Dodge,
 * Disengage, Help, Dash); then click a target on the map (valid ones light up) or place an
 * area. The server resolves it (Phase B). Everyone else sees whose turn it is.
 */

export type MenuActor =
  | { kind: 'pc'; name: string; actorId: string | null }
  | { kind: 'monster'; name: string; monster: MonsterDef; tokenId: string | null };
export type MenuUse =
  | { kind: 'weapon'; name: string }
  | { kind: 'spell'; id: string }
  | { kind: 'monster'; name: string };
export type Edge = 'normal' | 'adv' | 'dis';
export type Cover = 'none' | 'half' | 'three-quarters';
/** An action picked in the panel, waiting for its target. */
export type Choice = {
  use: MenuUse;
  label: string;
  targeting: Targeting;
  edge: Edge;
  secret: boolean;
  /** The target's cover (SRD): +2 / +5 to AC and Dexterity saves. */
  cover: Cover;
  /** Healing: aim at allies. */
  heal: boolean;
};

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const PANEL_POS = 'vtt.turnPanelPos';

function spellCost(s: SpellDef): EconomyKind {
  if (/^bonus action/i.test(s.castingTime)) return 'bonus';
  if (/^reaction/i.test(s.castingTime)) return 'reaction';
  return 'action';
}
function monsterCost(section: string, isAttack: boolean): EconomyKind | null {
  if (section === 'bonus') return 'bonus';
  if (section === 'reaction') return 'reaction';
  if (section === 'legendary') return null;
  return isAttack ? 'attack' : 'action';
}

export function useMyCharacter(campaignId: string, refreshKey: unknown, enabled: boolean) {
  const [sheet, setSheet] = useState<CharacterSheet | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/actors?kind=pc`)
      .then(({ json }) => {
        if (!live) return;
        const mine = CharacterListResponse.parse(json)
          .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
          .filter((s) => s.isSelected && s.status !== 'retired');
        setSheet(mine[0] ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [campaignId, refreshKey, enabled]);
  const d: DerivedSheet | null = useMemo(() => {
    const b = sheet?.build as CharacterBuild | null | undefined;
    if (!b) return null;
    try {
      const problems = checkBuild(b).filter(
        (p) => !['cantrips', 'spells', 'spellbook', 'magicInitiate'].includes(p.field),
      );
      return problems.length ? null : deriveSheet(b, (sheet?.levels ?? []) as LevelEntry[]);
    } catch {
      return null;
    }
  }, [sheet]);
  return { sheet, d, setSheet };
}

type Chip = {
  key: string;
  icon: string;
  name: string;
  detail: string;
  cost: EconomyKind | null;
  choice: Omit<Choice, 'edge' | 'secret' | 'cover'>;
  disabledWhy?: string | undefined;
};

export function TurnPanel({
  campaignId,
  refreshKey,
  actor,
  economy,
  rolls,
  choosing,
  movementLeftFt,
  onChoose,
  onStandard,
  onDash,
  onEndTurn,
  onUndo,
  onRestore,
  hp,
  deathSaves,
  onDeathSave,
  onClose,
}: {
  /** Close the panel (clicking the creature's name in the turn order brings it back). */
  onClose?: (() => void) | undefined;
  /** Its HP (numbers for its owner and the DM). */
  hp: { current: number; max: number; temp: number } | null;
  /** At 0 HP: its death saves, and the button to roll one. */
  deathSaves: { successes: number; failures: number } | null;
  onDeathSave?: (() => void) | undefined;
  campaignId: string;
  refreshKey: unknown;
  actor: MenuActor;
  economy: Economy;
  rolls: readonly RollEntry[];
  /** The action waiting for a target, if any. */
  choosing: Choice | null;
  movementLeftFt: number | null;
  onChoose: (c: Choice | null) => void;
  onStandard: (kind: 'dodge' | 'disengage' | 'help') => void;
  onDash?: (() => void) | undefined;
  onEndTurn: () => void;
  onUndo?: (() => void) | undefined;
  onRestore?: ((kind: 'action' | 'bonus' | 'reaction') => void) | undefined;
}) {
  const { sheet, d } = useMyCharacter(campaignId, refreshKey, actor.kind === 'pc');
  const [edge, setEdge] = useState<Edge>('normal');
  const [secret, setSecret] = useState(false);
  const [cover, setCover] = useState<Cover>('none');
  const [tab, setTab] = useState<'attacks' | 'spells' | 'actions'>('attacks');
  // Where the panel sits (owner feedback 2026-11-18: it must not cover the table). Docked
  // bottom-right by default; dragged anywhere by its handle; remembered in this browser.
  const [pos, setPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const raw = localStorage.getItem(PANEL_POS);
      const p = raw ? (JSON.parse(raw) as { x: number; y: number }) : null;
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
    } catch {
      return null;
    }
  });
  const [collapsed, setCollapsed] = useState(false);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const clamp = (x: number, y: number) => {
    const w = panelRef.current?.offsetWidth ?? 320;
    const h = panelRef.current?.offsetHeight ?? 120;
    return {
      x: Math.max(4, Math.min(window.innerWidth - w - 4, x)),
      y: Math.max(4, Math.min(window.innerHeight - h - 4, y)),
    };
  };
  const startDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const box = panelRef.current?.getBoundingClientRect();
    if (!box) return;
    drag.current = { dx: e.clientX - box.left, dy: e.clientY - box.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    setPos(clamp(e.clientX - drag.current.dx, e.clientY - drag.current.dy));
  };
  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    setPos((p) => {
      try {
        if (p) localStorage.setItem(PANEL_POS, JSON.stringify(p));
      } catch {
        // private mode: it just is not remembered
      }
      return p;
    });
  };
  const dock = () => {
    setPos(null);
    try {
      localStorage.removeItem(PANEL_POS);
    } catch {
      // nothing remembered
    }
  };

  const chips: Record<'attacks' | 'spells', Chip[]> = { attacks: [], spells: [] };
  if (actor.kind === 'pc' && d) {
    for (const a of d.attacks) {
      chips.attacks.push({
        key: `w:${a.name}`,
        icon: '⚔',
        name: a.name,
        detail: `${signed(a.bonus)} · ${a.damage}`,
        cost: 'attack',
        choice: {
          use: { kind: 'weapon', name: a.name },
          label: a.name,
          targeting: weaponTargeting(a.name) ?? { rangeFt: 5 },
          heal: false,
        },
      });
    }
    for (const s of [...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum]) {
      const fx = spellEffect(s, d.level);
      const left =
        s.level > 0
          ? (d.spellcasting?.slotsByLevel[s.level - 1] ?? 0) -
            (sheet?.resources.slotsUsed[s.level - 1] ?? 0)
          : null;
      chips.spells.push({
        key: `s:${s.id}`,
        icon: fx.heal ? '✚' : '✦',
        name: s.name,
        detail: `${s.level === 0 ? 'cantrip' : `L${s.level} · ${left ?? 0} left`}${fx.damage ? ` · ${fx.damage.dice} ${fx.damage.type}` : fx.heal ? ` · heals ${fx.heal.dice}` : ''}`,
        cost: spellCost(s),
        choice: {
          use: { kind: 'spell', id: s.id },
          label: s.name,
          targeting: spellTargeting(s),
          heal: !!fx.heal,
        },
        disabledWhy: left !== null && left <= 0 ? 'No slots of this level left' : undefined,
      });
    }
  }
  if (actor.kind === 'monster') {
    for (const a of monsterActions(actor.monster).filter(
      (x) => x.toHit !== null || x.damage.length > 0 || x.save,
    )) {
      chips.attacks.push({
        key: `m:${a.name}`,
        icon: a.toHit !== null ? '⚔' : '✦',
        name: a.name,
        detail:
          (a.toHit !== null
            ? `${signed(a.toHit)}`
            : a.save
              ? `DC ${a.save.dc} ${a.save.ability}`
              : '') +
          (a.damage.length ? ` · ${a.damage.map((x) => `${x.dice} ${x.type}`).join(' + ')}` : '') +
          (a.section !== 'action' ? ` · ${a.section}` : ''),
        cost: monsterCost(a.section, a.toHit !== null),
        choice: {
          use: { kind: 'monster', name: a.name },
          label: `${actor.name}: ${a.name}`,
          targeting: monsterActionTargeting(a.text) ?? { rangeFt: 5 },
          heal: false,
        },
      });
    }
  }
  const tabs = (['attacks', 'spells', 'actions'] as const).filter(
    (t) => t === 'actions' || chips[t].length > 0,
  );
  const shown = tabs.includes(tab) ? tab : (tabs[0] ?? 'actions');

  // The last few results of this turn's actions.
  const recent = rolls.filter((r) => r.reason.includes(actor.name)).slice(0, 3);

  return (
    <div
      ref={panelRef}
      className={`turn-panel${collapsed ? ' collapsed' : ''}`}
      role="region"
      aria-label={`${actor.name}'s turn`}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}
    >
      <div className="turn-panel-top">
        <button
          type="button"
          className="panel-grip"
          title="Drag to move (double-click to dock bottom-right)"
          aria-label="Move the turn panel"
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={dock}
        >
          ⠿
        </button>
        {actor.kind === 'pc' && sheet ? (
          <CharacterHover
            campaignId={campaignId}
            c={{
              name: sheet.name,
              playedBy: sheet.ownerDisplayName,
              classLabel: sheet.classLabel,
              portraitAssetId: sheet.portraitAssetId,
              healthBand:
                sheet.hpCurrent <= 0
                  ? 'down'
                  : sheet.hpCurrent < sheet.hpMax / 2
                    ? 'wounded'
                    : 'healthy',
              stats: {
                level: sheet.level,
                speciesLabel: sheet.speciesLabel,
                armorClass: sheet.armorClass,
                speed: sheet.speed,
                abilityScores: sheet.abilityScores,
                build: sheet.build,
                levels: sheet.levels,
              },
            }}
          >
            <strong className="turn-panel-name">{actor.name}</strong>
          </CharacterHover>
        ) : actor.kind === 'monster' ? (
          <HoverCard
            label={`${actor.name}: stat block`}
            width={340}
            card={<MonsterCard m={actor.monster} name={actor.name} hp={hp} />}
          >
            <strong className="turn-panel-name">{actor.name}</strong>
          </HoverCard>
        ) : (
          <strong className="turn-panel-name">{actor.name}</strong>
        )}
        {hp && (
          <span
            className={`panel-hp${hp.current <= 0 ? ' down' : hp.current <= hp.max / 2 ? ' low' : ''}`}
            title={`${hp.current} of ${hp.max} HP${hp.temp ? `, ${hp.temp} temporary` : ''}`}
          >
            ❤ {hp.current}/{hp.max}
            {hp.temp > 0 && <span className="temp-hp">+{hp.temp}</span>}
            <span className="panel-hp-bar" aria-hidden="true">
              <span
                style={{
                  width: `${Math.max(0, Math.min(100, (hp.current / Math.max(1, hp.max)) * 100))}%`,
                }}
              />
            </span>
          </span>
        )}
        <button
          type="button"
          className="panel-collapse"
          aria-label={collapsed ? 'Show the turn panel' : 'Shrink the turn panel'}
          title={collapsed ? 'Show' : 'Shrink'}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? '▴' : '▾'}
        </button>
        <EconomyPips e={economy} onRestore={onRestore} />
        {movementLeftFt !== null && <span className="small muted">🥾 {movementLeftFt} ft</span>}
        <span className="seg" role="radiogroup" aria-label="Roll with">
          {(['normal', 'adv', 'dis'] as const).map((e) => (
            <button
              key={e}
              type="button"
              role="radio"
              aria-checked={edge === e}
              className={edge === e ? 'on' : ''}
              onClick={() => setEdge(e)}
            >
              {e === 'normal' ? 'Normal' : e === 'adv' ? 'Adv' : 'Dis'}
            </button>
          ))}
        </span>
        <select
          className="cover-pick"
          value={cover}
          aria-label="Target's cover"
          title="The target's cover: +2 / +5 to its AC and Dexterity saves"
          onChange={(e) => setCover(e.target.value as Cover)}
        >
          <option value="none">No cover</option>
          <option value="half">½ cover +2</option>
          <option value="three-quarters">¾ cover +5</option>
        </select>
        {actor.kind === 'monster' && (
          <label className={`crit-toggle${secret ? ' on' : ''}`} title="Only the DM sees the rolls">
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />{' '}
            Secret
          </label>
        )}
        <span className="turn-panel-end">
          {onClose && (
            <button
              type="button"
              className="panel-close"
              aria-label="Close the turn panel"
              title="Close (click the name in the turn order to bring it back)"
              onClick={onClose}
            >
              ✕
            </button>
          )}
          {onUndo && (
            <button type="button" onClick={onUndo} title="Put back the HP from the last action">
              ↶ Undo
            </button>
          )}
          <button type="button" className="tray-roll" onClick={onEndTurn}>
            ⏭ End turn
          </button>
        </span>
      </div>

      {!collapsed && deathSaves && deathSaves.successes < 3 && deathSaves.failures < 3 ? (
        <div className="panel-dying" role="status">
          <span>
            <strong>{actor.name} is dying.</strong> Roll a death saving throw: 10+ succeeds, a 20
            brings you back with 1 HP, a 1 counts as two failures.
          </span>
          <span className="panel-dying-pips">
            ✔{' '}
            {[0, 1, 2].map((i) => (
              <span key={`s${i}`} className={`pip ok${i < deathSaves.successes ? ' on' : ''}`} />
            ))}{' '}
            ✖{' '}
            {[0, 1, 2].map((i) => (
              <span key={`f${i}`} className={`pip bad${i < deathSaves.failures ? ' on' : ''}`} />
            ))}
          </span>
          {onDeathSave && (
            <button type="button" className="tray-roll" onClick={onDeathSave}>
              🎲 Roll death save
            </button>
          )}
        </div>
      ) : collapsed ? null : choosing ? (
        <div className="turn-panel-choosing" role="status">
          🎯 <strong>{choosing.label}</strong>:{' '}
          {choosing.targeting.area
            ? `place the ${choosing.targeting.area.feet}-ft ${choosing.targeting.area.shape} and click`
            : choosing.heal
              ? 'click who to heal'
              : 'click a target (lit up in range)'}
          <button type="button" className="link-button small" onClick={() => onChoose(null)}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          <div className="turn-panel-tabs" role="tablist" aria-label="What to do">
            {tabs.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={shown === t}
                className={shown === t ? 'on' : ''}
                onClick={() => setTab(t)}
              >
                {t === 'attacks' ? 'Attacks' : t === 'spells' ? 'Spells' : 'Actions'}
              </button>
            ))}
          </div>
          <div className="turn-panel-chips">
            {shown !== 'actions' &&
              chips[shown].map((c) => {
                const blocked =
                  c.disabledWhy ??
                  (c.cost && !canUse(economy, c.cost)
                    ? `${c.cost === 'attack' ? 'No attacks' : `No ${c.cost}`} left this turn`
                    : undefined);
                return (
                  <button
                    key={c.key}
                    type="button"
                    className="action-chip"
                    disabled={!!blocked}
                    title={blocked ?? `${c.name}: choose, then click a target`}
                    onClick={() => onChoose({ ...c.choice, edge, secret, cover })}
                  >
                    <span className="chip-icon" aria-hidden="true">
                      {c.icon}
                    </span>
                    <span className="chip-text">
                      <strong>{c.name}</strong>
                      <small>{c.detail}</small>
                    </span>
                  </button>
                );
              })}
            {shown === 'actions' && (
              <>
                {onDash && (
                  <button
                    type="button"
                    className="action-chip"
                    onClick={onDash}
                    disabled={!canUse(economy, 'action')}
                  >
                    <span className="chip-icon">💨</span>
                    <span className="chip-text">
                      <strong>Dash</strong>
                      <small>double your movement</small>
                    </span>
                  </button>
                )}
                {(
                  [
                    ['dodge', '🛡', 'Dodge', 'attacks on you have disadvantage'],
                    ['disengage', '🏃', 'Disengage', 'no opportunity attacks'],
                    ['help', '🤝', 'Help', 'give an ally advantage'],
                  ] as const
                ).map(([k, icon, name, detail]) => (
                  <button
                    key={k}
                    type="button"
                    className="action-chip"
                    disabled={!canUse(economy, 'action')}
                    onClick={() => onStandard(k)}
                  >
                    <span className="chip-icon">{icon}</span>
                    <span className="chip-text">
                      <strong>{name}</strong>
                      <small>{detail}</small>
                    </span>
                  </button>
                ))}
              </>
            )}
            {actor.kind === 'pc' && !d && (
              <p className="muted small">
                {sheet === null
                  ? 'Loading your character…'
                  : 'Build this character in the builder for one-click attacks.'}
              </p>
            )}
          </div>
        </>
      )}
      {!collapsed && recent.length > 0 && (
        <ul className="turn-panel-results" aria-label="Latest results">
          {recent.map((r) => (
            <li key={r.id}>
              <span>{r.reason}</span> <strong>{r.total}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
