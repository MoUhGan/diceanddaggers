'use client';

import { Icon } from '../ui/icon';
import {
  ABILITIES,
  ABILITY_NAMES,
  checkBuild,
  deriveSheet,
  SKILLS,
  type Ability,
  type CharacterBuild,
  type DerivedSheet,
  type LevelEntry,
  type SpellDef,
} from '@vtt/game-engine';
import type { CharacterSheet } from '@vtt/shared';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BackpackPanel, prefetchBackpack } from './backpack-panel';
import { ChangeSpells } from './change-spells';
import { CharacterPortrait } from './character-portrait';
import { ResourcesPanel } from './resources-panel';
import { SpellText } from './spell-text';
import { WishPicker } from './wish-picker';

/**
 * The character sheet (owner request 2026-11-22), laid out after the 2024 paper sheet the
 * owner supplied (our own look; no art or text copied): a header band (who, AC, HP, hit
 * dice), a strip of quick numbers, the six abilities each holding its save and skills, and
 * the rest in tabs (Actions, Spells, Backpack, Features, About, plus any extra tabs).
 * Builder-made characters are worked out by the rules engine; hand-filled sheets show what
 * is on the sheet.
 */

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const modOf = (score: number | null | undefined) => Math.floor(((score ?? 10) - 10) / 2);
const ABBR: Record<Ability, string> = {
  str: 'STR',
  dex: 'DEX',
  con: 'CON',
  int: 'INT',
  wis: 'WIS',
  cha: 'CHA',
};
const SPELL_FIELDS = ['cantrips', 'spells', 'spellbook', 'magicInitiate'];

/** The rules engine's view of a builder-made character, or null. */
export function useDerived(sheet: CharacterSheet): DerivedSheet | null {
  return useMemo(() => {
    const b = sheet.build as CharacterBuild | null;
    if (!b) return null;
    try {
      const problems = checkBuild(b).filter((p) => !SPELL_FIELDS.includes(p.field));
      return problems.length ? null : deriveSheet(b, sheet.levels as LevelEntry[]);
    } catch {
      return null;
    }
  }, [sheet]);
}

export type SheetTab = { id: string; icon: string; label: string; content: ReactNode };

export function SheetView({
  sheet,
  campaignId,
  canEdit,
  badges,
  portraitAction,
  extraTabs = [],
  onSheet,
  startTab,
  wishMode = 'read',
}: {
  /** Magic item wishes: the owner edits them, the DM marks them (owner request 2026-11-22). */
  wishMode?: 'owner' | 'dm' | 'read';
  sheet: CharacterSheet;
  campaignId: string;
  /** The owner or the DM side: may change the backpack, slots and rests. */
  canEdit: boolean;
  /** Status chips etc. under the name. */
  badges?: ReactNode;
  /** Under the portrait (e.g. upload a picture). */
  portraitAction?: ReactNode;
  /** Tabs after the standard ones (e.g. ✏️ Edit). */
  extraTabs?: SheetTab[];
  /** A newer copy of the sheet (after a rest or a spent slot). */
  onSheet?: (s: CharacterSheet) => void;
  startTab?: string | undefined;
}) {
  const d = useDerived(sheet);
  // The backpack is the one tab with its own data: fetch it now so it opens instantly.
  useEffect(() => {
    prefetchBackpack(campaignId, sheet.id);
  }, [campaignId, sheet.id]);
  const scores: Record<Ability, number> = Object.fromEntries(
    ABILITIES.map((a) => [a, d?.scores[a] ?? sheet.abilityScores[a] ?? 10]),
  ) as Record<Ability, number>;
  const mods = Object.fromEntries(ABILITIES.map((a) => [a, modOf(scores[a])])) as Record<
    Ability,
    number
  >;
  const pb = d?.proficiencyBonus ?? Math.floor(((sheet.level ?? 1) - 1) / 4) + 2;
  const level = d?.level ?? sheet.level ?? 1;
  const speed = d?.speed ?? sheet.speed.walk ?? null;
  const perception = d?.passivePerception ?? 10 + mods.wis;
  const hitDie = d ? Number(d.hitDie.split('d')[1]) || null : null;
  const hasSpells =
    !!d &&
    (!!d.spellcasting ||
      d.spells.cantrips.length + d.spells.prepared.length + d.spells.spellbook.length > 0 ||
      !!d.spells.magicInitiate);

  const tabs: SheetTab[] = [
    {
      id: 'actions',
      icon: 'swords',
      label: 'Actions',
      content: (
        <ActionsTab
          d={d}
          sheet={sheet}
          campaignId={campaignId}
          canEdit={canEdit}
          hitDie={hitDie}
          onSheet={onSheet}
        />
      ),
    },
    ...(hasSpells && d
      ? [
          {
            id: 'spells',
            icon: 'sparkles',
            label: 'Spells',
            content: (
              <SpellsTab
                d={d}
                sheet={sheet}
                campaignId={campaignId}
                canEdit={canEdit}
                onSheet={onSheet}
              />
            ),
          },
        ]
      : []),
    {
      id: 'backpack',
      icon: 'backpack',
      label: 'Backpack',
      content: (
        <BackpackPanel
          campaignId={campaignId}
          actorId={sheet.id}
          canEdit={canEdit}
          manage={wishMode === 'dm'}
        />
      ),
    },
    { id: 'features', icon: 'dna', label: 'Features', content: <FeaturesTab d={d} /> },
    {
      id: 'about',
      icon: 'scroll',
      label: 'About',
      content: <AboutTab d={d} sheet={sheet} wishMode={wishMode} />,
    },
    ...extraTabs,
  ];
  const [tab, setTab] = useState(
    startTab && tabs.some((t) => t.id === startTab) ? startTab : 'actions',
  );
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];

  return (
    <div className="sheet" data-testid="sheet-view">
      {/* ---- Header band ---- */}
      <header className="sheet-band">
        <div className="sheet-who">
          <div className="sheet-who-photo">
            <CharacterPortrait
              campaignId={sheet.campaignId}
              portraitAssetId={sheet.portraitAssetId}
              classLabel={d?.classLabel ?? sheet.classLabel}
              size={128}
              name={sheet.name}
            />
            {portraitAction}
          </div>
          <div className="sheet-who-body">
            <h1 className="sheet-name" data-testid="character-name">
              {sheet.name}
            </h1>
            <dl className="sheet-who-grid">
              <div>
                <dt>Class</dt>
                <dd>{d?.classLabel ?? sheet.classLabel ?? '—'}</dd>
              </div>
              <div>
                <dt>Subclass</dt>
                <dd>{d?.subclassLabel ?? '—'}</dd>
              </div>
              <div>
                <dt>Species</dt>
                <dd>{d?.speciesLabel ?? sheet.speciesLabel ?? '—'}</dd>
              </div>
              <div>
                <dt>Background</dt>
                <dd>{d?.backgroundLabel ?? sheet.backgroundLabel ?? '—'}</dd>
              </div>
            </dl>
            {badges}
          </div>
          <div className="sheet-level" title="Level">
            <span className="sheet-level-n">{level}</span>
            <span className="sheet-level-l">Level</span>
          </div>
        </div>

        <div className="sheet-ac" title={d?.armorClassNote ?? 'Armor Class'}>
          <span className="sheet-ac-n">{sheet.armorClass ?? d?.armorClass ?? '—'}</span>
          <span className="sheet-ac-l">Armor Class</span>
        </div>

        <div className="sheet-hp" aria-label="Hit points">
          <h2 className="sheet-mini-title">Hit points</h2>
          <div className="sheet-hp-grid">
            <div className="sheet-hp-current">
              <span className="sheet-big">{sheet.hpCurrent}</span>
              <span className="sheet-cap">Current</span>
            </div>
            <div>
              <span className="sheet-mid">{sheet.tempHp}</span>
              <span className="sheet-cap">Temp</span>
            </div>
            <div>
              <span className="sheet-mid">{sheet.hpMax}</span>
              <span className="sheet-cap">Max</span>
            </div>
          </div>
          <div
            className="hp-bar"
            aria-hidden="true"
            style={{
              ['--hp' as string]: `${Math.max(0, Math.min(100, (sheet.hpCurrent / Math.max(1, sheet.hpMax)) * 100))}%`,
            }}
          />
        </div>

        <div className="sheet-hd" aria-label="Hit dice">
          <h2 className="sheet-mini-title">Hit dice</h2>
          <span className="sheet-mid">
            {Math.max(0, level - sheet.resources.hitDiceUsed)}
            <small> / {level}</small>
          </span>
          <span className="sheet-cap">{d?.hitDie ?? 'left'}</span>
        </div>
      </header>

      {/* ---- Quick numbers ---- */}
      <ul className="sheet-strip" aria-label="Quick numbers">
        <Quick label="Proficiency" value={signed(pb)} />
        <Quick label="Initiative" value={signed(d?.initiative ?? mods.dex)} />
        <Quick label="Speed" value={speed !== null ? `${speed} ft` : '—'} />
        <Quick label="Size" value={cap(d?.size ?? sheet.size ?? '—')} />
        <Quick label="Passive Perception" value={String(perception)} />
        {d?.darkvision ? <Quick label="Darkvision" value={`${d.darkvision} ft`} /> : null}
      </ul>

      <div className="sheet-body">
        {/* ---- Abilities, each with its save and skills ---- */}
        <div className="sheet-abilities" aria-label="Abilities">
          {ABILITIES.map((a) => {
            const save = d?.saves.find((s) => s.ability === a);
            const skills = SKILLS.filter((s) => s.ability === a).map((s) => {
              const ds = d?.skills.find((x) => x.id === s.id);
              return {
                id: s.id,
                name: s.name,
                bonus: ds?.bonus ?? mods[a],
                mark: ds?.expertise ? 'expert' : ds?.proficient ? 'prof' : 'none',
              };
            });
            return (
              <section key={a} className="ability-card" aria-label={ABILITY_NAMES[a]}>
                <h3>{ABILITY_NAMES[a]}</h3>
                <div className="ability-dial">
                  <span className="ability-mod">{signed(mods[a])}</span>
                  <span className="ability-score" title="Score">
                    {scores[a]}
                  </span>
                </div>
                <ul className="ability-rows">
                  <li className="ability-save">
                    <Mark kind={save?.proficient ? 'prof' : 'none'} />
                    <span className="ability-row-bonus">{signed(save?.bonus ?? mods[a])}</span>
                    Saving throw
                  </li>
                  {skills.map((s) => (
                    <li key={s.id}>
                      <Mark kind={s.mark as 'expert' | 'prof' | 'none'} />
                      <span className="ability-row-bonus">{signed(s.bonus)}</span>
                      {s.name}
                    </li>
                  ))}
                </ul>
                <span className="sr-only">{ABBR[a]}</span>
              </section>
            );
          })}
          <p className="sheet-legend small muted">
            <Mark kind="prof" /> proficient · <Mark kind="expert" /> expertise
          </p>
        </div>

        {/* ---- Tabs ---- */}
        <div className="sheet-tabs-wrap">
          <div className="sheet-tabs" role="tablist" aria-label="Sheet sections">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`sheet-tab-${t.id}`}
                aria-selected={t.id === current?.id}
                aria-controls={`sheet-panel-${t.id}`}
                className="sheet-tab"
                onClick={() => setTab(t.id)}
              >
                <span aria-hidden="true">
                  <Icon name={t.icon} />
                </span>{' '}
                {t.label}
              </button>
            ))}
          </div>
          {current && (
            <div
              role="tabpanel"
              id={`sheet-panel-${current.id}`}
              aria-labelledby={`sheet-tab-${current.id}`}
              className="sheet-panel"
            >
              {current.content}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Quick({ label, value }: { label: string; value: string }) {
  return (
    <li className="sheet-quick">
      <span className="sheet-quick-v">{value}</span>
      <span className="sheet-quick-l">{label}</span>
    </li>
  );
}

function Mark({ kind }: { kind: 'expert' | 'prof' | 'none' }) {
  return (
    <span
      className={`prof-mark prof-${kind}`}
      aria-label={kind === 'expert' ? 'Expertise' : kind === 'prof' ? 'Proficient' : undefined}
      aria-hidden={kind === 'none' ? true : undefined}
    />
  );
}

function ActionsTab({
  d,
  sheet,
  campaignId,
  canEdit,
  hitDie,
  onSheet,
}: {
  d: DerivedSheet | null;
  sheet: CharacterSheet;
  campaignId: string;
  canEdit: boolean;
  hitDie: number | null;
  onSheet?: ((s: CharacterSheet) => void) | undefined;
}) {
  const cantrips = (d?.spells.cantrips ?? []).filter((s) => /damage/i.test(s.description));
  return (
    <div className="stack">
      <section className="sheet-box" aria-labelledby="weapons-h">
        <div className="sheet-box-head">
          <h3 id="weapons-h">Weapons & damage cantrips</h3>
        </div>
        {d && (d.attacks.length > 0 || cantrips.length > 0) ? (
          <table className="sheet-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Atk bonus / DC</th>
                <th scope="col">Damage & type</th>
              </tr>
            </thead>
            <tbody>
              {d.attacks.map((a) => (
                <tr key={a.name}>
                  <th scope="row">{a.name}</th>
                  <td>{signed(a.bonus)}</td>
                  <td>{a.damage}</td>
                </tr>
              ))}
              {cantrips.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.name}</th>
                  <td>
                    {d.spellcasting
                      ? /saving throw/i.test(s.description)
                        ? `DC ${d.spellcasting.saveDc}`
                        : signed(d.spellcasting.attackBonus)
                      : '—'}
                  </td>
                  <td className="muted">Cantrip · {s.range}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted small">
            No attacks worked out yet. Characters made in the builder list their weapons here.
          </p>
        )}
      </section>
      {onSheet && canEdit && (
        <section className="sheet-box" aria-labelledby="rests-h">
          <div className="sheet-box-head">
            <h3 id="rests-h">Slots, uses and rests</h3>
          </div>
          <ResourcesPanel
            campaignId={campaignId}
            sheet={sheet}
            slotMax={d?.spellcasting?.slotsByLevel ?? []}
            hitDie={hitDie}
            onSheet={onSheet}
          />
        </section>
      )}
    </div>
  );
}

function SpellsTab({
  d,
  sheet,
  campaignId,
  canEdit,
  onSheet,
}: {
  d: DerivedSheet;
  sheet: CharacterSheet;
  campaignId: string;
  canEdit: boolean;
  onSheet?: ((s: CharacterSheet) => void) | undefined;
}) {
  const sc = d.spellcasting;
  const rows: { s: SpellDef; tag: string }[] = [
    ...d.spells.cantrips.map((s) => ({ s, tag: 'Cantrip' })),
    ...d.spells.prepared.map((s) => ({ s, tag: 'Prepared' })),
    ...d.spells.spellbook
      .filter((s) => !d.spells.prepared.some((p) => p.id === s.id))
      .map((s) => ({ s, tag: 'In spellbook' })),
    ...d.spells.arcanum.map((s) => ({ s, tag: 'Mystic Arcanum' })),
    ...(d.spells.magicInitiate?.cantrips ?? []).map((s) => ({ s, tag: 'Magic Initiate' })),
    ...(d.spells.magicInitiate?.spell
      ? [{ s: d.spells.magicInitiate.spell, tag: 'Magic Initiate (1/Long Rest)' }]
      : []),
  ].sort((x, y) => x.s.level - y.s.level || x.s.name.localeCompare(y.s.name));
  const used = sheet.resources.slotsUsed;
  return (
    <div className="stack">
      {sc && (
        <div className="spell-head">
          <div className="sheet-box spell-stats">
            <div>
              <span className="sheet-mid">{ABILITY_NAMES[sc.ability]}</span>
              <span className="sheet-cap">Spellcasting ability</span>
            </div>
            <div>
              <span className="sheet-mid">{sc.saveDc}</span>
              <span className="sheet-cap">Spell save DC</span>
            </div>
            <div>
              <span className="sheet-mid">{signed(sc.attackBonus)}</span>
              <span className="sheet-cap">Spell attack</span>
            </div>
          </div>
          <div className="sheet-box spell-slots" aria-label="Spell slots">
            <h3 className="sheet-mini-title">Spell slots{sc.pact ? ' (Pact Magic)' : ''}</h3>
            <ul className="slot-levels">
              {sc.slotsByLevel.map((n, i) =>
                n ? (
                  <li key={i}>
                    <span className="slot-level">Level {i + 1}</span>
                    <span className="slot-diamonds">
                      {Array.from({ length: n }, (_, k) => (
                        <span
                          key={k}
                          className={`diamond${k < (used[i] ?? 0) ? ' spent' : ''}`}
                          aria-hidden="true"
                        />
                      ))}
                    </span>
                    <span className="sr-only">
                      {n - (used[i] ?? 0)} of {n} left
                    </span>
                  </li>
                ) : null,
              )}
            </ul>
          </div>
        </div>
      )}
      <section className="sheet-box" aria-labelledby="spells-h">
        <div className="sheet-box-head">
          <h3 id="spells-h">Cantrips & prepared spells</h3>
          <span className="muted small">C concentration · R ritual · M material</span>
        </div>
        {rows.length === 0 ? (
          <p className="muted small">No spells chosen yet: pick them in the builder.</p>
        ) : (
          <ul className="plain spell-rows">
            {rows.map(({ s, tag }) => (
              <li key={`${s.id}-${tag}`}>
                <details>
                  <summary className="spell-row">
                    <span className="spell-lvl">{s.level === 0 ? 'C' : s.level}</span>
                    <span className="spell-name">{s.name}</span>
                    <span className="spell-meta">{s.castingTime.split(',')[0]}</span>
                    <span className="spell-meta">{s.range}</span>
                    {/* Only the tags that apply (owner request 2026-11-23: unlit boxes took space). */}
                    <span className="spell-crm">
                      {s.concentration && (
                        <span className="on" title="Concentration" aria-label="Concentration">
                          C
                        </span>
                      )}
                      {s.ritual && (
                        <span className="on" title="Ritual" aria-label="Ritual">
                          R
                        </span>
                      )}
                      {/\bM\b/.test(s.components) && (
                        <span className="on" title="Material component" aria-label="Material">
                          M
                        </span>
                      )}
                    </span>
                    <span className="spell-tag">{tag}</span>
                  </summary>
                  <div className="spell-body">
                    <SpellText spell={s} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
        {canEdit &&
          !!d.spellcasting &&
          sheet.status !== 'retired' &&
          sheet.status !== 'rejected' && (
            <ChangeSpells campaignId={campaignId} sheet={sheet} d={d} onSheet={onSheet} />
          )}
      </section>
    </div>
  );
}

function FeaturesTab({ d }: { d: DerivedSheet | null }) {
  if (!d) {
    return (
      <p className="muted small">
        Features are listed for characters made in the builder. Add notes about yours in the About
        tab.
      </p>
    );
  }
  const species = d.features.filter((f) => f.source === d.speciesLabel);
  const feats = d.features.filter((f) => /feat/i.test(f.source));
  const cls = d.features.filter((f) => !species.includes(f) && !feats.includes(f));
  const box = (title: string, list: typeof d.features, wide = false) => (
    <section className={`sheet-box${wide ? ' wide' : ''}`} aria-label={title}>
      <div className="sheet-box-head">
        <h3>{title}</h3>
      </div>
      {list.length ? (
        <ul className="plain feature-list">
          {list.map((f) => (
            <li key={`${f.source}-${f.name}`}>
              <strong>{f.name}</strong>
              {f.source !== 'Feat' && f.source !== d.speciesLabel ? (
                <span className="muted small"> · {f.source}</span>
              ) : null}
              <p className="small">{f.summary}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None yet.</p>
      )}
    </section>
  );
  return (
    <div className="feature-grid">
      {box('Class features', cls, true)}
      {box('Species traits', species)}
      {box('Feats', feats)}
    </div>
  );
}

function AboutTab({
  d,
  sheet,
  wishMode,
}: {
  d: DerivedSheet | null;
  sheet: CharacterSheet;
  wishMode: 'owner' | 'dm' | 'read';
}) {
  return (
    <div className="about-grid">
      <section className="sheet-box wide wish-box" aria-label="Magic item wishes">
        <div className="sheet-box-head">
          <h3>
            <Icon name="gift" /> Magic item wishes
          </h3>
          <span className="muted small">
            {wishMode === 'dm'
              ? 'Only you and this player see these'
              : 'Only you and the DM see these'}
          </span>
        </div>
        <WishPicker campaignId={sheet.campaignId} actorId={sheet.id} mode={wishMode} />
      </section>
      <section className="sheet-box" aria-label="Appearance">
        <div className="sheet-box-head">
          <h3>Appearance</h3>
        </div>
        <p className="small prewrap">
          {sheet.appearance || <span className="muted">Not written yet.</span>}
        </p>
      </section>
      <section className="sheet-box" aria-label="Backstory and personality">
        <div className="sheet-box-head">
          <h3>Backstory & personality</h3>
        </div>
        <p className="small prewrap">
          {sheet.backstory || <span className="muted">Not written yet.</span>}
        </p>
      </section>
      <section className="sheet-box" aria-label="Languages">
        <div className="sheet-box-head">
          <h3>Languages</h3>
        </div>
        <p className="small">
          {d ? ['Common', ...d.languages.filter((l) => l !== 'Common')].join(', ') : '—'}
        </p>
      </section>
      <section className="sheet-box" aria-label="Equipment training and proficiencies">
        <div className="sheet-box-head">
          <h3>Training & proficiencies</h3>
        </div>
        {d ? (
          <dl className="train-list small">
            <dt>Armor</dt>
            <dd>{d.armorTraining || 'None'}</dd>
            <dt>Weapons</dt>
            <dd>{d.weaponProficiencies || 'None'}</dd>
            <dt>Tools</dt>
            <dd>{d.tools.length ? d.tools.join(', ') : 'None'}</dd>
          </dl>
        ) : (
          <p className="muted small">—</p>
        )}
      </section>
      {d && d.notes.length > 0 && (
        <section className="sheet-box" aria-label="Still to choose">
          <div className="sheet-box-head">
            <h3>Still to choose with your DM</h3>
          </div>
          <ul className="small">
            {d.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
