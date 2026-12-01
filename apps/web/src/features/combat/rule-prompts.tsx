'use client';

import { Icon } from '../ui/icon';
import {
  concentrationDc,
  monsterActions,
  monsterActionTargeting,
  monsterForCombatant,
  type Point,
} from '@vtt/game-engine';
import type { CombatView, RollMode } from '@vtt/shared';
import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * DM rule prompts (owner request 2026-11-18): when a special rule applies, a card says which
 * rule (SRD 5.2.1) and offers the usual response in one click. Nothing happens on its own:
 * the DM decides. Event cards (opportunity attacks, concentration, a monster dropping, legendary
 * actions) come from what just changed; state cards (can't act, dying, Action Surge, the
 * one-slot-per-turn rule, prone) from the creature whose turn it is.
 */

type Combatant = CombatView['combatants'][number];
type Tok = { id: string; position: Point; size: { width: number; height: number } };
type Act = (
  payload: unknown,
  expectedVersion?: number,
) => Promise<{ ok: boolean; message?: string }>;
type Roll = (expression: string, reason: string, mode: RollMode) => Promise<boolean>;

type PromptAction = { label: string; run: () => Promise<unknown> };
type Prompt = {
  id: string;
  tone: 'rule' | 'warn' | 'info';
  title: string;
  text: string;
  actions: PromptAction[];
};

export const INCAPACITATING = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];
const has = (c: Combatant, cond: string) => c.conditions.some((x) => x.toLowerCase() === cond);
const isPc = (c: Combatant) => c.movement !== null || c.pc !== null;
const alive = (c: Combatant) => (c.hp ? c.hp.current > 0 : c.health ? c.health !== 'down' : true);
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const mod = (score: number | undefined) => Math.floor(((score ?? 10) - 10) / 2);

/** Gap between two tokens in feet (Chebyshev squares between their edges). */
export function gapFt(a: Tok, at: Point, b: Tok, upc: number): number {
  const sa = Math.max(a.size.width, a.size.height);
  const sb = Math.max(b.size.width, b.size.height);
  const cells = Math.max(Math.abs(at.x - b.position.x), Math.abs(at.y - b.position.y));
  return Math.max(0, Math.round(cells - (sa - 1) / 2 - (sb - 1) / 2)) * upc;
}

/** A monster's melee reach (its longest "reach N ft." attack), else 5 ft. */
function reachOf(c: Combatant): number {
  if (isPc(c)) return 5;
  const m = monsterForCombatant(c.statBlock ?? c.name);
  if (!m) return 5;
  const reaches = monsterActions(m)
    .filter((a) => a.kind?.includes('melee'))
    .map(
      (a) =>
        monsterActionTargeting(a.text)?.reachFt ?? monsterActionTargeting(a.text)?.rangeFt ?? 5,
    );
  return Math.max(5, ...reaches);
}

export function RulePrompts({
  combat,
  tokens,
  upc,
  act,
  roll,
}: {
  combat: CombatView;
  tokens: readonly Tok[];
  upc: number;
  act: Act;
  roll: Roll;
}) {
  const [events, setEvents] = useState<Prompt[]>([]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const prevCombat = useRef<CombatView | null>(null);
  const prevPos = useRef<Map<string, Point> | null>(null);
  const add = (p: Prompt) => setEvents((e) => [p, ...e.filter((x) => x.id !== p.id)].slice(0, 8));
  const byToken = useMemo(
    () => new Map(combat.combatants.flatMap((c) => (c.tokenId ? [[c.tokenId, c] as const] : []))),
    [combat],
  );
  const tokenOf = (c: Combatant) =>
    c.tokenId ? tokens.find((t) => t.id === c.tokenId) : undefined;

  /** A monster's opportunity attack: its first melee attack, resolved by the server with its reaction. */
  const opportunityAttack = async (attacker: Combatant, target: Combatant) => {
    const m = monsterForCombatant(attacker.statBlock ?? attacker.name);
    const a = m
      ? monsterActions(m).find((x) => x.kind?.includes('melee') && x.toHit !== null)
      : undefined;
    if (!a) return;
    await act({
      action: 'resolve',
      attackerId: attacker.id,
      targetIds: [target.id],
      use: { kind: 'monster', name: a.name },
      asReaction: true,
    });
  };

  // ---- Events from what changed in the combat --------------------------------------------
  useEffect(() => {
    const before = prevCombat.current;
    prevCombat.current = combat;
    if (!before) return;
    // A new turn: last turn's opportunity-attack cards are stale.
    if (before.activeCombatantId !== combat.activeCombatantId) {
      setEvents((e) => e.filter((p) => !p.id.startsWith('oa:')));
      const ended = before.combatants.find((c) => c.id === before.activeCombatantId);
      for (const c of combat.combatants) {
        const m = !isPc(c) && alive(c) ? monsterForCombatant(c.statBlock ?? c.name) : null;
        if (!m || !m.legendaryActions.length || c.id === ended?.id || !ended) continue;
        const names = m.legendaryActions
          .filter((l) => !l.startsWith('Legendary Action Uses'))
          .map((l) => l.slice(0, l.indexOf('.')))
          .filter(Boolean)
          .join(', ');
        add({
          id: `legend:${c.id}:${combat.round}:${ended.id}`,
          tone: 'info',
          title: `Legendary action: ${c.name}`,
          text: `${ended.name}'s turn just ended, so ${c.name} can take a legendary action now (${names}).`,
          actions: [],
        });
      }
    }
    for (const c of combat.combatants) {
      const was = before.combatants.find((x) => x.id === c.id);
      if ((was?.deathSaves?.successes ?? 0) < 3 && (c.deathSaves?.successes ?? 0) >= 3) {
        add({
          id: `stable:${c.id}:${combat.version}`,
          tone: 'rule',
          title: `${c.name} is stable`,
          text: `Three successful death saves: ${c.name} stops dying but stays at 0 HP, unconscious, and regains 1 HP after 1d4 hours (SRD). Healing wakes them sooner.`,
          actions: [
            {
              label: 'Wake with 1 HP now',
              run: () => act({ action: 'revive', combatantId: c.id }),
            },
          ],
        });
      }
      if (!was?.hp || !c.hp) continue;
      const dmg = was.hp.current + was.hp.temp - (c.hp.current + c.hp.temp);
      if (dmg > 0 && c.hp.current > 0 && has(c, 'concentrating')) {
        const dc = concentrationDc(dmg);
        const m = isPc(c) ? null : monsterForCombatant(c.statBlock ?? c.name);
        add({
          id: `conc:${c.id}:${combat.version}`,
          tone: 'rule',
          title: `Concentration: ${c.name}`,
          text: `${c.name} took ${dmg} damage while concentrating: Constitution save DC ${dc} or the spell ends.`,
          actions: [
            {
              label: m ? `Roll Con save (${signed(mod(m.abilities.con))})` : 'Roll Con save (d20)',
              run: () =>
                roll(
                  `1d20${m ? signed(mod(m.abilities.con)) : ''}`,
                  `${c.name}: Concentration save (DC ${dc})${m ? '' : ', add your Con save'}`,
                  m ? 'dm_only' : 'public',
                ),
            },
          ],
        });
      }
      if (!isPc(c) && was.hp.current > 0 && c.hp.current === 0) {
        add({
          id: `down:${c.id}`,
          tone: 'info',
          title: `${c.name} is down`,
          text: `${c.name} dropped to 0 HP. A monster at 0 HP dies (unless you rule otherwise).`,
          actions: [
            {
              label: 'Remove from combat',
              run: () => act({ action: 'remove', combatantId: c.id }),
            },
          ],
        });
      }
    }
  }, [combat]);

  // ---- Opportunity attacks from token moves ------------------------------------------------
  useEffect(() => {
    const before = prevPos.current;
    prevPos.current = new Map(tokens.map((t) => [t.id, t.position]));
    if (!before) return;
    for (const t of tokens) {
      const from = before.get(t.id);
      if (!from || (from.x === t.position.x && from.y === t.position.y)) continue;
      const mover = byToken.get(t.id);
      // Disengage (SRD): its movement does not provoke opportunity attacks this turn.
      if (!mover || !alive(mover) || has(mover, 'disengaged')) continue;
      for (const other of combat.combatants) {
        if (other.id === mover.id || isPc(other) === isPc(mover) || !alive(other)) continue;
        if (other.economy.reactionUsed || INCAPACITATING.some((x) => has(other, x))) continue;
        const ot = tokenOf(other);
        if (!ot) continue;
        const reach = reachOf(other);
        if (gapFt(t, from, ot, upc) <= reach && gapFt(t, t.position, ot, upc) > reach) {
          add({
            id: `oa:${other.id}:${mover.id}:${combat.round}`,
            tone: 'rule',
            title: `Opportunity attack: ${other.name}`,
            text: `${mover.name} left ${other.name}'s reach (${reach} ft). ${other.name} can use its reaction to make one melee attack (not if ${mover.name} took the Disengage action).`,
            actions: isPc(other)
              ? [
                  {
                    label: `Use ${other.name}'s reaction`,
                    run: () =>
                      act({
                        action: 'spend',
                        combatantId: other.id,
                        kind: 'reaction',
                        note: 'opportunity attack',
                      }),
                  },
                ]
              : [{ label: 'Opportunity attack', run: () => opportunityAttack(other, mover) }],
          });
        }
      }
    }
  }, [tokens]);

  // ---- State of the creature whose turn it is -----------------------------------------
  const a = combat.combatants.find((c) => c.id === combat.activeCombatantId) ?? null;
  const state: Prompt[] = [];
  if (a) {
    const key = `${a.id}:${combat.round}`;
    const incap = INCAPACITATING.find((x) => has(a, x));
    if (incap) {
      state.push({
        id: `incap:${key}`,
        tone: 'warn',
        title: `${a.name} can't act`,
        text: `${a.name} is ${incap[0]?.toUpperCase()}${incap.slice(1)}: no actions, bonus actions or reactions this turn.`,
        actions: [
          {
            label: 'Mark actions used',
            run: async () => {
              for (const kind of ['action', 'bonus', 'reaction'])
                await act({ action: 'spend', combatantId: a.id, kind, note: incap });
            },
          },
          {
            label: 'End turn',
            run: () => act({ action: 'turn', direction: 'next' }, combat.version),
          },
        ],
      });
    }
    if (a.deathSaves && a.deathSaves.successes < 3 && a.deathSaves.failures < 3) {
      state.push({
        id: `dying:${key}`,
        tone: 'warn',
        title: `${a.name} is dying`,
        text: `${a.name} starts the turn at 0 HP: roll a death saving throw (10+ succeeds, a 20 brings them back with 1 HP).`,
        actions: [
          { label: 'Roll death save', run: () => act({ action: 'deathSave', combatantId: a.id }) },
        ],
      });
    }
    if (
      a.pc?.classId === 'fighter' &&
      a.pc.level >= 2 &&
      a.economy.actionUsed &&
      a.economy.attacksLeft === 0
    ) {
      state.push({
        id: `surge:${key}`,
        tone: 'rule',
        title: `Action Surge: ${a.name}`,
        text: `${a.name} is a Fighter: Action Surge gives one more action this turn (once per short or long rest${a.pc.level >= 17 ? ', twice at level 17' : ''}).`,
        actions: [
          {
            label: 'Grant Action Surge',
            run: () => act({ action: 'restore', combatantId: a.id, kind: 'action' }),
          },
        ],
      });
    }
    const slotted = a.economy.log.filter((x) => /^spell:[1-9]/.test(x.note));
    if (slotted.length >= 2) {
      state.push({
        id: `slots:${key}:${slotted.length}`,
        tone: 'warn',
        title: 'One spell slot per turn',
        text: `${a.name} cast ${slotted.map((x) => x.note.split(':')[2]).join(' and ')} with spell slots this turn. SRD 5.2.1: on a turn you can expend only one spell slot to cast a spell.`,
        actions: [
          {
            label: 'Give back the action',
            run: () => act({ action: 'restore', combatantId: a.id, kind: 'action' }),
          },
        ],
      });
    }
    if (has(a, 'prone')) {
      const speed = a.movement?.speedFt;
      state.push({
        id: `prone:${key}`,
        tone: 'info',
        title: `${a.name} is Prone`,
        text: `Standing up costs half its speed${speed ? ` (${Math.floor(speed / 2)} ft)` : ''}; while prone it attacks with Disadvantage, and attacks within 5 ft have Advantage against it.`,
        actions: [],
      });
    }
  }

  const shown = [...state, ...events].filter((p) => !dismissed.has(p.id)).slice(0, 4);
  if (!shown.length) return null;
  return (
    <div className="rule-prompts" aria-label="Rule prompts for the DM">
      {shown.map((p) => (
        <div key={p.id} className={`rule-card tone-${p.tone}`} role="status">
          <div className="rule-card-head">
            <strong>
              <Icon name={p.tone === 'warn' ? 'warning' : p.tone === 'rule' ? 'scroll' : 'info'} />{' '}
              {p.title}
            </strong>
            <button
              type="button"
              className="link-button"
              aria-label="Dismiss"
              onClick={() => setDismissed((d) => new Set(d).add(p.id))}
            >
              <Icon name="x" />
            </button>
          </div>
          <p className="small">{p.text}</p>
          {p.actions.length > 0 && (
            <div className="rule-card-actions">
              {p.actions.map((x) => (
                <button
                  key={x.label}
                  type="button"
                  className="roll-btn hit"
                  disabled={busy === p.id}
                  onClick={() => {
                    setBusy(p.id);
                    void Promise.resolve(x.run()).finally(() => {
                      setBusy(null);
                      setDismissed((d) => new Set(d).add(p.id));
                    });
                  }}
                >
                  {x.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
