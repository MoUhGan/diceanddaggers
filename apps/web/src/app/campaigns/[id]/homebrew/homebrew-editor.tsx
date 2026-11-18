'use client';

import { ABILITIES, ABILITY_NAMES, SKILLS } from '@vtt/game-engine';
import {
  CampaignDetail,
  HomebrewResponse,
  type HomebrewClass,
  type HomebrewDoc,
  type HomebrewSpecies,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../../../lib/game-api';

/**
 * Campaign homebrew editor (owner request 2026-11-17): the DM writes custom classes and
 * species; players use them in the character builder and level-up wizard. Players see this
 * page read-only. The server re-validates everything.
 */

type Ability = (typeof ABILITIES)[number];
type Feature = { name: string; summary: string };
type LevelFeature = { level: number; name: string; text: string };

const SPELL_LISTS = [
  'bard',
  'cleric',
  'druid',
  'paladin',
  'ranger',
  'sorcerer',
  'tinkerer',
  'warlock',
  'wizard',
];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const newClass = (): HomebrewClass => ({
  name: 'New class',
  primary: 'str',
  hitDie: 8,
  saves: ['str', 'con'],
  skillCount: 2,
  skills: [],
  armor: { light: true, medium: false, heavy: false, shield: false },
  weapons: 'Simple weapons',
  tools: '',
  features: [],
  spellcasting: null,
  levelFeatures: [],
  subclasses: [],
  startingItems: [],
  startingGold: 50,
});
const newSpecies = (): HomebrewSpecies => ({
  name: 'New species',
  size: 'medium',
  speed: 30,
  darkvision: 0,
  traits: [],
  skillChoice: [],
  hpPerLevel: 0,
});

export function HomebrewEditor({ campaignId }: { campaignId: string }) {
  const [doc, setDoc] = useState<HomebrewDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [canEdit, setCanEdit] = useState(false);
  const [campaignName, setCampaignName] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;

  const load = useCallback(async () => {
    try {
      const [c, h] = await Promise.all([callGameApi(base), callGameApi(`${base}/homebrew`)]);
      const detail = CampaignDetail.parse((c.json as { data: unknown }).data);
      setCampaignName(detail.name);
      setCanEdit(
        detail.status !== 'archived' && (detail.myRole === 'dm' || detail.myRole === 'co_dm'),
      );
      const d = HomebrewResponse.parse(h.json).data;
      setDoc(d.homebrew);
      setVersion(d.version);
      setDirty(false);
    } catch (err) {
      setNote({ ok: false, text: describeFailure(err) });
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const change = (next: HomebrewDoc) => {
    setDoc(next);
    setDirty(true);
    setNote(null);
  };
  const save = async () => {
    if (!doc) return;
    setBusy(true);
    setNote(null);
    try {
      const { json } = await callGameApi(`${base}/homebrew`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'if-match': `"${version}"` },
        body: JSON.stringify({ homebrew: doc }),
      });
      const d = HomebrewResponse.parse(json).data;
      setDoc(d.homebrew);
      setVersion(d.version);
      setDirty(false);
      setNote({ ok: true, text: 'Saved. Players can now pick these in the character builder.' });
    } catch (err) {
      setNote({
        ok: false,
        text:
          err instanceof GameApiError && err.failure.status === 412
            ? 'Someone else saved homebrew meanwhile. Reload the page (your changes here will be lost).'
            : describeFailure(err),
      });
    } finally {
      setBusy(false);
    }
  };

  if (!doc) return note ? <p className="alert">{note.text}</p> : <p className="muted">Loading…</p>;

  const setClass = (i: number, c: HomebrewClass) =>
    change({ ...doc, classes: doc.classes.map((x, j) => (j === i ? c : x)) });
  const setSpecies = (i: number, s: HomebrewSpecies) =>
    change({ ...doc, species: doc.species.map((x, j) => (j === i ? s : x)) });

  return (
    <div className="stack">
      <nav aria-label="Breadcrumb" className="breadcrumbs">
        <Link href={`/campaigns/${campaignId}`}>{campaignName || 'Campaign'}</Link> /{' '}
        <span aria-current="page">Homebrew</span>
      </nav>
      <h1>Homebrew</h1>
      <p className="muted small">
        Your own classes and species for this campaign. They appear in the character builder (marked
        “Homebrew”) and the level-up wizard (levels 2–20). {canEdit ? '' : 'Only the DM can edit.'}
      </p>
      <fieldset disabled={!canEdit || busy} className="plain-fieldset stack">
        <section className="card stack" aria-labelledby="hb-classes">
          <h2 id="hb-classes">Classes</h2>
          {doc.classes.length === 0 && <p className="muted small">No homebrew classes yet.</p>}
          {doc.classes.map((c, i) => (
            <details key={c.id ?? `new-${i}`} className="fold">
              <summary>
                <strong>{c.name}</strong>{' '}
                <span className="muted small">
                  d{c.hitDie} · {ABILITY_NAMES[c.primary]}
                  {c.spellcasting ? ` · ${c.spellcasting.progression} caster` : ''}
                </span>
              </summary>
              <div className="fold-body">
                <ClassForm value={c} onChange={(v) => setClass(i, v)} />
                {canEdit && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      if (window.confirm(`Remove ${c.name}?`))
                        change({ ...doc, classes: doc.classes.filter((_, j) => j !== i) });
                    }}
                  >
                    Remove {c.name}
                  </button>
                )}
              </div>
            </details>
          ))}
          {canEdit && (
            <div className="row">
              <button
                type="button"
                onClick={() => change({ ...doc, classes: [...doc.classes, newClass()] })}
              >
                + Add a class
              </button>
            </div>
          )}
        </section>

        <section className="card stack" aria-labelledby="hb-species">
          <h2 id="hb-species">Species</h2>
          {doc.species.length === 0 && <p className="muted small">No homebrew species yet.</p>}
          {doc.species.map((s, i) => (
            <details key={s.id ?? `new-${i}`} className="fold">
              <summary>
                <strong>{s.name}</strong>{' '}
                <span className="muted small">
                  {cap(s.size)} · speed {s.speed} ft
                </span>
              </summary>
              <div className="fold-body">
                <SpeciesForm value={s} onChange={(v) => setSpecies(i, v)} />
                {canEdit && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      if (window.confirm(`Remove ${s.name}?`))
                        change({ ...doc, species: doc.species.filter((_, j) => j !== i) });
                    }}
                  >
                    Remove {s.name}
                  </button>
                )}
              </div>
            </details>
          ))}
          {canEdit && (
            <div className="row">
              <button
                type="button"
                onClick={() => change({ ...doc, species: [...doc.species, newSpecies()] })}
              >
                + Add a species
              </button>
            </div>
          )}
        </section>
      </fieldset>
      {canEdit && (
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={busy || !dirty}
            onClick={() => void save()}
            data-testid="save-homebrew"
          >
            {busy ? 'Saving…' : dirty ? 'Save homebrew' : 'Saved'}
          </button>
        </div>
      )}
      {note && (
        <p role={note.ok ? 'status' : 'alert'} className={note.ok ? 'notice' : 'alert'}>
          {note.text}
        </p>
      )}
    </div>
  );
}

function AbilitySelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Ability;
  onChange: (a: Ability) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as Ability)}>
        {ABILITIES.map((a) => (
          <option key={a} value={a}>
            {ABILITY_NAMES[a]}
          </option>
        ))}
      </select>
    </label>
  );
}

function SkillChecks({
  legend,
  value,
  onChange,
}: {
  legend: string;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <fieldset className="plain-fieldset">
      <legend>{legend}</legend>
      <div className="choice-grid compact">
        {SKILLS.map((s) => (
          <label key={s.id} className="small">
            <input
              type="checkbox"
              checked={value.includes(s.id)}
              onChange={() =>
                onChange(value.includes(s.id) ? value.filter((x) => x !== s.id) : [...value, s.id])
              }
            />{' '}
            {s.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function FeatureList({
  legend,
  value,
  onChange,
}: {
  legend: string;
  value: Feature[];
  onChange: (v: Feature[]) => void;
}) {
  const set = (i: number, f: Feature) => onChange(value.map((x, j) => (j === i ? f : x)));
  return (
    <fieldset className="plain-fieldset stack">
      <legend>{legend}</legend>
      {value.map((f, i) => (
        <div key={i} className="stack hb-feature">
          <input
            aria-label="Name"
            value={f.name}
            maxLength={60}
            onChange={(e) => set(i, { ...f, name: e.target.value })}
          />
          <textarea
            aria-label="What it does"
            rows={2}
            value={f.summary}
            maxLength={1500}
            onChange={(e) => set(i, { ...f, summary: e.target.value })}
          />
          <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <div className="row">
        <button
          type="button"
          onClick={() => onChange([...value, { name: 'New feature', summary: '' }])}
        >
          + Add
        </button>
      </div>
    </fieldset>
  );
}

function LevelFeatureList({
  legend,
  value,
  onChange,
  minLevel = 2,
}: {
  legend: string;
  value: LevelFeature[];
  onChange: (v: LevelFeature[]) => void;
  minLevel?: number;
}) {
  const set = (i: number, f: LevelFeature) => onChange(value.map((x, j) => (j === i ? f : x)));
  const levels = Array.from({ length: 19 }, (_, i) => i + 2).filter((l) => l >= minLevel);
  return (
    <fieldset className="plain-fieldset stack">
      <legend>{legend}</legend>
      {[...value]
        .map((f, i) => ({ f, i }))
        .sort((a, b) => a.f.level - b.f.level)
        .map(({ f, i }) => (
          <div key={i} className="stack hb-feature">
            <div className="row">
              <select
                aria-label="Level"
                value={f.level}
                onChange={(e) => set(i, { ...f, level: Number(e.target.value) })}
              >
                {levels.map((l) => (
                  <option key={l} value={l}>
                    Level {l}
                  </option>
                ))}
              </select>
              <input
                aria-label="Name"
                value={f.name}
                maxLength={60}
                onChange={(e) => set(i, { ...f, name: e.target.value })}
              />
            </div>
            <textarea
              aria-label="What it does"
              rows={2}
              value={f.text}
              maxLength={1500}
              onChange={(e) => set(i, { ...f, text: e.target.value })}
            />
            <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
      <div className="row">
        <button
          type="button"
          onClick={() =>
            onChange([...value, { level: levels[0] ?? 2, name: 'New feature', text: '' }])
          }
        >
          + Add
        </button>
      </div>
    </fieldset>
  );
}

function ClassForm({
  value: c,
  onChange,
}: {
  value: HomebrewClass;
  onChange: (c: HomebrewClass) => void;
}) {
  const set = (p: Partial<HomebrewClass>) => onChange({ ...c, ...p });
  const sc = c.spellcasting;
  return (
    <div className="stack">
      <div className="field-row">
        <label className="field">
          <span>Name</span>
          <input value={c.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <AbilitySelect
          label="Main ability"
          value={c.primary}
          onChange={(primary) => set({ primary })}
        />
        <label className="field">
          <span>Hit die</span>
          <select
            value={c.hitDie}
            onChange={(e) => set({ hitDie: Number(e.target.value) as HomebrewClass['hitDie'] })}
          >
            {[6, 8, 10, 12].map((d) => (
              <option key={d} value={d}>
                d{d}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <AbilitySelect
          label="Saving throw 1"
          value={c.saves[0] ?? 'str'}
          onChange={(a) => set({ saves: [a, c.saves[1] ?? 'con'] })}
        />
        <AbilitySelect
          label="Saving throw 2"
          value={c.saves[1] ?? 'con'}
          onChange={(a) => set({ saves: [c.saves[0] ?? 'str', a] })}
        />
        <label className="field">
          <span>Skills to pick</span>
          <input
            type="number"
            min={0}
            max={4}
            value={c.skillCount}
            onChange={(e) =>
              set({ skillCount: Math.max(0, Math.min(4, Math.trunc(Number(e.target.value)) || 0)) })
            }
          />
        </label>
      </div>
      <SkillChecks
        legend="Skills they pick from (none ticked = any skill)"
        value={c.skills}
        onChange={(skills) => set({ skills })}
      />
      <fieldset className="plain-fieldset">
        <legend>Armor training</legend>
        {(['light', 'medium', 'heavy', 'shield'] as const).map((k) => (
          <label key={k} className="small">
            <input
              type="checkbox"
              checked={c.armor[k]}
              onChange={() => set({ armor: { ...c.armor, [k]: !c.armor[k] } })}
            />{' '}
            {k === 'shield' ? 'Shields' : `${cap(k)} armor`}{' '}
          </label>
        ))}
      </fieldset>
      <div className="field-row">
        <label className="field">
          <span>Weapons</span>
          <input
            value={c.weapons}
            maxLength={120}
            onChange={(e) => set({ weapons: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Tools</span>
          <input value={c.tools} maxLength={120} onChange={(e) => set({ tools: e.target.value })} />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span>Starting gear (comma-separated)</span>
          <input
            value={c.startingItems.join(', ')}
            onChange={(e) =>
              set({
                startingItems: e.target.value
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean)
                  .slice(0, 12),
              })
            }
          />
        </label>
        <label className="field">
          <span>…or starting gold</span>
          <input
            type="number"
            min={0}
            max={1000}
            value={c.startingGold}
            onChange={(e) =>
              set({
                startingGold: Math.max(0, Math.min(1000, Math.trunc(Number(e.target.value)) || 0)),
              })
            }
          />
        </label>
      </div>
      <FeatureList
        legend="Level 1 features"
        value={c.features}
        onChange={(features) => set({ features })}
      />
      <fieldset className="plain-fieldset">
        <legend>Spellcasting</legend>
        <div className="field-row">
          <label className="field">
            <span>Caster type</span>
            <select
              value={sc?.progression ?? 'none'}
              onChange={(e) =>
                set({
                  spellcasting:
                    e.target.value === 'none'
                      ? null
                      : {
                          ability: sc?.ability ?? 'int',
                          list: sc?.list ?? 'wizard',
                          cantrips: sc?.cantrips ?? 2,
                          progression: e.target.value as 'full' | 'half',
                        },
                })
              }
            >
              <option value="none">No spells</option>
              <option value="full">Full caster (like a Wizard)</option>
              <option value="half">Half caster (like a Paladin)</option>
            </select>
          </label>
          {sc && (
            <>
              <AbilitySelect
                label="Spellcasting ability"
                value={sc.ability}
                onChange={(ability) => set({ spellcasting: { ...sc, ability } })}
              />
              <label className="field">
                <span>Uses the spell list of</span>
                <select
                  value={sc.list}
                  onChange={(e) => set({ spellcasting: { ...sc, list: e.target.value } })}
                >
                  {SPELL_LISTS.map((l) => (
                    <option key={l} value={l}>
                      {cap(l)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Cantrips at level 1</span>
                <input
                  type="number"
                  min={0}
                  max={4}
                  value={sc.cantrips}
                  onChange={(e) =>
                    set({
                      spellcasting: {
                        ...sc,
                        cantrips: Math.max(0, Math.min(4, Math.trunc(Number(e.target.value)) || 0)),
                      },
                    })
                  }
                />
              </label>
            </>
          )}
        </div>
      </fieldset>
      <LevelFeatureList
        legend="Features at levels 2–20 (Ability Score Improvements at 4, 8, 12, 16 and 19 are automatic)"
        value={c.levelFeatures}
        onChange={(levelFeatures) => set({ levelFeatures })}
      />
      <fieldset className="plain-fieldset stack">
        <legend>Subclasses (chosen at level 3)</legend>
        {c.subclasses.map((s, i) => {
          const setSub = (p: Partial<(typeof c.subclasses)[number]>) =>
            set({ subclasses: c.subclasses.map((x, j) => (j === i ? { ...x, ...p } : x)) });
          return (
            <div key={s.id ?? `new-${i}`} className="card stack">
              <label className="field">
                <span>Subclass name</span>
                <input
                  value={s.name}
                  maxLength={60}
                  onChange={(e) => setSub({ name: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Summary</span>
                <textarea
                  rows={2}
                  value={s.summary}
                  maxLength={1500}
                  onChange={(e) => setSub({ summary: e.target.value })}
                />
              </label>
              <LevelFeatureList
                legend="Subclass features"
                minLevel={3}
                value={s.features}
                onChange={(features) => setSub({ features })}
              />
              <button
                type="button"
                onClick={() => set({ subclasses: c.subclasses.filter((_, j) => j !== i) })}
              >
                Remove subclass
              </button>
            </div>
          );
        })}
        <div className="row">
          <button
            type="button"
            onClick={() =>
              set({
                subclasses: [...c.subclasses, { name: 'New subclass', summary: '', features: [] }],
              })
            }
          >
            + Add a subclass
          </button>
        </div>
      </fieldset>
    </div>
  );
}

function SpeciesForm({
  value: s,
  onChange,
}: {
  value: HomebrewSpecies;
  onChange: (s: HomebrewSpecies) => void;
}) {
  const set = (p: Partial<HomebrewSpecies>) => onChange({ ...s, ...p });
  const num = (v: string, min: number, max: number) =>
    Math.max(min, Math.min(max, Math.trunc(Number(v)) || min));
  return (
    <div className="stack">
      <div className="field-row">
        <label className="field">
          <span>Name</span>
          <input value={s.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>Size</span>
          <select
            value={s.size}
            onChange={(e) => set({ size: e.target.value as HomebrewSpecies['size'] })}
          >
            <option value="small">Small</option>
            <option value="medium">Medium</option>
          </select>
        </label>
        <label className="field">
          <span>Speed (ft)</span>
          <input
            type="number"
            min={10}
            max={60}
            step={5}
            value={s.speed}
            onChange={(e) => set({ speed: num(e.target.value, 10, 60) })}
          />
        </label>
        <label className="field">
          <span>Darkvision (ft, 0 = none)</span>
          <input
            type="number"
            min={0}
            max={120}
            step={30}
            value={s.darkvision}
            onChange={(e) => set({ darkvision: num(e.target.value, 0, 120) })}
          />
        </label>
      </div>
      <label className="small">
        <input
          type="checkbox"
          checked={s.hpPerLevel === 1}
          onChange={() => set({ hpPerLevel: s.hpPerLevel === 1 ? 0 : 1 })}
        />{' '}
        Tough: +1 HP per level
      </label>
      <SkillChecks
        legend="Players pick one skill from (none ticked = no skill)"
        value={s.skillChoice}
        onChange={(skillChoice) => set({ skillChoice })}
      />
      <FeatureList legend="Traits" value={s.traits} onChange={(traits) => set({ traits })} />
    </div>
  );
}
