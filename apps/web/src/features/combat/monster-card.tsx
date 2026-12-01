'use client';

import { conditionalDamageLabel, monsterActions, type MonsterDef } from '@vtt/game-engine';

/**
 * A monster's SRD 5.2.1 stat block as a card (owner request 2026-11-18: hover the name in the
 * turn panel). DM only: it is shown on the DM's own panel during a monster's turn.
 */
const ABBR = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const mod = (n: number | undefined) => Math.floor(((n ?? 10) - 10) / 2);
const actionName = (line: string) => {
  const dot = line.indexOf('. ');
  return dot > 0 && dot < 60 ? line.slice(0, dot) : line.slice(0, 40);
};

export function MonsterCard({
  m,
  name,
  hp,
}: {
  m: MonsterDef;
  /** Its name in this fight (it may have been renamed). */
  name: string;
  hp: { current: number; max: number } | null;
}) {
  const actions = monsterActions(m).filter((a) => a.section === 'action' || a.section === 'bonus');
  return (
    <div className="char-card monster-card" role="tooltip">
      <header className="char-card-head monster-card-head">
        <div>
          <strong>{name}</strong>
          <div className="small muted">
            {name !== m.name ? `${m.name} · ` : ''}CR {m.cr} · {m.xp.toLocaleString()} XP
          </div>
        </div>
      </header>
      <div className="char-card-vitals">
        <span>
          <b>{m.ac}</b>
          <small>AC</small>
        </span>
        <span>
          <b>{hp ? `${hp.current}/${hp.max}` : m.hp}</b>
          <small>HP</small>
        </span>
        <span>
          <b className="monster-speed">{m.speed.split(',')[0]}</b>
          <small>Speed</small>
        </span>
      </div>
      <div className="char-card-abilities">
        {ABBR.map((a) => (
          <span key={a}>
            <small>{a.toUpperCase()}</small>
            <b>{signed(mod(m.abilities[a]))}</b>
            <small className="muted">{m.abilities[a] ?? '–'}</small>
          </span>
        ))}
      </div>
      {(m.resistances.length > 0 || m.immunities.length > 0 || m.vulnerabilities.length > 0) && (
        <p className="small char-card-line">
          {m.immunities.length > 0 && (
            <>
              <strong>Immune</strong> {m.immunities.join(', ')}{' '}
            </>
          )}
          {m.resistances.length > 0 && (
            <>
              <strong>Resists</strong> {m.resistances.join(', ')}{' '}
            </>
          )}
          {m.vulnerabilities.length > 0 && (
            <>
              <strong>Vulnerable</strong> {m.vulnerabilities.join(', ')}
            </>
          )}
        </p>
      )}
      {m.traits.length > 0 && (
        <p className="small char-card-line">
          <strong>Traits</strong> {m.traits.map(actionName).join(' · ')}
        </p>
      )}
      <ul className="monster-card-actions">
        {actions.map((a) => (
          <li key={a.name}>
            <strong>{a.name}</strong>
            {a.section === 'bonus' && <span className="muted"> (bonus)</span>}{' '}
            <span className="muted small">
              {a.toHit !== null
                ? `${signed(a.toHit)} to hit`
                : a.save
                  ? `DC ${a.save.dc} ${a.save.ability}`
                  : ''}
              {a.damage.length
                ? ` · ${a.damage.map((d) => `${d.dice} ${d.type}`).join(' + ')}`
                : ''}
              {conditionalDamageLabel(a)}
            </span>
          </li>
        ))}
      </ul>
      {m.legendaryActions.length > 0 && (
        <p className="small char-card-line">
          <strong>Legendary</strong>{' '}
          {m.legendaryActions
            .filter((l) => !l.startsWith('Legendary Action Uses'))
            .map(actionName)
            .join(' · ')}
        </p>
      )}
    </div>
  );
}
