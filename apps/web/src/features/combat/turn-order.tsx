'use client';

import { Icon } from '../ui/icon';
import { conditionInfo, type CombatView } from '@vtt/shared';

/**
 * The initiative order across the top of the map (owner request 2026-11-18): everyone this
 * viewer may see, in turn order, with the creature acting now highlighted. Click to open the
 * Combat tab. Shows only what the server already sent this viewer.
 */
export function TurnOrder({
  combat,
  onOpen,
}: {
  combat: CombatView;
  /** A name was clicked (opens the combat tracker; the acting one also its turn panel). */
  onOpen: (combatantId: string) => void;
}) {
  return (
    <nav className="turn-order" aria-label={`Turn order, round ${combat.round}`}>
      <span className="turn-round">R{combat.round}</span>
      <ol>
        {combat.combatants.map((c) => {
          const active = c.id === combat.activeCombatantId;
          const pct = c.hp ? Math.max(0, Math.min(100, (c.hp.current / c.hp.max) * 100)) : null;
          const zero = c.hp ? c.hp.current <= 0 : c.health === 'down';
          return (
            <li
              key={c.id}
              className={`${active ? 'active' : ''}${c.isMine ? ' mine' : ''}${c.isHidden ? ' hidden' : ''}${zero ? ' down' : ''}`}
              aria-current={active ? 'true' : undefined}
            >
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                title={
                  active ? `${c.name}: open the turn panel` : `${c.name}: open the combat tracker`
                }
              >
                <span className="to-init">{c.initiative ?? '–'}</span>
                <span className="to-name" title={c.name}>
                  {zero ? (
                    <>
                      <Icon name={c.deathSaves && c.deathSaves.failures < 3 ? 'x' : 'skull'} />{' '}
                    </>
                  ) : (
                    ''
                  )}
                  <span className="name-text">{c.name}</span>
                  {c.hp && (
                    <span
                      className={`to-hpnum${pct !== null && pct <= 25 ? ' low' : pct !== null && pct <= 50 ? ' mid' : ''}`}
                    >
                      {' '}
                      {c.hp.current}/{c.hp.max}
                    </span>
                  )}
                </span>
                {c.conditions.length > 0 && (
                  <span className="to-cond" aria-label={c.conditions.join(', ')}>
                    {c.conditions.slice(0, 3).map((x) => (
                      <Icon key={x} name={conditionInfo(x).icon} />
                    ))}
                  </span>
                )}
                {pct !== null ? null : c.health ? (
                  <span className={`to-band health-${c.health}`} aria-label={c.health} />
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
