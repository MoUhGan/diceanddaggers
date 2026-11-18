'use client';

import {
  ABILITIES,
  checkBuild,
  deriveSheet,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
} from '@vtt/game-engine';
import type { CharacterSummary, HealthBand } from '@vtt/shared';
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CharacterPortrait } from './character-portrait';

/**
 * A read-only cheat sheet for the party hover (owner request 2026-11-18): what others at the
 * table may see of a character. Health is a band, never numbers; no notes or backstory.
 */
export type CardCharacter = {
  name: string;
  playedBy: string;
  classLabel: string | null;
  portraitAssetId: string | null;
  healthBand: HealthBand;
  stats: CharacterSummary['stats'];
};

const ABBR: Record<string, string> = {
  str: 'STR',
  dex: 'DEX',
  con: 'CON',
  int: 'INT',
  wis: 'WIS',
  cha: 'CHA',
};
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const HEALTH = { healthy: 'Healthy', wounded: 'Wounded', down: 'Down' } as const;

export function CharacterCard({ campaignId, c }: { campaignId: string; c: CardCharacter }) {
  const d: DerivedSheet | null = useMemo(() => {
    const b = c.stats.build as CharacterBuild | null;
    if (!b) return null;
    try {
      const problems = checkBuild(b).filter(
        (p) => !['cantrips', 'spells', 'spellbook', 'magicInitiate'].includes(p.field),
      );
      return problems.length ? null : deriveSheet(b, c.stats.levels as LevelEntry[]);
    } catch {
      return null;
    }
  }, [c.stats]);

  const score = (a: (typeof ABILITIES)[number]) => d?.scores[a] ?? c.stats.abilityScores[a] ?? null;
  const mod = (n: number | null) => (n === null ? '–' : signed(Math.floor((n - 10) / 2)));
  const ac = d?.armorClass ?? c.stats.armorClass;
  const speed = d?.speed ?? c.stats.speed.walk;
  const level = d?.level ?? c.stats.level;

  return (
    <div className="char-card" role="tooltip">
      <header className="char-card-head">
        <CharacterPortrait
          campaignId={campaignId}
          portraitAssetId={c.portraitAssetId}
          classLabel={c.classLabel}
          size={64}
          name={c.name}
        />
        <div>
          <strong>{c.name}</strong>
          <div className="small muted">
            {[d?.speciesLabel ?? c.stats.speciesLabel, d?.classLabel ?? c.classLabel]
              .filter(Boolean)
              .join(' ')}
            {level ? ` · Level ${level}` : ''}
          </div>
          <div className="small muted">Played by {c.playedBy}</div>
        </div>
        <span className={`health-band band-${c.healthBand}`}>{HEALTH[c.healthBand]}</span>
      </header>

      <div className="char-card-vitals">
        <span>
          <b>{ac ?? '–'}</b>
          <small>AC</small>
        </span>
        <span>
          <b>{d ? signed(d.initiative) : mod(score('dex'))}</b>
          <small>Init</small>
        </span>
        <span>
          <b>{speed ?? '–'}</b>
          <small>Speed</small>
        </span>
        {d && (
          <span>
            <b>{d.passivePerception}</b>
            <small>Passive</small>
          </span>
        )}
        {d && (
          <span>
            <b>{signed(d.proficiencyBonus)}</b>
            <small>Prof</small>
          </span>
        )}
      </div>

      <div className="char-card-abilities">
        {ABILITIES.map((a) => (
          <span key={a}>
            <small>{ABBR[a]}</small>
            <b>{mod(score(a))}</b>
            <small className="muted">{score(a) ?? '–'}</small>
          </span>
        ))}
      </div>

      {d ? (
        <>
          <p className="small char-card-line">
            <strong>Saves</strong>{' '}
            {d.saves.map((s) => (
              <span key={s.ability} className={s.proficient ? 'prof' : 'muted'}>
                {ABBR[s.ability]} {signed(s.bonus)}{' '}
              </span>
            ))}
          </p>
          <p className="small char-card-line">
            <strong>Skills</strong>{' '}
            {d.skills
              .filter((s) => s.proficient)
              .map((s) => `${s.name} ${signed(s.bonus)}`)
              .join(' · ') || 'none'}
          </p>
          {d.darkvision > 0 && <p className="small muted">Darkvision {d.darkvision} ft</p>}
        </>
      ) : (
        <p className="small muted">Filled in by hand: saves and skills are not worked out.</p>
      )}
    </div>
  );
}

/**
 * The name that shows the card on hover / keyboard focus. The card is drawn on the page's
 * top layer (a portal with fixed position), so scrolling side panels cannot clip or cover it.
 */
export function CharacterHover({
  campaignId,
  c,
  children,
}: {
  campaignId: string;
  c: CardCharacter;
  children: ReactNode;
}) {
  return (
    <HoverCard
      label={`${c.name}, played by ${c.playedBy}`}
      card={<CharacterCard campaignId={campaignId} c={c} />}
    >
      {children}
    </HoverCard>
  );
}

/**
 * Anything that shows a card on hover / keyboard focus. The card is drawn on the page's top
 * layer (a portal with fixed position), so scrolling panels cannot clip or cover it; it opens
 * upwards when the name is low on the screen.
 */
export function HoverCard({
  label,
  card,
  width = 320,
  children,
}: {
  label: string;
  card: ReactNode;
  width?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(width, window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left - 40, window.innerWidth - w - 8));
    setPos(
      r.bottom > window.innerHeight * 0.55
        ? { left, width: w, bottom: window.innerHeight - r.top + 6, maxHeight: r.top - 14 }
        : { left, width: w, top: r.bottom + 6, maxHeight: window.innerHeight - r.bottom - 14 },
    );
  };
  const hide = () => setPos(null);
  return (
    <span
      ref={ref}
      className="party-who"
      tabIndex={0}
      aria-label={label}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {pos &&
        createPortal(
          <div className="char-card-float" style={pos}>
            {card}
          </div>,
          document.body,
        )}
    </span>
  );
}
