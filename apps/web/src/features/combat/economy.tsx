'use client';

import { Icon } from '../ui/icon';
import type { CombatView } from '@vtt/shared';

/**
 * What is left of a creature's turn (owner request 2026-11-18): action (with attacks left
 * when Extra Attack / Multiattack allow more), bonus action, reaction. Lit = still available.
 * The DM can click a spent one to give it back.
 */
export type Economy = CombatView['combatants'][number]['economy'];
export type EconomyKind = 'attack' | 'action' | 'bonus' | 'reaction';

/** Can this creature still do something that costs `kind`? */
export function canUse(e: Economy, kind: EconomyKind): boolean {
  if (kind === 'attack') return e.attacksLeft > 0 || !e.actionUsed;
  if (kind === 'action') return !e.actionUsed;
  if (kind === 'bonus') return !e.bonusUsed;
  return !e.reactionUsed;
}

export function EconomyPips({
  e,
  onRestore,
  compact = false,
}: {
  e: Economy;
  /** DM: give a spent one back. */
  onRestore?: ((kind: 'action' | 'bonus' | 'reaction') => void) | undefined;
  compact?: boolean;
}) {
  const action =
    e.actionUsed && e.attacksLeft > 0
      ? `${e.attacksLeft} attack${e.attacksLeft > 1 ? 's' : ''} left`
      : e.attacksPerAction > 1 && !e.actionUsed
        ? `Action (${e.attacksPerAction} attacks)`
        : 'Action';
  const pips: {
    kind: 'action' | 'bonus' | 'reaction';
    icon: string;
    label: string;
    used: boolean;
  }[] = [
    { kind: 'action', icon: 'swords', label: action, used: e.actionUsed && e.attacksLeft === 0 },
    { kind: 'bonus', icon: 'zap', label: 'Bonus', used: e.bonusUsed },
    { kind: 'reaction', icon: 'reaction', label: 'Reaction', used: e.reactionUsed },
  ];
  return (
    <span className={`economy${compact ? ' compact' : ''}`} aria-label="Actions left this turn">
      {pips.map((p) => {
        const title = `${p.label}: ${p.used ? 'used' : 'available'}${p.used && onRestore ? ' (click to give it back)' : ''}`;
        return onRestore && p.used ? (
          <button
            key={p.kind}
            type="button"
            className="eco-pip used"
            title={title}
            aria-label={title}
            onClick={() => onRestore(p.kind)}
          >
            <span aria-hidden="true">
              <Icon name={p.icon} />
            </span>
            {!compact && ` ${p.label}`}
          </button>
        ) : (
          <span
            key={p.kind}
            className={`eco-pip${p.used ? ' used' : ''}${p.kind === 'action' && e.actionUsed && e.attacksLeft > 0 ? ' partial' : ''}`}
            title={title}
            aria-label={title}
          >
            <span aria-hidden="true">
              <Icon name={p.icon} />
            </span>
            {!compact && ` ${p.label}`}
          </span>
        );
      })}
    </span>
  );
}
