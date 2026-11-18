'use client';

import {
  checkBuild,
  critDamage,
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
import {
  CharacterListResponse,
  ResourceResponse,
  type CharacterSheet,
  type RollEntry,
  type RollMode,
} from '@vtt/shared';
import { useEffect, useMemo, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { registerFollowUp } from '../dice/follow-ups';
import { natural } from '../dice/roll-card';
import type { OnAim } from '../map/aim';
import { canUse, EconomyPips, type Economy, type EconomyKind } from './economy';

/** What casting this spell costs (its casting time); null when it is not used in combat. */
function spellCost(s: SpellDef): EconomyKind | null {
  if (/^bonus action/i.test(s.castingTime)) return 'bonus';
  if (/^reaction/i.test(s.castingTime)) return 'reaction';
  if (/^action/i.test(s.castingTime)) return 'action';
  return null;
}
/** A monster action's cost by its stat-block section (legendary actions are their own budget). */
function monsterCost(section: string, isAttack: boolean): EconomyKind | null {
  if (section === 'bonus') return 'bonus';
  if (section === 'reaction') return 'reaction';
  if (section === 'legendary') return null;
  return isAttack ? 'attack' : 'action';
}

/**
 * The turn action menu (owner request 2026-11-18): on your turn, pick a target on the map
 * and choose what to do to it. Every roll goes through the server's dice roller; the menu
 * reads the result back (hit or miss against the target's AC) and offers the next step.
 * Damage and healing are applied by the DM from the result card (one click).
 */

export type MenuActor =
  | { kind: 'pc'; name: string; actorId: string | null }
  | { kind: 'monster'; name: string; monster: MonsterDef; tokenId: string | null };
export type MenuTarget = { name: string; ac: number | null; distanceFt: number | null };
type Roll = (expression: string, reason: string, mode: RollMode) => Promise<boolean>;

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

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

type Pending = {
  reason: string;
  since: number;
  /** After a hit: the damage to offer. */
  damage: { dice: string; type: string } | null;
  /** A spell with a saving throw: the line to show. */
  saveLine?: string | undefined;
};

export function ActionMenu({
  campaignId,
  refreshKey,
  actor,
  target,
  rolls,
  roll,
  onAim,
  onDash,
  onEndTurn,
  onClose,
  economy,
  spend,
  onRestore,
}: {
  /** What is left of the acting creature's turn. */
  economy: Economy;
  /** Spend part of the turn on the server; resolves to an error message or null. */
  spend: (kind: EconomyKind, note?: string) => Promise<string | null>;
  onRestore?: ((kind: 'action' | 'bonus' | 'reaction') => void) | undefined;
  campaignId: string;
  refreshKey: unknown;
  actor: MenuActor;
  target: MenuTarget;
  rolls: readonly RollEntry[];
  roll: Roll;
  onAim?: OnAim | undefined;
  onDash?: (() => void) | undefined;
  onEndTurn?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { sheet, d, setSheet } = useMyCharacter(campaignId, refreshKey, actor.kind === 'pc');
  const [edge, setEdge] = useState<'normal' | 'adv' | 'dis'>('normal');
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mode: RollMode = actor.kind === 'monster' ? 'dm_only' : 'public';
  const d20 = edge === 'adv' ? '2d20kh1' : edge === 'dis' ? '2d20kl1' : '1d20';
  const vs = ` → ${target.name}`;

  const send = async (expr: string, reason: string) => {
    setBusy(true);
    setError(null);
    const ok = await roll(expr, reason, mode);
    setBusy(false);
    return ok;
  };
  /** Spend part of the turn first; a refusal stops the action. */
  const pay = async (kind: EconomyKind | null, note = '') => {
    if (!kind) return true;
    const why = await spend(kind, note);
    if (why) setError(why);
    return !why;
  };
  /** An attack roll; the menu then waits for the server's result. */
  const attack = async (
    name: string,
    bonus: number,
    damage: Pending['damage'],
    cost: EconomyKind | null = 'attack',
  ) => {
    if (!(await pay(cost))) return;
    const reason = `${actor.name}: ${name} to hit${vs}`;
    if (damage) registerFollowUp(reason, damage.dice, `${actor.name}: ${name} damage${vs}`);
    const since = Date.now();
    if (await send(`${d20}${bonus ? signed(bonus) : ''}`, reason))
      setPending({ reason, since, damage });
  };
  const spendSlot = async (level: number): Promise<boolean> => {
    if (!sheet || level === 0) return true;
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/resources`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ op: 'slot', level, delta: 1 }),
        },
      );
      setSheet(ResourceResponse.parse(json).data.sheet);
      return true;
    } catch (err) {
      setError(describeFailure(err));
      return false;
    }
  };
  const cast = async (s: SpellDef) => {
    if (!d?.spellcasting) return;
    if (!(await pay(spellCost(s), `spell:${s.level}:${s.name}`.slice(0, 80)))) return;
    if (!(await spendSlot(s.level))) return;
    const fx = spellEffect(s, d.level);
    const sc = d.spellcasting;
    if (fx.attack) return attack(s.name, sc.attackBonus, fx.damage, null);
    if (fx.heal) {
      const mod = fx.heal.addModifier ? sc.attackBonus - d.proficiencyBonus : 0;
      await send(
        `${fx.heal.dice}${mod ? signed(mod) : ''}`,
        `${actor.name}: ${s.name} healing${vs}`,
      );
      return;
    }
    if (fx.save) {
      setPending({
        reason: '',
        since: Date.now(),
        damage: fx.damage,
        saveLine: `${target.name} makes a DC ${sc.saveDc} ${fx.save} saving throw (${s.name}).`,
      });
      return;
    }
    if (fx.damage) {
      await send(fx.damage.dice, `${actor.name}: ${s.name} damage${vs}`);
      return;
    }
    setPending({
      reason: '',
      since: Date.now(),
      damage: null,
      saveLine: `${actor.name} casts ${s.name}.`,
    });
  };

  // The attack's result, once the server has rolled it.
  const result = pending?.reason
    ? (rolls.find(
        (r) => r.reason === pending.reason && Date.parse(r.createdAt) >= pending.since - 5000,
      ) ?? null)
    : null;
  const nat = result ? natural(result) : null;
  const hit =
    result && (nat === 20 || (nat !== 1 && (target.ac === null || result.total >= target.ac)));

  const spells = d ? [...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum] : [];
  const slotsLeft = (level: number) =>
    (d?.spellcasting?.slotsByLevel[level - 1] ?? 0) - (sheet?.resources.slotsUsed[level - 1] ?? 0);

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

      {pending && (
        <div
          className={`action-result${hit === true ? ' hit' : hit === false ? ' miss' : ''}`}
          role="status"
        >
          {pending.saveLine ? (
            <span>{pending.saveLine}</span>
          ) : !result ? (
            <span className="muted">Rolling…</span>
          ) : (
            <span>
              <strong>{result.total}</strong>
              {target.ac !== null ? ` vs AC ${target.ac}: ` : ': '}
              <strong>
                {nat === 20
                  ? 'Critical hit!'
                  : nat === 1
                    ? 'Natural 1: miss'
                    : hit
                      ? 'Hit!'
                      : 'Miss'}
              </strong>
            </span>
          )}
          {pending.damage && (pending.saveLine || hit) && (
            <button
              type="button"
              className="roll-btn dmg"
              disabled={busy}
              onClick={() => {
                const dmg = pending.damage;
                if (!dmg) return;
                const crit = nat === 20;
                const dice = crit ? critDamage(dmg.dice) : dmg.dice;
                const name = pending.reason
                  ? pending.reason.slice(actor.name.length + 2).replace(/ to hit → .*$/, '')
                  : (pending.saveLine?.match(/\((.+)\)\.$/)?.[1] ?? 'Spell');
                void send(
                  dice,
                  `${actor.name}: ${name} damage${crit ? ' (critical)' : ''}${vs}`,
                ).then((ok) => ok && setPending(null));
              }}
            >
              🎲 Roll {nat === 20 ? 'crit ' : ''}damage ({pending.damage.dice} {pending.damage.type}
              )
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}

      {actor.kind === 'pc' && !d && (
        <p className="muted small">
          {sheet === null
            ? 'Loading your character…'
            : 'Built by hand: use the cheat sheet to roll.'}
        </p>
      )}

      {actor.kind === 'pc' && d && d.attacks.length > 0 && (
        <section>
          <h4>Attacks</h4>
          <ul className="action-list">
            {d.attacks.map((a) => {
              const t = weaponTargeting(a.name);
              const note = rangeNote(t, target.distanceFt);
              const dice = a.damage.split(' ')[0] ?? '';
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
                      disabled={busy || !canUse(economy, 'attack')}
                      title={canUse(economy, 'attack') ? undefined : 'No attacks left this turn'}
                      onClick={() =>
                        void attack(a.name, a.bonus, { dice, type: a.damage.split(' ')[1] ?? '' })
                      }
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
                        busy ||
                        (left !== null && left <= 0) ||
                        (spellCost(s) !== null && !canUse(economy, spellCost(s) ?? 'action'))
                      }
                      title={
                        left !== null && left <= 0
                          ? 'No slots of this level left'
                          : `Cast ${s.name}`
                      }
                      onClick={() => void cast(s)}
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
                const dmg = a.damage.length
                  ? {
                      dice: a.damage.map((x) => x.dice).join('+'),
                      type: a.damage.map((x) => x.type).join(' + '),
                    }
                  : null;
                return (
                  <li key={a.name} className={note && !note.ok ? 'far' : ''}>
                    <span className="action-name">
                      {a.name}
                      <small className="muted">
                        {a.toHit !== null
                          ? `${signed(a.toHit)} to hit`
                          : a.save
                            ? `DC ${a.save.dc} ${a.save.ability}`
                            : ''}
                        {dmg ? ` · ${dmg.dice} ${dmg.type}` : ''}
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
                      {a.toHit !== null ? (
                        <button
                          type="button"
                          className="roll-btn hit"
                          disabled={
                            busy || !canUse(economy, monsterCost(a.section, true) ?? 'action')
                          }
                          onClick={() =>
                            void attack(a.name, a.toHit ?? 0, dmg, monsterCost(a.section, true))
                          }
                        >
                          ⚔ Attack
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="roll-btn hit"
                          disabled={
                            busy || !canUse(economy, monsterCost(a.section, false) ?? 'action')
                          }
                          onClick={() =>
                            void pay(monsterCost(a.section, false)).then((ok) => {
                              if (!ok) return;
                              setPending({
                                reason: '',
                                since: Date.now(),
                                damage: dmg,
                                saveLine: `${target.name} makes a DC ${a.save?.dc ?? 10} ${a.save?.ability ?? ''} saving throw (${a.name}).`,
                              });
                            })
                          }
                        >
                          ✦ Use
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      <footer className="action-menu-foot">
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
