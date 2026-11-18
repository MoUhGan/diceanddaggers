'use client';

import {
  ABILITIES,
  ABILITY_NAMES,
  checkBuild,
  deriveSheet,
  setHomebrew,
  type CharacterBuild,
  type DerivedSheet,
  type HomebrewContent,
  type LevelEntry,
} from '@vtt/game-engine';
import { CharacterListResponse, HomebrewResponse, type CharacterSheet } from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { CharacterPortrait } from './character-portrait';

/**
 * The player's character cheat sheet on the table (owner request 2026-11-18): the numbers
 * they need every turn up top (HP, AC, initiative, speed, passive Perception, ability
 * modifiers, attacks, spell DC), and everything else one click away (saves, skills,
 * features, spells, languages, gear). Builder-made characters are worked out by the same
 * rules engine as the builder; hand-filled sheets show what is on the sheet.
 * Only the viewer's OWN character is loaded (the server sends full sheets only to owners).
 */

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const mod = (score: number) => Math.floor((score - 10) / 2);
const ABBR = { str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' } as const;

export function CheatSheet({
  campaignId,
  /** Changes whenever something might have moved the numbers (e.g. the combat version). */
  refreshKey,
}: {
  campaignId: string;
  refreshKey?: unknown;
}) {
  const [sheet, setSheet] = useState<CharacterSheet | null | undefined>(undefined);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;
    Promise.all([
      callGameApi(`${base}/actors?kind=pc`),
      callGameApi(`${base}/homebrew`).catch(() => null),
    ])
      .then(([actors, hb]) => {
        if (!live) return;
        if (hb) setHomebrew(HomebrewResponse.parse(hb.json).data.homebrew as HomebrewContent);
        const mine = CharacterListResponse.parse(actors.json)
          .data.flatMap((e) => (e.view === 'full' ? [e.sheet] : []))
          .filter((s) => s.isSelected && s.status !== 'retired');
        setSheet(mine[0] ?? null);
      })
      .catch(() => {
        if (live) setSheet(null);
      });
    return () => {
      live = false;
    };
  }, [campaignId, refreshKey]);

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

  if (sheet === undefined) return null;
  if (sheet === null) {
    return (
      <section className="cheat-sheet empty" aria-label="Your character">
        <p className="muted small">
          Choose the character you play on the{' '}
          <Link href={`/campaigns/${campaignId}/characters`}>Characters</Link> page to see its cheat
          sheet here.
        </p>
      </section>
    );
  }

  const scores = d?.scores ?? sheet.abilityScores;
  const hpPct =
    sheet.hpMax > 0 ? Math.max(0, Math.min(100, (sheet.hpCurrent / sheet.hpMax) * 100)) : 0;
  const level = sheet.level ?? d?.level ?? null;
  const classLine =
    [d?.speciesLabel, sheet.classLabel ?? d?.classLabel, level ? `Level ${level}` : null]
      .filter(Boolean)
      .join(' · ') || 'Character';
  const initiative = d?.initiative ?? (typeof scores.dex === 'number' ? mod(scores.dex) : null);

  return (
    <section className="cheat-sheet" aria-labelledby="cheat-name">
      <header className="cheat-head">
        <CharacterPortrait
          campaignId={campaignId}
          portraitAssetId={sheet.portraitAssetId}
          classLabel={sheet.classLabel ?? d?.classLabel}
          size={64}
          name={sheet.name}
        />
        <div className="cheat-id">
          <strong id="cheat-name">{sheet.name}</strong>
          <span className="muted small">{classLine}</span>
        </div>
        <Link
          className="cheat-open small"
          href={`/campaigns/${campaignId}/characters/${sheet.id}`}
          title="Open the full character sheet"
        >
          Sheet ↗
        </Link>
      </header>

      <div className="cheat-hp" title="Hit points">
        <div className="cheat-hp-row">
          <span className="stat-label">HP</span>
          <strong>
            {sheet.hpCurrent}
            <span className="muted"> / {sheet.hpMax}</span>
          </strong>
          {sheet.tempHp > 0 && <span className="chip">+{sheet.tempHp} temp</span>}
        </div>
        <span className="cheat-hp-bar" aria-hidden="true">
          <span
            style={{ width: `${hpPct}%` }}
            className={hpPct <= 25 ? 'low' : hpPct <= 50 ? 'mid' : ''}
          />
        </span>
      </div>

      <div className="cheat-stats">
        <Stat label="AC" value={sheet.armorClass ?? d?.armorClass ?? '—'} />
        <Stat label="Init" value={initiative !== null ? signed(initiative) : '—'} />
        <Stat label="Speed" value={sheet.speed?.walk ?? d?.speed ?? '—'} />
        <Stat label="Passive" value={d?.passivePerception ?? '—'} title="Passive Perception" />
      </div>

      <div className="cheat-abilities">
        {ABILITIES.map((a) => {
          const s = scores[a];
          return (
            <div key={a} title={`${ABILITY_NAMES[a]} ${s ?? '—'}`}>
              <span className="stat-label">{ABBR[a]}</span>
              <strong>{typeof s === 'number' ? signed(mod(s)) : '—'}</strong>
              <span className="muted small">{s ?? '—'}</span>
            </div>
          );
        })}
      </div>

      {d && d.attacks.length > 0 && (
        <ul className="cheat-attacks" aria-label="Attacks">
          {d.attacks.slice(0, 3).map((x) => (
            <li key={x.name}>
              <span>{x.name}</span>
              <span>
                <strong>{signed(x.bonus)}</strong> <span className="muted">· {x.damage}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {d?.spellcasting && (
        <p className="cheat-spell small">
          <strong>Spells</strong> save DC {d.spellcasting.saveDc} · attack{' '}
          {signed(d.spellcasting.attackBonus)} ·{' '}
          {d.spellcasting.slotsByLevel
            .map((n, i) => (n ? `${n}×L${i + 1}` : null))
            .filter(Boolean)
            .join(' ')}{' '}
          slots
        </p>
      )}

      <button
        type="button"
        className="cheat-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? 'Hide details ▲' : 'All attributes ▼'}
      </button>

      {open && (
        <div className="cheat-more">
          {d ? (
            <>
              <h4>Saving throws</h4>
              <ul className="cheat-grid">
                {d.saves.map((s) => (
                  <li key={s.ability} className={s.proficient ? 'prof' : ''}>
                    <span>{ABILITY_NAMES[s.ability]}</span>
                    <strong>{signed(s.bonus)}</strong>
                  </li>
                ))}
              </ul>
              <h4>Skills</h4>
              <ul className="cheat-grid">
                {d.skills.map((s) => (
                  <li key={s.id} className={s.expertise ? 'prof exp' : s.proficient ? 'prof' : ''}>
                    <span>
                      {s.name} <span className="muted small">{ABBR[s.ability]}</span>
                    </span>
                    <strong>{signed(s.bonus)}</strong>
                  </li>
                ))}
              </ul>
              <p className="small muted">
                Proficiency bonus {signed(d.proficiencyBonus)} · Hit dice {d.hitDie}
                {d.darkvision ? ` · Darkvision ${d.darkvision} ft` : ''}
              </p>
              {d.features.length > 0 && (
                <>
                  <h4>Features</h4>
                  <ul className="cheat-features">
                    {d.features.map((f) => (
                      <li key={f.name}>
                        <details>
                          <summary>{f.name}</summary>
                          <p className="small">{f.summary}</p>
                        </details>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {(d.spells.cantrips.length > 0 || d.spells.prepared.length > 0) && (
                <>
                  <h4>Spells</h4>
                  <p className="small">
                    {[...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum]
                      .map((s) =>
                        s.level === 0 ? `${s.name} (cantrip)` : `${s.name} (L${s.level})`,
                      )
                      .join(' · ')}
                  </p>
                </>
              )}
              <h4>Proficiencies</h4>
              <p className="small">
                Armor: {d.armorTraining || 'none'} · Weapons: {d.weaponProficiencies}
                {d.tools.length ? ` · Tools: ${d.tools.join(', ')}` : ''}
              </p>
              <p className="small">Languages: {d.languages.join(', ')}</p>
              {d.equipment.length > 0 && (
                <p className="small">
                  Gear: {d.equipment.join(', ')}
                  {d.gold ? ` · ${d.gold} GP` : ''}
                </p>
              )}
            </>
          ) : (
            <>
              <h4>Ability scores</h4>
              <ul className="cheat-grid">
                {ABILITIES.map((a) => (
                  <li key={a}>
                    <span>{ABILITY_NAMES[a]}</span>
                    <strong>{scores[a] ?? '—'}</strong>
                  </li>
                ))}
              </ul>
              <p className="small muted">
                This sheet was filled in by hand. Build it with the character builder to get saves,
                skills, attacks and spells worked out here.
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, title }: { label: string; value: string | number; title?: string }) {
  return (
    <div title={title ?? label}>
      <strong>{value}</strong>
      <span className="stat-label">{label}</span>
    </div>
  );
}
