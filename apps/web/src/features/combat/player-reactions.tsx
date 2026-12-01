'use client';

import { Icon } from '../ui/icon';
import { weaponTargeting, type Point } from '@vtt/game-engine';
import type { CombatView } from '@vtt/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { gapFt, INCAPACITATING } from './rule-prompts';
import { useMyCharacter } from './turn-panel';

/**
 * Opportunity attacks for players (owner feedback 2026-11-18): when an enemy leaves your
 * character's reach and you still have your reaction, you get a card to strike it, even on
 * someone else's turn. One click: the server resolves it with your best melee weapon and
 * spends your reaction. Only creatures this player can already see trigger it.
 */
type Combatant = CombatView['combatants'][number];
type Tok = { id: string; position: Point; size: { width: number; height: number } };
type Prompt = { id: string; me: Combatant; mover: Combatant };

const has = (c: Combatant, cond: string) => c.conditions.some((x) => x.toLowerCase() === cond);
const alive = (c: Combatant) => (c.hp ? c.hp.current > 0 : c.health ? c.health !== 'down' : true);
/** The DM's creatures (player characters carry movement or class info). */
const isEnemy = (c: Combatant) => c.movement === null && c.pc === null && !c.isMine;

export function PlayerReactions({
  campaignId,
  combat,
  tokens,
  upc,
  resolve,
  spendReaction,
}: {
  campaignId: string;
  combat: CombatView;
  tokens: readonly Tok[];
  upc: number;
  /** Strike with this weapon as a reaction; resolves to an error message or null. */
  resolve: (attackerId: string, targetId: string, weapon: string) => Promise<string | null>;
  /** Hand-built characters: just mark the reaction used (they roll from the cheat sheet). */
  spendReaction: (attackerId: string) => Promise<string | null>;
}) {
  const mine = combat.combatants.filter((c) => c.isMine);
  const { d } = useMyCharacter(campaignId, combat.version, mine.length > 0);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prev = useRef<Map<string, Point> | null>(null);

  // The best melee weapon and its reach (Glaive / Whip: 10 ft).
  const melee = useMemo(() => {
    let best: { name: string; bonus: number; reach: number } | null = null;
    for (const a of d?.attacks ?? []) {
      const t = weaponTargeting(a.name);
      const reach = t ? (t.longFt === undefined ? (t.rangeFt ?? 5) : t.reachFt) : 5;
      if (!reach) continue; // a bow or a crossbow: no opportunity attacks
      if (!best || a.bonus > best.bonus) best = { name: a.name, bonus: a.bonus, reach };
    }
    return best;
  }, [d]);
  const reach = melee?.reach ?? 5;

  useEffect(() => {
    const before = prev.current;
    prev.current = new Map(tokens.map((t) => [t.id, t.position]));
    if (!before) return;
    const tokenOf = (c: Combatant) => tokens.find((t) => t.id === c.tokenId);
    const found: Prompt[] = [];
    for (const t of tokens) {
      const from = before.get(t.id);
      if (!from || (from.x === t.position.x && from.y === t.position.y)) continue;
      const mover = combat.combatants.find((c) => c.tokenId === t.id);
      // Disengage (SRD): its movement provokes no opportunity attacks this turn.
      if (!mover || !isEnemy(mover) || !alive(mover) || has(mover, 'disengaged')) continue;
      for (const me of mine) {
        if (me.economy.reactionUsed || !alive(me) || INCAPACITATING.some((x) => has(me, x))) {
          continue;
        }
        const mt = tokenOf(me);
        if (!mt) continue;
        if (gapFt(t, from, mt, upc) <= reach && gapFt(t, t.position, mt, upc) > reach) {
          found.push({ id: `${me.id}:${mover.id}:${combat.round}`, me, mover });
        }
      }
    }
    if (found.length) {
      setPrompts((p) =>
        [...found, ...p.filter((x) => !found.some((f) => f.id === x.id))].slice(0, 3),
      );
    }
    // Recompute only when tokens move (the combat is read as it is now).
  }, [tokens]);
  // A new turn ends the chance.
  useEffect(() => {
    setPrompts([]);
    setError(null);
  }, [combat.activeCombatantId]);

  if (!prompts.length) return null;
  return (
    <div className="player-reactions" role="alertdialog" aria-label="Opportunity attack">
      {prompts.map((p) => (
        <div key={p.id} className="reaction-card">
          <span>
            <Icon name="zap" /> <strong>{p.mover.name}</strong> is leaving {p.me.name}&rsquo;s
            reach!
            <br />
            <span className="muted small">
              Opportunity attack: one melee attack, uses your reaction.
            </span>
          </span>
          <span className="reaction-buttons">
            <button
              type="button"
              className="tray-roll"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError(null);
                const go = melee
                  ? resolve(p.me.id, p.mover.id, melee.name)
                  : spendReaction(p.me.id);
                void go.then((why) => {
                  setBusy(false);
                  if (why) setError(why);
                  else setPrompts((all) => all.filter((x) => x.me.id !== p.me.id));
                });
              }}
            >
              <Icon name="swords" /> {melee ? `Strike with ${melee.name}` : 'Use my reaction'}
            </button>
            <button
              type="button"
              className="link-button small"
              onClick={() => setPrompts((all) => all.filter((x) => x.id !== p.id))}
            >
              Let it go
            </button>
          </span>
        </div>
      ))}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}
    </div>
  );
}
