'use client';

import { Icon } from '../ui/icon';
import type { RollEntry, RollMode } from '@vtt/shared';
import { useState } from 'react';
import { followUpFor } from './follow-ups';

/**
 * A roll as a result card (owner request 2026-11-18, modelled on common online dice logs):
 * each die drawn in its shape, dropped advantage dice greyed, the modifier, a big total,
 * gold for a natural 20 and red for a natural 1. Every number comes from the server.
 */

export const MODE_TEXT: Record<RollMode, string> = {
  public: 'Everyone',
  dm_only: 'Me + DM',
  self_only: 'Only me',
};

export type Roll = (expression: string, reason: string, mode: RollMode) => Promise<void> | void;
/** DM: apply a damage / healing roll to the creature named in it. */
export type ApplyRoll = (target: string, delta: number) => Promise<boolean>;

/** "Wren: Longsword damage → Goblin A" / "…: Cure Wounds healing → Brakka" (+ " (critical)"). */
export function rollTarget(reason: string): { target: string; heal: boolean } | null {
  const m = / (damage|healing)(?: \(critical\))? → (.+?)(?: \(critical\))?$/.exec(reason);
  return m ? { target: m[2] ?? '', heal: m[1] === 'healing' } : null;
}
/** Rolls already applied in this browser (the toast and the log show the same roll). */
const applied = new Set<string>();

/** A die face in the shape of its die (d4 triangle … d20 hexagon). */
export function DieFace({
  sides,
  value,
  dropped = false,
  rolling = false,
  style,
}: {
  sides: number;
  value: number | string;
  dropped?: boolean;
  rolling?: boolean;
  style?: React.CSSProperties;
}) {
  const shape = [4, 6, 8, 10, 12, 20].includes(sides) ? `d${sides}` : 'd100';
  const nat =
    sides === 20 && !dropped && !rolling
      ? value === 20
        ? ' nat20'
        : value === 1
          ? ' nat1'
          : ''
      : '';
  return (
    <span
      className={`die-face ${shape}${dropped ? ' dropped' : ''}${rolling ? ' rolling' : ''}${nat}`}
      style={style}
      aria-label={`d${sides}: ${value}${dropped ? ' (dropped)' : ''}`}
    >
      <span className="die-value">{value}</span>
    </span>
  );
}

/** Natural 20 / natural 1 on a kept d20 (attack rolls and tests). */
export function natural(r: RollEntry): 20 | 1 | null {
  for (const t of r.terms) {
    if (t.kind !== 'dice' || t.sides !== 20) continue;
    const kept = t.kept.map((i) => t.faces[i]);
    if (kept.includes(20)) return 20;
    if (kept.includes(1)) return 1;
  }
  return null;
}

export function RollCard({
  roll,
  viewerProfileId,
  onRoll,
  onApply,
  compact = false,
}: {
  onApply?: ApplyRoll | undefined;
  roll: RollEntry;
  viewerProfileId?: string | null | undefined;
  /** Rolls the follow-up (damage after a hit); only offered on the viewer's own rolls. */
  onRoll?: Roll | undefined;
  compact?: boolean;
}) {
  const nat = natural(roll);
  const aimed = onApply ? rollTarget(roll.reason) : null;
  const [done, setDone] = useState(applied.has(roll.id));
  // Only the browser that sent the attack knows its damage, so only its roller sees this.
  const follow =
    onRoll && (!viewerProfileId || viewerProfileId === roll.rolledBy.profileId)
      ? followUpFor(roll.reason)
      : null;
  const [who, what] = roll.reason.includes(': ')
    ? [
        roll.reason.slice(0, roll.reason.indexOf(': ')),
        roll.reason.slice(roll.reason.indexOf(': ') + 2),
      ]
    : [roll.rolledBy.displayName, roll.reason];
  return (
    <div
      className={`roll-card${nat === 20 ? ' is-nat20' : nat === 1 ? ' is-nat1' : ''}${compact ? ' compact' : ''}`}
      data-roll-id={roll.id}
      data-mode={roll.rollMode}
    >
      <div className="roll-card-head">
        <span className="roll-card-who" title={`Rolled by ${roll.rolledBy.displayName}`}>
          {who}
        </span>
        <span className="roll-card-what">{what || roll.expression}</span>
        {roll.rollMode !== 'public' && (
          <span className="chip chip-muted small">{MODE_TEXT[roll.rollMode]}</span>
        )}
      </div>
      <div className="roll-card-body">
        <span className="roll-card-dice">
          {roll.terms.map((t, i) =>
            t.kind === 'dice' ? (
              <span key={i} className="roll-term">
                {t.sign < 0 && <span className="roll-op">−</span>}
                {i > 0 && t.sign > 0 && <span className="roll-op">+</span>}
                {t.faces.slice(0, 12).map((f, j) => (
                  <DieFace key={j} sides={t.sides} value={f} dropped={!t.kept.includes(j)} />
                ))}
                {t.faces.length > 12 && <span className="muted small">+{t.faces.length - 12}</span>}
              </span>
            ) : (
              <span key={i} className="roll-term roll-const">
                {t.sign < 0 ? '−' : '+'}
                {t.value}
              </span>
            ),
          )}
        </span>
        <span className="roll-card-total" data-testid="roll-total">
          {roll.total}
        </span>
      </div>
      {!compact && (
        <div className="roll-card-foot muted small">
          <span>{roll.expression}</span>
          {nat === 20 && <strong className="nat-text gold">Natural 20!</strong>}
          {nat === 1 && <strong className="nat-text red">Natural 1</strong>}
          {aimed && onApply && (
            <button
              type="button"
              className={`roll-btn ${aimed.heal ? 'heal' : 'dmg'}`}
              disabled={done}
              onClick={() =>
                void onApply(aimed.target, aimed.heal ? roll.total : -roll.total).then((ok) => {
                  if (!ok) return;
                  applied.add(roll.id);
                  setDone(true);
                })
              }
            >
              {done ? (
                <>
                  Applied <Icon name="check" />
                </>
              ) : aimed.heal ? (
                <>
                  <Icon name="plus" /> Heal {aimed.target} {roll.total}
                </>
              ) : (
                `Apply ${roll.total} to ${aimed.target}`
              )}
            </button>
          )}
          {follow && onRoll && (
            <button
              type="button"
              className="roll-btn dmg"
              onClick={() =>
                void onRoll(
                  nat === 20 ? follow.critExpression : follow.expression,
                  nat === 20 ? `${follow.reason} (critical)` : follow.reason,
                  roll.rollMode,
                )
              }
            >
              <Icon name="dice" /> Roll {nat === 20 ? 'crit ' : ''}damage
            </button>
          )}
        </div>
      )}
    </div>
  );
}
