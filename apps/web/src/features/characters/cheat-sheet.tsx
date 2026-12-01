'use client';

import { Icon } from '../ui/icon';
import {
  ABILITIES,
  ABILITY_NAMES,
  checkBuild,
  critDamage,
  deriveSheet,
  setHomebrew,
  spellTargeting,
  weaponTargeting,
  type CharacterBuild,
  type DerivedSheet,
  type HomebrewContent,
  type LevelEntry,
} from '@vtt/game-engine';
import {
  CharacterListResponse,
  HomebrewResponse,
  TOKEN_COLORS,
  type TokenColor,
  type CharacterSheet,
  type RollEntry,
  type RollMode,
} from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { callGameApi } from '../../lib/game-api';
import { CharacterPortrait } from './character-portrait';
import { ResourcesPanel } from './resources-panel';
import { SheetModal } from './sheet-modal';
import { registerFollowUp } from '../dice/follow-ups';
import type { OnAim } from '../map/aim';
import { CHARACTERS_CHANGED } from '../map/token-portraits';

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
  roll,
  rolls = [],
  rollInitiative,
  onAim,
}: {
  /** Aim an attack or spell on the map (range, area, direction). */
  onAim?: OnAim | undefined;
  campaignId: string;
  refreshKey?: unknown;
  /** Send a roll to the server dice roller (the table's live command). */
  roll?: ((expression: string, reason: string, mode: RollMode) => Promise<boolean>) | undefined;
  /** The live roll log, to show this character's latest roll. */
  rolls?: readonly RollEntry[];
  /** In combat: roll initiative into the turn order instead of a plain roll. */
  rollInitiative?: (() => void) | undefined;
}) {
  const [edge, setEdge] = useState<'normal' | 'adv' | 'dis'>('normal');
  const [secret, setSecret] = useState(false);
  const [crit, setCrit] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [sheet, setSheet] = useState<CharacterSheet | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  /** The full sheet as a pop-up over the table (owner request 2026-11-22). */
  const [full, setFull] = useState(false);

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
  const prefix = `${sheet.name}: `;
  const d20 = edge === 'adv' ? '2d20kh1' : edge === 'dis' ? '2d20kl1' : '1d20';
  const edgeText = edge === 'adv' ? ' (advantage)' : edge === 'dis' ? ' (disadvantage)' : '';
  const go = async (expression: string, what: string) => {
    if (!roll || rolling) return;
    setRolling(true);
    await roll(expression, `${prefix}${what}`, secret ? 'dm_only' : 'public');
    setRolling(false);
  };
  /** A d20 test with this bonus (check, save, attack, initiative). */
  const test = (bonus: number, what: string) =>
    void go(`${d20}${bonus ? signed(bonus) : ''}`, `${what}${edgeText}`);
  /** "2d6+3 Slashing" → roll the dice part. */
  const damage = (dmg: string, what: string) => {
    const dice = dmg.split(' ')[0] ?? '';
    if (/^[0-9d+-]+$/.test(dice))
      void go(crit ? critDamage(dice) : dice, `${what} damage${crit ? ' (critical)' : ''}`);
  };
  const can = !!roll;
  const last = rolls.find((r) => r.reason.startsWith(prefix)) ?? null;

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
        <span className="color-pick" role="radiogroup" aria-label="Token colour">
          {(Object.keys(TOKEN_COLORS) as TokenColor[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={sheet.tokenColor === k}
              aria-label={`${k} token`}
              title={`Token colour: ${k}`}
              className={`swatch${sheet.tokenColor === k ? ' on' : ''}`}
              style={{ background: `#${TOKEN_COLORS[k].toString(16).padStart(6, '0')}` }}
              onClick={() =>
                void callGameApi(
                  `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/color`,
                  {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ color: k }),
                  },
                )
                  .then(() => {
                    setSheet({ ...sheet, tokenColor: k });
                    window.dispatchEvent(new Event(CHARACTERS_CHANGED));
                  })
                  .catch(() => undefined)
              }
            />
          ))}
        </span>
        <button
          type="button"
          className="cheat-open small"
          title="Open your full character sheet here"
          aria-haspopup="dialog"
          onClick={() => setFull(true)}
        >
          <Icon name="scroll" /> My sheet
        </button>
      </header>
      {full && (
        <SheetModal
          sheet={sheet}
          campaignId={campaignId}
          onClose={() => setFull(false)}
          onSheet={(next) => setSheet(next)}
        />
      )}

      {can && (
        <div className="cheat-rollbar">
          <span className="seg" role="radiogroup" aria-label="Roll with">
            {(
              [
                ['normal', 'Normal'],
                ['adv', 'Adv'],
                ['dis', 'Dis'],
              ] as const
            ).map(([v, label]) => (
              <label
                key={v}
                title={v === 'adv' ? 'Advantage' : v === 'dis' ? 'Disadvantage' : 'Normal roll'}
              >
                <input
                  type="radio"
                  name="cheat-edge"
                  checked={edge === v}
                  onChange={() => setEdge(v)}
                />
                {label}
              </label>
            ))}
          </span>
          <label
            className={`crit-toggle${crit ? ' on' : ''}`}
            title="Critical hit: damage dice are rolled twice"
          >
            <input type="checkbox" checked={crit} onChange={(e) => setCrit(e.target.checked)} />{' '}
            Crit
          </label>
          <span className="seg" role="radiogroup" aria-label="Who sees it">
            <label>
              <input
                type="radio"
                name="cheat-vis"
                checked={!secret}
                onChange={() => setSecret(false)}
              />
              Everyone
            </label>
            <label>
              <input
                type="radio"
                name="cheat-vis"
                checked={secret}
                onChange={() => setSecret(true)}
              />
              DM only
            </label>
          </span>
        </div>
      )}
      {can && last && <CheatLastRoll roll={last} prefix={prefix} />}
      {can && <p className="cheat-hint small muted">Tap any number to roll it.</p>}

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
        <Stat
          label="Init"
          value={initiative !== null ? signed(initiative) : '—'}
          onRoll={
            rollInitiative ??
            (can && initiative !== null ? () => test(initiative, 'Initiative') : undefined)
          }
        />
        <Stat label="Speed" value={sheet.speed?.walk ?? d?.speed ?? '—'} />
        <Stat label="Passive" value={d?.passivePerception ?? '—'} title="Passive Perception" />
      </div>

      <div className="cheat-abilities">
        {ABILITIES.map((a) => {
          const s = scores[a];
          return (
            <RollCell
              key={a}
              title={`${ABILITY_NAMES[a]} ${s ?? '—'}${can && typeof s === 'number' ? ' — roll a check' : ''}`}
              onRoll={
                can && typeof s === 'number'
                  ? () => test(mod(s), `${ABILITY_NAMES[a]} check`)
                  : undefined
              }
            >
              <span className="stat-label">{ABBR[a]}</span>
              <strong>{typeof s === 'number' ? signed(mod(s)) : '—'}</strong>
              <span className="muted small">{s ?? '—'}</span>
            </RollCell>
          );
        })}
      </div>

      {d && d.attacks.length > 0 && (
        <ul className="cheat-attacks" aria-label="Attacks">
          {d.attacks.slice(0, 3).map((x) => (
            <li key={x.name}>
              <span>{x.name}</span>
              {can ? (
                <span className="cheat-attack-rolls">
                  {onAim && weaponTargeting(x.name) && (
                    <button
                      type="button"
                      className="aim-btn"
                      title={`Aim ${x.name} on the map`}
                      aria-label={`Aim ${x.name} on the map`}
                      onClick={() =>
                        onAim({
                          label: x.name,
                          actorId: sheet.id,
                          targeting: weaponTargeting(x.name) ?? { rangeFt: 5 },
                        })
                      }
                    >
                      <Icon name="crosshair" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="roll-btn hit"
                    disabled={rolling}
                    onClick={() => {
                      registerFollowUp(
                        `${prefix}${x.name} to hit${edgeText}`,
                        x.damage.split(' ')[0] ?? '',
                        `${prefix}${x.name} damage`,
                      );
                      test(x.bonus, `${x.name} to hit`);
                    }}
                  >
                    {signed(x.bonus)}
                  </button>
                  <button
                    type="button"
                    className="roll-btn dmg"
                    disabled={rolling}
                    onClick={() => damage(x.damage, x.name)}
                  >
                    {x.damage}
                  </button>
                </span>
              ) : (
                <span>
                  <strong>{signed(x.bonus)}</strong> <span className="muted">· {x.damage}</span>
                </span>
              )}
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

      <ResourcesPanel
        campaignId={campaignId}
        sheet={sheet}
        slotMax={d?.spellcasting?.slotsByLevel ?? []}
        hitDie={d ? Number(d.hitDie.split('d')[1]) || null : null}
        onSheet={(next) => setSheet(next)}
      />

      <button
        type="button"
        className="cheat-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? (
          <>
            Hide details <Icon name="chevron-up" />
          </>
        ) : (
          <>
            All attributes <Icon name="chevron-down" />
          </>
        )}
      </button>

      {open && (
        <div className="cheat-more">
          {d ? (
            <>
              <h4>Saving throws</h4>
              <ul className="cheat-grid">
                {d.saves.map((s) => (
                  <RollRow
                    key={s.ability}
                    className={s.proficient ? 'prof' : ''}
                    onRoll={
                      can ? () => test(s.bonus, `${ABILITY_NAMES[s.ability]} save`) : undefined
                    }
                  >
                    <span>{ABILITY_NAMES[s.ability]}</span>
                    <strong>{signed(s.bonus)}</strong>
                  </RollRow>
                ))}
              </ul>
              <h4>Skills</h4>
              <ul className="cheat-grid">
                {d.skills.map((s) => (
                  <RollRow
                    key={s.id}
                    className={s.expertise ? 'prof exp' : s.proficient ? 'prof' : ''}
                    onRoll={can ? () => test(s.bonus, `${s.name} check`) : undefined}
                  >
                    <span>
                      {s.name} <span className="muted small">{ABBR[s.ability]}</span>
                    </span>
                    <strong>{signed(s.bonus)}</strong>
                  </RollRow>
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
                    {[...d.spells.cantrips, ...d.spells.prepared, ...d.spells.arcanum].map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="spell-chip"
                        disabled={!onAim}
                        title={onAim ? `Aim ${s.name} on the map (${s.range})` : s.range}
                        onClick={() =>
                          onAim?.({
                            label: s.name,
                            actorId: sheet.id,
                            targeting: spellTargeting(s),
                          })
                        }
                      >
                        {onAim && (
                          <span aria-hidden="true">
                            <Icon name="crosshair" />{' '}
                          </span>
                        )}
                        {s.name}
                        <span className="muted"> {s.level === 0 ? 'cantrip' : `L${s.level}`}</span>
                      </button>
                    ))}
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

function Stat({
  label,
  value,
  title,
  onRoll,
}: {
  label: string;
  value: string | number;
  title?: string;
  onRoll?: (() => void) | undefined;
}) {
  return (
    <RollCell title={title ?? label} onRoll={onRoll}>
      <strong>{value}</strong>
      <span className="stat-label">{label}</span>
    </RollCell>
  );
}

/** A stat tile that rolls when clicked (a plain tile when there is nothing to roll). */
function RollCell({
  title,
  onRoll,
  children,
}: {
  title: string;
  onRoll?: (() => void) | undefined;
  children: ReactNode;
}) {
  if (!onRoll) return <div title={title}>{children}</div>;
  return (
    <button type="button" className="roll-cell" title={`${title} — click to roll`} onClick={onRoll}>
      {children}
    </button>
  );
}

/** A save/skill line that rolls when clicked. */
function RollRow({
  className,
  onRoll,
  children,
}: {
  className: string;
  onRoll?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <li className={className}>
      {onRoll ? (
        <button type="button" className="roll-row" onClick={onRoll}>
          {children}
        </button>
      ) : (
        children
      )}
    </li>
  );
}

function CheatLastRoll({ roll, prefix }: { roll: RollEntry; prefix: string }) {
  const first = roll.terms.find((t) => t.kind === 'dice');
  const kept = first?.kind === 'dice' ? first.faces[first.kept[0] ?? 0] : undefined;
  const d20 = first?.kind === 'dice' && first.sides === 20;
  const crit = d20 && kept === 20;
  const fumble = d20 && kept === 1;
  return (
    <div className={`last-roll${crit ? ' crit' : ''}${fumble ? ' fumble' : ''}`} aria-live="polite">
      <span className="last-roll-total">{roll.total}</span>
      <span className="small">
        {roll.reason.startsWith(prefix) ? roll.reason.slice(prefix.length) : roll.reason}
        <span className="muted">
          {' '}
          · {roll.expression}
          {roll.rollMode === 'dm_only' ? ' · DM only' : ''}
          {crit ? ' · natural 20!' : fumble ? ' · natural 1' : ''}
        </span>
      </span>
    </div>
  );
}
