'use client';

import { Icon } from '../ui/icon';
import {
  checkBuild,
  deriveSheet,
  monsterForCombatant,
  spellEffect,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
} from '@vtt/game-engine';
import type { CharacterSheet } from '@vtt/shared';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { MonsterCard } from '../combat/monster-card';

/**
 * DM: hovering a token on the map shows what it can do (owner request 2026-11-26): a
 * monster's stat block with its attacks, or a character's attacks and spells. The card
 * follows the mouse and never takes clicks, so selecting and dragging work as before.
 */
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

function derive(sheet: CharacterSheet): DerivedSheet | null {
  const b = sheet.build as CharacterBuild | null;
  if (!b) return null;
  try {
    const problems = checkBuild(b).filter(
      (p) => !['cantrips', 'spells', 'spellbook', 'magicInitiate'].includes(p.field),
    );
    return problems.length ? null : deriveSheet(b, sheet.levels as LevelEntry[]);
  } catch {
    return null;
  }
}

function CharacterQuickCard({
  sheet,
  name,
  hp,
}: {
  sheet: CharacterSheet;
  name: string;
  hp: { current: number; max: number } | null;
}) {
  const d = useMemo(() => derive(sheet), [sheet]);
  const spells = d ? [...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum] : [];
  const slots = d?.spellcasting?.slotsByLevel ?? [];
  const hpNow = hp ?? { current: sheet.hpCurrent, max: sheet.hpMax };
  return (
    <div className="char-card monster-card" role="tooltip">
      <header className="char-card-head monster-card-head">
        <div>
          <strong>{name}</strong>
          <div className="small muted">
            {[d?.classLabel ?? sheet.classLabel, `Level ${d?.level ?? sheet.level ?? 1}`]
              .filter(Boolean)
              .join(' · ')}{' '}
            · {sheet.ownerDisplayName}
          </div>
        </div>
      </header>
      <div className="char-card-vitals">
        <span>
          <b>{d?.armorClass ?? sheet.armorClass ?? '–'}</b>
          <small>AC</small>
        </span>
        <span>
          <b>
            {hpNow.current}/{hpNow.max}
          </b>
          <small>HP</small>
        </span>
        <span>
          <b>{d?.speed ?? sheet.speed.walk ?? '–'}</b>
          <small>Speed</small>
        </span>
        {d && (
          <span>
            <b>{d.passivePerception}</b>
            <small>Passive</small>
          </span>
        )}
      </div>
      {!d ? (
        <p className="small muted">Filled in by hand: no attacks or spells worked out.</p>
      ) : (
        <>
          <ul className="monster-card-actions">
            {d.attacks.map((a) => (
              <li key={a.name}>
                <strong>
                  <Icon name="swords" /> {a.name}
                </strong>{' '}
                <span className="muted small">
                  {signed(a.bonus)} to hit · {a.damage}
                </span>
              </li>
            ))}
            {d.attacks.length === 0 && <li className="muted small">No weapon attacks</li>}
          </ul>
          {spells.length > 0 && (
            <>
              <p className="small char-card-line">
                <strong>Spells</strong>
                {slots.some((n) => n > 0) && (
                  <span className="muted">
                    {' '}
                    · slots{' '}
                    {slots
                      .map((n, i) =>
                        n > 0 ? `L${i + 1} ${n - (sheet.resources.slotsUsed[i] ?? 0)}/${n}` : null,
                      )
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                )}
              </p>
              <ul className="monster-card-actions">
                {spells.map((s) => {
                  const fx = spellEffect(s, d.level);
                  return (
                    <li key={s.id}>
                      <strong>
                        <Icon name="sparkle" /> {s.name}
                      </strong>{' '}
                      <span className="muted small">
                        {s.level === 0 ? 'cantrip' : `L${s.level}`}
                        {fx.damage
                          ? ` · ${fx.damage.dice} ${fx.damage.type}`
                          : fx.heal
                            ? ` · heals ${fx.heal.dice}`
                            : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

export type HoverInfo = {
  /** Its name on the map / in the fight ("Goblin B"). */
  name: string;
  /** A player character's sheet, if this token is one. */
  sheet: CharacterSheet | null;
  /** The SRD stat block name for a monster (falls back to its name). */
  statBlock: string | null;
  hp: { current: number; max: number } | null;
};

export function TokenHoverCard({ info }: { info: HoverInfo | null }) {
  // The mouse is tracked all the time: a hover starts on the very move that finds the token.
  const [at, setAt] = useState<{ x: number; y: number; held: boolean } | null>(null);
  useEffect(() => {
    let last: { x: number; y: number; held: boolean } | null = null;
    const track = (e: PointerEvent) => {
      // Out of the way while a button is held (dragging a token or drawing fog).
      last = { x: e.clientX, y: e.clientY, held: e.buttons !== 0 };
      setAt(last);
    };
    const down = () => last && setAt({ ...last, held: true });
    window.addEventListener('pointermove', track);
    window.addEventListener('pointerdown', down);
    return () => {
      window.removeEventListener('pointermove', track);
      window.removeEventListener('pointerdown', down);
    };
  }, []);
  if (!info || !at || at.held) return null;
  const monster = info.sheet ? null : monsterForCombatant(info.statBlock ?? info.name);
  const w = Math.min(300, window.innerWidth - 16);
  const left = at.x + 18 + w > window.innerWidth ? Math.max(8, at.x - 18 - w) : at.x + 18;
  const low = at.y > window.innerHeight * 0.55;
  const style = low
    ? { left, width: w, bottom: window.innerHeight - at.y + 12, maxHeight: at.y - 20 }
    : { left, width: w, top: at.y + 12, maxHeight: window.innerHeight - at.y - 20 };
  return createPortal(
    <div className="char-card-float token-hover-card" style={style} data-testid="token-hover-card">
      {info.sheet ? (
        <CharacterQuickCard sheet={info.sheet} name={info.name} hp={info.hp} />
      ) : monster ? (
        <MonsterCard m={monster} name={info.name} hp={info.hp} />
      ) : (
        <div className="char-card monster-card" role="tooltip">
          <strong>{info.name || 'Unnamed token'}</strong>
          {info.hp && (
            <div className="small">
              HP {info.hp.current}/{info.hp.max}
            </div>
          )}
          <p className="small muted">
            No stat block: its name does not match a creature in the rules.
          </p>
        </div>
      )}
    </div>,
    document.body,
  );
}
