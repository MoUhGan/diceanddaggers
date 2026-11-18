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
import { useEffect, useMemo, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import type { OnAim } from '../map/aim';
import { canUse, EconomyPips, type Economy, type EconomyKind } from './economy';

/**
 * The turn action menu (owner request 2026-11-18; one-click since Phase B): on your turn,
 * pick a target on the map and choose what to do. The server resolves it in one go: it
 * spends the action (and spell slot), rolls against the target's AC or saving throw, rolls
 * damage or healing and changes HP. The menu shows what happened.
 */

export type MenuActor =
  | { kind: 'pc'; name: string; actorId: string | null }
  | { kind: 'monster'; name: string; monster: MonsterDef; tokenId: string | null };
export type MenuTarget = {
  combatantId: string | null;
  name: string;
  ac: number | null;
  distanceFt: number | null;
};
export type MenuUse =
  | { kind: 'weapon'; name: string }
  | { kind: 'spell'; id: string }
  | { kind: 'monster'; name: string };
export type Edge = 'normal' | 'adv' | 'dis';

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/** What casting this spell costs (its casting time). */
function spellCost(s: SpellDef): EconomyKind {
  if (/^bonus action/i.test(s.castingTime)) return 'bonus';
  if (/^reaction/i.test(s.castingTime)) return 'reaction';
  return 'action';
}
/** A monster action's cost by its stat-block section (legendary actions are their own budget). */
function monsterCost(section: string, isAttack: boolean): EconomyKind | null {
  if (section === 'bonus') return 'bonus';
  if (section === 'reaction') return 'reaction';
  if (section === 'legendary') return null;
  return isAttack ? 'attack' : 'action';
}

/** "in range" / "long range" / "out of range" for this action at this distance. */
function rangeNote(t: Targeting | null, dist: number | null): { text: string; ok: boolean } | null {
  if (!t || dist === null || t.rangeFt === null) return null;
  if (t.rangeFt === 0) return { text: 'self', ok: true };
  if (dist <= t.rangeFt || (t.reachFt !== undefined && dist <= t.reachFt))
    return { text: 'in range', ok: true };
  if (t.longFt && dist <= t.longFt) return { text: 'long range: disadvantage', ok: true };
  return { text: `out of range (${t.rangeFt} ft)`, ok: false };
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

export function ActionMenu({
  campaignId,
  refreshKey,
  actor,
  target,
  rolls,
  economy,
  resolve,
  onAim,
  onDash,
  onEndTurn,
  onUndo,
  onRestore,
  onClose,
}: {
  campaignId: string;
  refreshKey: unknown;
  actor: MenuActor;
  target: MenuTarget;
  rolls: readonly RollEntry[];
  economy: Economy;
  /** Ask the server to resolve it; resolves to an error message or null. */
  resolve: (use: MenuUse, edge: Edge, secret: boolean) => Promise<string | null>;
  onAim?: OnAim | undefined;
  onDash?: (() => void) | undefined;
  onEndTurn?: (() => void) | undefined;
  /** DM: undo the last resolved action's HP changes. */
  onUndo?: (() => void) | undefined;
  onRestore?: ((kind: 'action' | 'bonus' | 'reaction') => void) | undefined;
  onClose: () => void;
}) {
  const { sheet, d } = useMyCharacter(campaignId, refreshKey, actor.kind === 'pc');
  const [edge, setEdge] = useState<Edge>('normal');
  const [secret, setSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [since, setSince] = useState<number | null>(null);

  const go = async (use: MenuUse) => {
    setBusy(true);
    setError(null);
    const started = Date.now();
    const why = await resolve(use, edge, secret);
    setBusy(false);
    if (why) setError(why);
    else setSince(started);
  };
  // What just happened: the rolls the server made for it.
  const results =
    since === null
      ? []
      : rolls
          .filter((r) => Date.parse(r.createdAt) >= since - 3000)
          .filter((r) => r.reason.includes(actor.name) || r.reason.startsWith(`${target.name}:`))
          .slice(0, 6)
          .reverse();

  const spells = d ? [...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum] : [];
  const slotsLeft = (level: number) =>
    (d?.spellcasting?.slotsByLevel[level - 1] ?? 0) - (sheet?.resources.slotsUsed[level - 1] ?? 0);
  const noTarget = !target.combatantId;

  return (
    <div className="action-menu" role="dialog" aria-label={`Actions against ${target.name}`}>
      <header className="action-menu-head">
        <div>
          <span className="muted small">{actor.name} →</span> <strong>{target.name}</strong>
          <span className="muted small">
            {target.ac !== null ? ` · AC ${target.ac}` : ''}
            {target.distanceFt !== null ? ` · ${target.distanceFt} ft away` : ''}
          </span>
        </div>
        <button type="button" className="link-button" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>

      <EconomyPips e={economy} onRestore={onRestore} />
      <div className="action-options">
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
              {e === 'normal' ? 'Normal' : e === 'adv' ? 'Advantage' : 'Disadvantage'}
            </button>
          ))}
        </span>
        {actor.kind === 'monster' && (
          <label className={`crit-toggle${secret ? ' on' : ''}`} title="Only the DM sees the rolls">
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />{' '}
            Secret
          </label>
        )}
      </div>

      {noTarget && (
        <p className="alert small">
          {target.name} is not in the combat: add it to the turn order first.
        </p>
      )}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}
      {results.length > 0 && (
        <ul className="action-results" role="status" aria-label="What happened">
          {results.map((r) => (
            <li key={r.id}>
              <span>{r.reason}</span> <strong>{r.total}</strong>
            </li>
          ))}
        </ul>
      )}

      {actor.kind === 'pc' && !d && (
        <p className="muted small">
          {sheet === null
            ? 'Loading your character…'
            : 'Built by hand: build it in the character builder for one-click attacks.'}
        </p>
      )}

      {actor.kind === 'pc' && d && d.attacks.length > 0 && (
        <section>
          <h4>Attacks</h4>
          <ul className="action-list">
            {d.attacks.map((a) => {
              const t = weaponTargeting(a.name);
              const note = rangeNote(t, target.distanceFt);
              return (
                <li key={a.name} className={note && !note.ok ? 'far' : ''}>
                  <span className="action-name">
                    {a.name}
                    <small className="muted">
                      {signed(a.bonus)} · {a.damage}
                      {note ? ` · ${note.text}` : ''}
                    </small>
                  </span>
                  <span className="action-buttons">
                    {onAim && t && (
                      <button
                        type="button"
                        className="aim-btn"
                        title="Show range on the map"
                        onClick={() =>
                          onAim({ label: a.name, actorId: actor.actorId, targeting: t })
                        }
                      >
                        🎯
                      </button>
                    )}
                    <button
                      type="button"
                      className="roll-btn hit"
                      disabled={busy || noTarget || !canUse(economy, 'attack')}
                      title={canUse(economy, 'attack') ? undefined : 'No attacks left this turn'}
                      onClick={() => void go({ kind: 'weapon', name: a.name })}
                    >
                      ⚔ Attack
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {actor.kind === 'pc' && d?.spellcasting && spells.length > 0 && (
        <section>
          <h4>
            Spells{' '}
            <small className="muted">
              DC {d.spellcasting.saveDc} · {signed(d.spellcasting.attackBonus)} to hit
            </small>
          </h4>
          <ul className="action-list">
            {spells.map((s) => {
              const fx = spellEffect(s, d.level);
              const t = spellTargeting(s);
              const note = rangeNote(t, target.distanceFt);
              const left = s.level > 0 ? slotsLeft(s.level) : null;
              const what = fx.attack
                ? `${fx.attack} spell attack`
                : fx.save
                  ? `${fx.save} save`
                  : fx.heal
                    ? `heals ${fx.heal.dice}${fx.heal.addModifier ? ' + mod' : ''}`
                    : 'utility';
              const cost = spellCost(s);
              return (
                <li key={s.id} className={note && !note.ok ? 'far' : ''}>
                  <span className="action-name">
                    {s.name}
                    <small className="muted">
                      {s.level === 0
                        ? 'cantrip'
                        : `L${s.level}${left !== null ? ` · ${left} slot${left === 1 ? '' : 's'} left` : ''}`}{' '}
                      · {s.castingTime.split(' or')[0]} · {what}
                      {fx.damage ? ` · ${fx.damage.dice} ${fx.damage.type}` : ''}
                      {note ? ` · ${note.text}` : ''}
                    </small>
                  </span>
                  <span className="action-buttons">
                    {onAim && (
                      <button
                        type="button"
                        className="aim-btn"
                        title="Show range and area on the map"
                        onClick={() =>
                          onAim({ label: s.name, actorId: actor.actorId, targeting: t })
                        }
                      >
                        🎯
                      </button>
                    )}
                    <button
                      type="button"
                      className={`roll-btn ${fx.heal ? 'heal' : 'hit'}`}
                      disabled={
                        busy || noTarget || (left !== null && left <= 0) || !canUse(economy, cost)
                      }
                      title={
                        left !== null && left <= 0
                          ? 'No slots of this level left'
                          : `Cast ${s.name}`
                      }
                      onClick={() => void go({ kind: 'spell', id: s.id })}
                    >
                      {fx.heal ? '✚ Heal' : '✦ Cast'}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {actor.kind === 'monster' && (
        <section>
          <h4>{actor.monster.name} actions</h4>
          <ul className="action-list">
            {monsterActions(actor.monster)
              .filter((a) => a.toHit !== null || a.damage.length > 0 || a.save)
              .map((a) => {
                const t = monsterActionTargeting(a.text);
                const note = rangeNote(t, target.distanceFt);
                const cost = monsterCost(a.section, a.toHit !== null);
                return (
                  <li key={a.name} className={note && !note.ok ? 'far' : ''}>
                    <span className="action-name">
                      {a.name}
                      <small className="muted">
                        {a.toHit !== null
                          ? `${signed(a.toHit)} to hit`
                          : a.save
                            ? `DC ${a.save.dc} ${a.save.ability} save`
                            : ''}
                        {a.damage.length
                          ? ` · ${a.damage.map((x) => `${x.dice} ${x.type}`).join(' + ')}`
                          : ''}
                        {note ? ` · ${note.text}` : ''}
                      </small>
                    </span>
                    <span className="action-buttons">
                      {onAim && t && (
                        <button
                          type="button"
                          className="aim-btn"
                          title="Show range on the map"
                          onClick={() =>
                            onAim({
                              label: `${actor.name}: ${a.name}`,
                              tokenId: actor.tokenId,
                              targeting: t,
                            })
                          }
                        >
                          🎯
                        </button>
                      )}
                      <button
                        type="button"
                        className="roll-btn hit"
                        disabled={busy || noTarget || (cost !== null && !canUse(economy, cost))}
                        onClick={() => void go({ kind: 'monster', name: a.name })}
                      >
                        {a.toHit !== null ? '⚔ Attack' : '✦ Use'}
                      </button>
                    </span>
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      <footer className="action-menu-foot">
        {onUndo && (
          <button type="button" onClick={onUndo} title="Put back the HP from the last action">
            ↶ Undo
          </button>
        )}
        {onDash && (
          <button type="button" onClick={onDash}>
            💨 Dash
          </button>
        )}
        {onEndTurn && (
          <button type="button" onClick={onEndTurn}>
            ⏭ End turn
          </button>
        )}
      </footer>
    </div>
  );
}
