'use client';

import { Icon } from '../../../../../../features/ui/icon';
import {
  ABILITIES,
  ABILITY_INFO,
  ABILITY_NAMES,
  STANDARD_ARRAY_BY_CLASS,
  abilityPriority,
  suggestedScores,
  type AbilityPriority,
  ALIGNMENTS,
  BACKGROUNDS,
  allClasses,
  FIGHTING_STYLES,
  ORIGIN_FEATS,
  POINT_BUY_BUDGET,
  POINT_BUY_COST,
  SKILLS,
  allSpecies,
  STANDARD_ARRAY,
  STANDARD_LANGUAGES,
  backgroundById,
  checkBuild,
  classById,
  deriveSheet,
  speciesById,
  magicInitiateList,
  MAGIC_INITIATE_LISTS,
  spellCounts,
  spellsFor,
  type Ability,
  type CharacterBuild,
  type SkillId,
} from '@vtt/game-engine';
import { ChoiceDetail, ChoiceGrid } from '../../../../../../features/characters/choice-grid';
import {
  CharacterPortrait,
  PortraitUpload,
} from '../../../../../../features/characters/character-portrait';
import { ClassPortrait } from '../../../../../../features/characters/class-portraits/ClassPortrait';
import { BackgroundArt } from '../../../../../../features/characters/background-art/BackgroundArt';
import { SpeciesPortrait } from '../../../../../../features/characters/species-portraits/SpeciesPortrait';
import { SpellPicker } from '../../../../../../features/characters/spell-picker';
import { CharacterResponse, MAX_WISHES, type MirrorHero } from '@vtt/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { callGameApi, describeFailure } from '../../../../../../lib/game-api';
import { WishPicker } from '../../../../../../features/characters/wish-picker';
import { MagicMirror } from '../../../../../../features/characters/magic-mirror';

/**
 * Step-by-step level-1 character builder (SRD 5.2.1). Every number in the preview comes
 * from the same rules code the server runs when you save; the server re-checks it all.
 */

type Draft = Partial<CharacterBuild> & {
  baseScores: Record<Ability, number>;
  classSkills: SkillId[];
  languages: string[];
};

const EMPTY: Draft = {
  ruleset: 'srd-5.2.1',
  abilityMethod: 'standard',
  baseScores: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
  classSkills: [],
  languages: [],
  abilityBonus: { mode: 'one-one-one' },
};

const STEPS = [
  {
    id: 'class',
    label: 'Class',
    fields: ['classId', 'classOption', 'fightingStyle', 'classEquipment'],
  },
  {
    id: 'background',
    label: 'Background',
    fields: ['backgroundId', 'abilityBonus', 'backgroundEquipment'],
  },
  {
    id: 'species',
    label: 'Species',
    fields: ['speciesId', 'speciesOption', 'size', 'speciesFeat'],
  },
  { id: 'abilities', label: 'Ability scores', fields: ['baseScores'] },
  {
    id: 'skills',
    label: 'Skills',
    fields: ['classSkills', 'speciesSkill', 'skilledSkills', 'expertise'],
  },
  { id: 'spells', label: 'Spells', fields: ['cantrips', 'spells', 'spellbook', 'magicInitiate'] },
  { id: 'details', label: 'Languages', fields: ['languages'] },
  // Optional (owner request 2026-11-22): nothing here is required to save.
  { id: 'wish', label: 'Magic wish', fields: [] },
  { id: 'review', label: 'Review', fields: [] },
] as const;
const REVIEW = STEPS.length - 1;

const pageLabel = (page: number) =>
  page > 0
    ? `SRD p. ${page}`
    : page === 0
      ? 'Original content (not SRD)'
      : 'Homebrew (this campaign)';
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const mod = (s: number) => Math.floor((s - 10) / 2);
const skillName = (id: string) => SKILLS.find((s) => s.id === id)?.name ?? id;
const skillAbility = (id: string) => SKILLS.find((s) => s.id === id)?.ability.toUpperCase() ?? '';
const roll4d6 = () => {
  // Four d6, keep the highest three (SRD p. 20).
  const d = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => (n % 6) + 1);
  return d.reduce((t, x) => t + x, 0) - Math.min(...d);
};

export function CharacterBuilder({ campaignId, actorId }: { campaignId: string; actorId: string }) {
  const router = useRouter();
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}`;
  const back = `/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(actorId)}`;
  const [loaded, setLoaded] = useState<
    { name: string; version: number; portraitAssetId: string | null } | 'missing' | null
  >(null);
  const [portraitTick, setPortraitTick] = useState(0);
  const [b, setB] = useState<Draft>(EMPTY);
  const [step, setStep] = useState(0);
  const [rolled, setRolled] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The optional Magic Mirror guide (owner request 2026-12-16).
  const [mirror, setMirror] = useState(false);
  const [mirrorNote, setMirrorNote] = useState<string | null>(null);

  useEffect(() => {
    callGameApi(url)
      .then(({ json }) => {
        const d = CharacterResponse.parse(json).data;
        if (d.view !== 'full') return setLoaded('missing');
        setLoaded({
          name: d.sheet.name,
          version: d.sheet.version,
          portraitAssetId: d.sheet.portraitAssetId,
        });
        if (d.sheet.build) {
          const prev = d.sheet.build as CharacterBuild;
          setB({ ...EMPTY, ...prev });
          if (prev.abilityMethod === 'rolled') setRolled(ABILITIES.map((a) => prev.baseScores[a]));
        }
      })
      .catch(() => setLoaded('missing'));
  }, [url, portraitTick]);

  const set = (patch: Partial<Draft>) => setB((cur) => ({ ...cur, ...patch }));
  const cls = b.classId ? classById(b.classId) : undefined;
  const bg = b.backgroundId ? backgroundById(b.backgroundId) : undefined;
  const sp = b.speciesId ? speciesById(b.speciesId) : undefined;

  const problems = useMemo(() => checkBuild(b as CharacterBuild), [b]);
  const preview = useMemo(
    () => (problems.length === 0 ? deriveSheet(b as CharacterBuild) : null),
    [b, problems],
  );
  const stepProblems = (i: number) =>
    problems.filter((p) => (STEPS[i]?.fields as readonly string[]).includes(p.field));

  if (loaded === null) return <p className="muted">Loading…</p>;
  if (loaded === 'missing') {
    return (
      <div>
        <h1>Character not found</h1>
        <p>You can only build a character you own (or, as the DM, any character).</p>
      </div>
    );
  }

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await callGameApi(`${url}/build`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'if-match': `"${loaded.version}"` },
        body: JSON.stringify({ build: b }),
      });
      router.push(back);
    } catch (err) {
      setError(describeFailure(err));
      setSaving(false);
    }
  };

  /** The Mirror's hero: save name, looks and story now; pick class, background, species. */
  const keepHero = async (hero: MirrorHero) => {
    const { res, json } = await callGameApi(url, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'if-match': `"${loaded.version}"` },
      body: JSON.stringify({
        changes: { name: hero.name, appearance: hero.appearance, backstory: hero.backstory },
      }),
    });
    const d = CharacterResponse.parse(json).data;
    const etag = Number(/\d+/.exec(res.headers.get('etag') ?? '')?.[0] ?? NaN);
    setLoaded({
      name: d.view === 'full' ? d.sheet.name : hero.name,
      version: Number.isFinite(etag) ? etag : d.view === 'full' ? d.sheet.version : loaded.version,
      portraitAssetId: loaded.portraitAssetId,
    });
    const s2 = speciesById(hero.speciesId);
    setB((cur) => ({
      ...cur,
      classId: hero.classId,
      classSkills: [],
      classOption: undefined,
      fightingStyle: undefined,
      expertise: undefined,
      classEquipment: 'A',
      cantrips: [],
      spells: [],
      spellbook: [],
      backgroundId: hero.backgroundId,
      abilityBonus: { mode: 'one-one-one' },
      backgroundEquipment: 'A',
      magicInitiate: undefined,
      speciesId: hero.speciesId,
      speciesOption: undefined,
      speciesSkill: undefined,
      speciesFeat: undefined,
      size: s2?.size === 'choice' ? 'medium' : undefined,
    }));
    setMirror(false);
    setStep(0);
    setMirrorNote(
      `The Mirror saw ${hero.name}. Their name, looks and story are saved; the class, background and species are picked below. Go through each step to finish (nothing else is saved until you press Save).`,
    );
  };

  const toggle = (list: SkillId[], id: SkillId, max: number) =>
    list.includes(id) ? list.filter((x) => x !== id) : list.length < max ? [...list, id] : list;
  const bgSkills: SkillId[] = bg ? [...bg.skills] : [];
  // Only the class skills shown as picks count: drop repeats, skills off the class list and
  // ones the background already gives, so a stale entry can never block a free slot.
  const classFrom: readonly string[] = !cls
    ? []
    : cls.skills.from === 'any'
      ? SKILLS.map((s) => s.id)
      : cls.skills.from;
  const ownClassSkills = b.classSkills.filter(
    (s, i, all) => all.indexOf(s) === i && classFrom.includes(s) && !bgSkills.includes(s),
  );
  const skilledFeat = bg?.feat.id === 'skilled' || (sp?.originFeat && b.speciesFeat === 'skilled');

  return (
    <div className="builder">
      <h1>Build {loaded.name}</h1>
      <p className="muted small">
        Level 1, using the free 5E rules. Saving replaces this character’s class, species,
        background, ability scores, HP, AC and speed.
      </p>
      <div className="mirror-invite">
        <button type="button" onClick={() => setMirror(true)}>
          <Icon name="sparkles" /> Ask the Magic Mirror
        </button>
        <span className="muted small">
          Not sure who to play? Answer a few questions and the Mirror suggests a hero. Optional.
        </span>
      </div>
      {mirrorNote && (
        <p className="notice small" role="status">
          {mirrorNote}
        </p>
      )}
      {mirror && (
        <MagicMirror
          campaignId={campaignId}
          actorId={actorId}
          onKeep={keepHero}
          onClose={() => setMirror(false)}
        />
      )}
      <ol className="stepper" aria-label="Steps">
        {STEPS.map((s, i) => {
          const done = stepProblems(i).length === 0 && i !== REVIEW;
          return (
            <li
              key={s.id}
              className={`stepper-item${done ? ' done' : ''}${i === step ? ' current' : ''}`}
            >
              <button
                type="button"
                aria-current={i === step ? 'step' : undefined}
                onClick={() => setStep(i)}
              >
                <span className="stepper-dot" aria-hidden="true">
                  {done && i !== step ? <Icon name="check" /> : i + 1}
                </span>
                <span className="stepper-label">
                  {s.label}
                  {done && <span className="visually-hidden"> (done)</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="builder-layout">
        <section className="card stack builder-panel" aria-labelledby="step-title">
          <header className="builder-panel-head">
            <span className="eyebrow">
              Step {step + 1} of {STEPS.length}
            </span>
            <h2 id="step-title">{STEPS[step]?.label}</h2>
          </header>

          {step === 0 && (
            <>
              <ChoiceGrid
                selectedIndex={allClasses().findIndex((c) => c.id === b.classId)}
                label={cls ? `${cls.name} details` : undefined}
              >
                {allClasses().map((c) => (
                  <label key={c.id} className={`choice${b.classId === c.id ? ' picked' : ''}`}>
                    <input
                      type="radio"
                      name="class"
                      checked={b.classId === c.id}
                      onChange={() =>
                        set({
                          classId: c.id,
                          classSkills: [],
                          classOption: undefined,
                          fightingStyle: undefined,
                          expertise: undefined,
                          classEquipment: 'A',
                          cantrips: [],
                          spells: [],
                          spellbook: [],
                        })
                      }
                    />
                    <ClassPortrait className={c.id} size={128} />
                    <strong>{c.name}</strong>
                    <span className="small muted">
                      {c.primary} · d{c.hitDie} hit die
                    </span>
                  </label>
                ))}
                <ChoiceDetail>
                  {cls && (
                    <>
                      <ul className="small">
                        {cls.features.map((f) => (
                          <li key={f.name}>
                            <strong>{f.name}.</strong> {f.summary}
                          </li>
                        ))}
                      </ul>
                      <p className="small muted">
                        Saving throws: {cls.saves.map((a) => ABILITY_NAMES[a]).join(' and ')} ·
                        Armor: {Object.keys(cls.armor).join(', ') || 'none'} · Weapons:{' '}
                        {cls.weapons}
                        {cls.tools ? ` · Tools: ${cls.tools}` : ''} · {pageLabel(cls.page)}
                      </p>
                      {cls.choice && (
                        <fieldset>
                          <legend>{cls.choice.label}</legend>
                          {cls.choice.options.map((o) => (
                            <label key={o.id} className="block">
                              <input
                                type="radio"
                                name="classOption"
                                checked={b.classOption === o.id}
                                onChange={() => set({ classOption: o.id })}
                              />{' '}
                              <strong>{o.name}</strong> — {o.summary}
                            </label>
                          ))}
                        </fieldset>
                      )}
                      {cls.fightingStyle && (
                        <fieldset>
                          <legend>Fighting Style</legend>
                          {FIGHTING_STYLES.map((f) => (
                            <label key={f.id} className="block">
                              <input
                                type="radio"
                                name="fightingStyle"
                                checked={b.fightingStyle === f.id}
                                onChange={() => set({ fightingStyle: f.id })}
                              />{' '}
                              <strong>{f.name}</strong> — {f.summary}
                            </label>
                          ))}
                        </fieldset>
                      )}
                      <fieldset>
                        <legend>Starting equipment</legend>
                        {cls.equipment.map((e) => (
                          <label key={e.id} className="block">
                            <input
                              type="radio"
                              name="classEquipment"
                              checked={b.classEquipment === e.id}
                              onChange={() => set({ classEquipment: e.id })}
                            />{' '}
                            {e.items.length
                              ? `${e.items.join(', ')} and ${e.gp} GP`
                              : `${e.gp} GP to spend`}
                          </label>
                        ))}
                      </fieldset>
                    </>
                  )}
                </ChoiceDetail>
              </ChoiceGrid>
            </>
          )}

          {step === 1 && (
            <>
              <ChoiceGrid
                columns={BACKGROUNDS.length === 4 ? 2 : undefined}
                selectedIndex={BACKGROUNDS.findIndex((g) => g.id === b.backgroundId)}
                label={bg ? `${bg.name} details` : undefined}
              >
                {BACKGROUNDS.map((g) => (
                  <label key={g.id} className={`choice${b.backgroundId === g.id ? ' picked' : ''}`}>
                    <input
                      type="radio"
                      name="background"
                      checked={b.backgroundId === g.id}
                      onChange={() =>
                        set({
                          backgroundId: g.id,
                          abilityBonus: { mode: 'one-one-one' },
                          backgroundEquipment: 'A',
                          magicInitiate: undefined,
                          classSkills: b.classSkills.filter((s) => !g.skills.includes(s)),
                        })
                      }
                    />
                    <BackgroundArt
                      backgroundId={g.id}
                      name={g.name}
                      speciesId={b.speciesId || undefined}
                    />
                    <strong>{g.name}</strong>
                    <span className="small muted">
                      {g.feat.label} · {g.skills.map(skillName).join(', ')}
                    </span>
                  </label>
                ))}
                <ChoiceDetail>
                  {bg && (
                    <>
                      <p className="small muted">
                        Tool: {bg.tool} · SRD p. {bg.page}
                      </p>
                      <fieldset>
                        <legend>
                          Ability increases ({bg.abilities.map((a) => ABILITY_NAMES[a]).join(', ')})
                        </legend>
                        <label className="block">
                          <input
                            type="radio"
                            name="bonusMode"
                            checked={b.abilityBonus?.mode === 'one-one-one'}
                            onChange={() => set({ abilityBonus: { mode: 'one-one-one' } })}
                          />{' '}
                          +1 to all three
                        </label>
                        <label className="block">
                          <input
                            type="radio"
                            name="bonusMode"
                            checked={b.abilityBonus?.mode === 'two-one'}
                            onChange={() =>
                              set({
                                abilityBonus: {
                                  mode: 'two-one',
                                  plus2: bg.abilities[0],
                                  plus1: bg.abilities[1],
                                },
                              })
                            }
                          />{' '}
                          +2 to one and +1 to another
                        </label>
                        {b.abilityBonus?.mode === 'two-one' && (
                          <div className="row">
                            {(['plus2', 'plus1'] as const).map((k) => (
                              <label key={k}>
                                {k === 'plus2' ? '+2' : '+1'}{' '}
                                <select
                                  value={
                                    b.abilityBonus?.mode === 'two-one' ? b.abilityBonus[k] : ''
                                  }
                                  onChange={(e) =>
                                    b.abilityBonus?.mode === 'two-one' &&
                                    set({
                                      abilityBonus: {
                                        ...b.abilityBonus,
                                        [k]: e.target.value as Ability,
                                      },
                                    })
                                  }
                                >
                                  {bg.abilities.map((a) => (
                                    <option key={a} value={a}>
                                      {ABILITY_NAMES[a]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ))}
                          </div>
                        )}
                      </fieldset>
                      <fieldset>
                        <legend>Background equipment</legend>
                        {bg.equipment.map((e) => (
                          <label key={e.id} className="block">
                            <input
                              type="radio"
                              name="bgEquipment"
                              checked={b.backgroundEquipment === e.id}
                              onChange={() => set({ backgroundEquipment: e.id as 'A' | 'B' })}
                            />{' '}
                            {e.items.length
                              ? `${e.items.join(', ')} and ${e.gp} GP`
                              : `${e.gp} GP to spend`}
                          </label>
                        ))}
                      </fieldset>
                    </>
                  )}
                </ChoiceDetail>
              </ChoiceGrid>
            </>
          )}

          {step === 2 && (
            <>
              <ChoiceGrid
                selectedIndex={allSpecies().findIndex((s) => s.id === b.speciesId)}
                label={sp ? `${sp.name} details` : undefined}
              >
                {allSpecies().map((s) => (
                  <label key={s.id} className={`choice${b.speciesId === s.id ? ' picked' : ''}`}>
                    <input
                      type="radio"
                      name="species"
                      checked={b.speciesId === s.id}
                      onChange={() =>
                        set({
                          speciesId: s.id,
                          speciesOption: undefined,
                          speciesSkill: undefined,
                          speciesFeat: undefined,
                          size: s.size === 'choice' ? 'medium' : undefined,
                        })
                      }
                    />
                    <SpeciesPortrait
                      speciesId={s.id}
                      name={s.name}
                      outfitId={b.classId || undefined}
                    />
                    <strong>{s.name}</strong>
                    <span className="small muted">
                      Speed {s.speed} ft{s.darkvision ? ` · Darkvision ${s.darkvision} ft` : ''}
                    </span>
                  </label>
                ))}
                <ChoiceDetail>
                  {sp && (
                    <>
                      <ul className="small">
                        {sp.traits.map((t) => (
                          <li key={t.name}>
                            <strong>{t.name}.</strong> {t.summary}
                          </li>
                        ))}
                      </ul>
                      {sp.choice && (
                        <OptionCards
                          label={sp.choice.label}
                          name="species-option"
                          options={sp.choice.options}
                          value={b.speciesOption}
                          onChange={(id) => set({ speciesOption: id })}
                        />
                      )}
                      {sp.size === 'choice' && (
                        <label className="field">
                          <span>Size</span>
                          <select
                            value={b.size ?? 'medium'}
                            onChange={(e) => set({ size: e.target.value as 'small' | 'medium' })}
                          >
                            <option value="medium">Medium</option>
                            <option value="small">Small</option>
                          </select>
                        </label>
                      )}
                      {sp.originFeat && (
                        <OptionCards
                          label="Versatile: an Origin feat"
                          name="species-feat"
                          options={ORIGIN_FEATS}
                          value={b.speciesFeat}
                          onChange={(id) =>
                            set({ speciesFeat: id as CharacterBuild['speciesFeat'] })
                          }
                        />
                      )}
                      <p className="small muted">{pageLabel(sp.page)}</p>
                    </>
                  )}
                </ChoiceDetail>
              </ChoiceGrid>
            </>
          )}

          {step === 3 && (
            <>
              <div className="row" role="radiogroup" aria-label="Method">
                {(
                  [
                    ['standard', 'Standard array'],
                    ['point-buy', 'Point buy'],
                    ['rolled', 'Roll 4d6'],
                  ] as const
                ).map(([m, label]) => (
                  <label key={m}>
                    <input
                      type="radio"
                      name="method"
                      checked={b.abilityMethod === m}
                      onChange={() =>
                        set({
                          abilityMethod: m,
                          baseScores:
                            m === 'point-buy'
                              ? { str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 }
                              : { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
                        })
                      }
                    />{' '}
                    {label}
                  </label>
                ))}
              </div>
              {b.abilityMethod === 'standard' && (
                <p className="small muted">Give each of 15, 14, 13, 12, 10 and 8 to one ability.</p>
              )}
              {b.abilityMethod === 'point-buy' && (
                <p className="small">
                  Points left:{' '}
                  <strong>
                    {POINT_BUY_BUDGET -
                      ABILITIES.reduce((t, a) => t + (POINT_BUY_COST[b.baseScores[a]] ?? 0), 0)}
                  </strong>{' '}
                  of {POINT_BUY_BUDGET} (scores 8–15).
                </p>
              )}
              {b.abilityMethod === 'rolled' && (
                <div className="row">
                  <button
                    type="button"
                    onClick={() => setRolled(Array.from({ length: 6 }, roll4d6))}
                  >
                    {rolled.length ? 'Roll again' : 'Roll six scores'}
                  </button>
                  {rolled.length > 0 && <span>Rolled: {rolled.join(', ')}</span>}
                </div>
              )}
              {cls &&
                STANDARD_ARRAY_BY_CLASS[cls.id] &&
                (() => {
                  // The SRD's suggestion for the class, fitted to the scores in play.
                  const want =
                    b.abilityMethod === 'rolled'
                      ? suggestedScores(cls.id, rolled)
                      : (STANDARD_ARRAY_BY_CLASS[cls.id] ?? null);
                  return (
                    <div className="ability-suggest" role="note">
                      <p>
                        <Icon name="lightbulb" /> <strong>Suggested for a {cls.name}</strong>{' '}
                        <span className="muted">· main ability: {cls.primary}</span>
                      </p>
                      {want ? (
                        <p className="ability-suggest-line">
                          {[...ABILITIES]
                            .sort((x, y) => want[y] - want[x])
                            .map((a) => (
                              <span
                                key={a}
                                className={`ability-suggest-chip prio-${abilityPriority(cls.id, a) ?? 'useful'}`}
                              >
                                {ABILITY_NAMES[a].slice(0, 3)} <strong>{want[a]}</strong>
                              </span>
                            ))}
                        </p>
                      ) : (
                        <p className="small muted">Roll your six scores first.</p>
                      )}
                      {want && (
                        <button
                          type="button"
                          className="small"
                          onClick={() => set({ baseScores: { ...want } })}
                        >
                          <Icon name="sparkles" /> Use this suggestion
                        </button>
                      )}
                    </div>
                  );
                })()}
              {b.abilityMethod !== 'point-buy' &&
                (() => {
                  const pool: number[] =
                    b.abilityMethod === 'standard' ? [...STANDARD_ARRAY] : rolled;
                  if (pool.length === 0) return null;
                  // Gray out each score once it has been given to an ability.
                  const left = ABILITIES.map((a) => b.baseScores[a]).filter((s) => s > 0);
                  return (
                    <p className="score-pool" aria-label="Scores to assign">
                      {[...pool]
                        .sort((x, y) => y - x)
                        .map((v, i) => {
                          const k = left.indexOf(v);
                          const used = k >= 0;
                          if (used) left.splice(k, 1);
                          return (
                            <span
                              key={`${v}-${i}`}
                              className={`score-chip${used ? ' used' : ''}`}
                              title={used ? 'Already assigned' : 'Still to assign'}
                            >
                              {v}
                            </span>
                          );
                        })}
                    </p>
                  );
                })()}
              <div className="ability-table-wrap">
                <table className="ability-table">
                  <thead>
                    <tr>
                      <th scope="col">Ability</th>
                      <th scope="col">Score</th>
                      <th scope="col">With background</th>
                      {cls && STANDARD_ARRAY_BY_CLASS[cls.id] && (
                        <th scope="col">For a {cls.name}</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {ABILITIES.map((a) => {
                      const base = b.baseScores[a];
                      const final = preview?.scores[a];
                      const pool: number[] =
                        b.abilityMethod === 'standard' ? [...STANDARD_ARRAY] : rolled;
                      return (
                        <tr key={a}>
                          <th scope="row">
                            <AbilityTip
                              ability={a}
                              classId={cls?.id}
                              className={cls?.name}
                              saves={cls?.saves}
                            />
                          </th>
                          <td>
                            {b.abilityMethod === 'point-buy' ? (
                              <span className="row">
                                <button
                                  type="button"
                                  aria-label={`Lower ${ABILITY_NAMES[a]}`}
                                  disabled={base <= 8}
                                  onClick={() =>
                                    set({ baseScores: { ...b.baseScores, [a]: base - 1 } })
                                  }
                                >
                                  −
                                </button>
                                <strong>{base}</strong>
                                <button
                                  type="button"
                                  aria-label={`Raise ${ABILITY_NAMES[a]}`}
                                  disabled={base >= 15}
                                  onClick={() =>
                                    set({ baseScores: { ...b.baseScores, [a]: base + 1 } })
                                  }
                                >
                                  +
                                </button>
                              </span>
                            ) : (
                              <select
                                aria-label={ABILITY_NAMES[a]}
                                value={base || ''}
                                onChange={(e) =>
                                  set({
                                    baseScores: {
                                      ...b.baseScores,
                                      [a]: Number(e.target.value) || 0,
                                    },
                                  })
                                }
                              >
                                <option value="">—</option>
                                {[...new Set(pool)]
                                  .sort((x, y) => y - x)
                                  .map((v) => {
                                    // How many of this score are still free for THIS ability.
                                    const elsewhere = ABILITIES.filter(
                                      (o) => o !== a && b.baseScores[o] === v,
                                    ).length;
                                    const used =
                                      pool.filter((p) => p === v).length - elsewhere <= 0;
                                    return (
                                      <option key={v} value={v} disabled={used}>
                                        {v}
                                        {used ? ' (used)' : ''}
                                      </option>
                                    );
                                  })}
                              </select>
                            )}
                          </td>
                          <td>{final !== undefined ? `${final} (${signed(mod(final))})` : '—'}</td>
                          {cls && STANDARD_ARRAY_BY_CLASS[cls.id] && (
                            <td>
                              <PriorityBadge p={abilityPriority(cls.id, a)} />
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              {!cls || !bg ? (
                <p className="muted">Choose a class and background first.</p>
              ) : (
                <>
                  <fieldset>
                    <legend>
                      {cls.name} skills: choose {cls.skills.count}
                    </legend>
                    <div className="toggle-grid">
                      {(cls.skills.from === 'any' ? SKILLS.map((s) => s.id) : cls.skills.from).map(
                        (id) => {
                          const fromBg = bgSkills.includes(id as SkillId);
                          return (
                            <label key={id} className="block">
                              <input
                                type="checkbox"
                                disabled={fromBg}
                                checked={fromBg || ownClassSkills.includes(id as SkillId)}
                                onChange={() =>
                                  set({
                                    classSkills: toggle(
                                      ownClassSkills,
                                      id as SkillId,
                                      cls.skills.count,
                                    ),
                                  })
                                }
                              />{' '}
                              <span className="toggle-name">{skillName(id)}</span>
                              <span className="toggle-meta">
                                {fromBg ? 'Background' : skillAbility(id)}
                              </span>
                            </label>
                          );
                        },
                      )}
                    </div>
                  </fieldset>
                  {sp?.skillChoice && (
                    <label className="field">
                      <span>{sp.name}: one more skill</span>
                      <select
                        value={b.speciesSkill ?? ''}
                        onChange={(e) =>
                          set({ speciesSkill: (e.target.value || undefined) as SkillId })
                        }
                      >
                        <option value="">Choose…</option>
                        {(sp.skillChoice === 'any' ? SKILLS.map((s) => s.id) : sp.skillChoice).map(
                          (id) => (
                            <option key={id} value={id}>
                              {skillName(id)}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                  )}
                  {skilledFeat && (
                    <fieldset>
                      <legend>Skilled feat: three more skills</legend>
                      <div className="toggle-grid">
                        {SKILLS.map((s) => (
                          <label key={s.id} className="block">
                            <input
                              type="checkbox"
                              checked={(b.skilledSkills ?? []).includes(s.id)}
                              onChange={() =>
                                set({ skilledSkills: toggle(b.skilledSkills ?? [], s.id, 3) })
                              }
                            />{' '}
                            <span className="toggle-name">{s.name}</span>
                            <span className="toggle-meta">{skillAbility(s.id)}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {cls.expertise && (
                    <fieldset>
                      <legend>Expertise: choose {cls.expertise} of your skills</legend>
                      <div className="toggle-grid">
                        {[
                          ...bgSkills,
                          ...ownClassSkills,
                          ...(b.speciesSkill ? [b.speciesSkill] : []),
                          ...(b.skilledSkills ?? []),
                        ].map((id) => (
                          <label key={id} className="block">
                            <input
                              type="checkbox"
                              checked={(b.expertise ?? []).includes(id)}
                              onChange={() =>
                                set({
                                  expertise: toggle(b.expertise ?? [], id, cls.expertise ?? 0),
                                })
                              }
                            />{' '}
                            {skillName(id)}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </>
              )}
            </>
          )}

          {step === 5 &&
            (() => {
              const counts = b.classId ? spellCounts(b as CharacterBuild) : null;
              const mi =
                b.classId && b.backgroundId ? magicInitiateList(b as CharacterBuild) : null;
              if (!cls) return <p className="muted">Choose a class first.</p>;
              if (!counts?.cantrips && !counts?.prepared && !mi) {
                return (
                  <p className="muted">
                    {cls.name}s don’t pick spells at level 1. Nothing to do here — go on to
                    Languages.
                  </p>
                );
              }
              const cantrips = b.cantrips ?? [];
              const spells = b.spells ?? [];
              const book = b.spellbook ?? [];
              const miState = b.magicInitiate ?? {
                list: (mi && mi !== 'choose' ? mi : 'cleric') as 'cleric' | 'druid' | 'wizard',
                cantrips: [],
                spell: '',
                ability: 'wis' as const,
              };
              const setMi = (patch: Partial<typeof miState>) =>
                set({ magicInitiate: { ...miState, ...patch } });
              return (
                <>
                  {preview?.spellcasting || cls.spellcasting ? (
                    <p className="small muted">
                      {cls.name} spellcasting uses{' '}
                      {ABILITY_NAMES[cls.spellcasting?.ability ?? 'int']}. At level 1 you have{' '}
                      {cls.spellcasting?.slots} level 1{' '}
                      {cls.spellcasting?.pact ? 'Pact slot' : 'spell slots'}.
                    </p>
                  ) : null}
                  {counts && counts.cantrips > 0 && (
                    <SpellPicker
                      label={`${cls.name} cantrips`}
                      options={spellsFor(cls.id, 0)}
                      selected={cantrips}
                      max={counts.cantrips}
                      onChange={(ids) => set({ cantrips: ids })}
                    />
                  )}
                  {counts && counts.spellbook > 0 && (
                    <SpellPicker
                      label="Spellbook: level 1 Wizard spells"
                      options={spellsFor('wizard', 1)}
                      selected={book}
                      max={counts.spellbook}
                      onChange={(ids) =>
                        set({ spellbook: ids, spells: spells.filter((x) => ids.includes(x)) })
                      }
                    />
                  )}
                  {counts && counts.prepared > 0 && (
                    <SpellPicker
                      label={
                        counts.spellbook
                          ? 'Prepared from your spellbook'
                          : `${cls.name} level 1 spells`
                      }
                      options={
                        counts.spellbook
                          ? spellsFor('wizard', 1).filter((s) => book.includes(s.id))
                          : spellsFor(cls.id, 1)
                      }
                      selected={spells}
                      max={counts.prepared}
                      onChange={(ids) => set({ spells: ids })}
                    />
                  )}
                  {mi && (
                    <fieldset>
                      <legend>Magic Initiate feat</legend>
                      <div className="row">
                        <label>
                          Spell list{' '}
                          <select
                            value={miState.list}
                            disabled={mi !== 'choose'}
                            onChange={(e) =>
                              setMi({
                                list: e.target.value as typeof miState.list,
                                cantrips: [],
                                spell: '',
                              })
                            }
                          >
                            {MAGIC_INITIATE_LISTS.map((l) => (
                              <option key={l} value={l}>
                                {l[0]?.toUpperCase()}
                                {l.slice(1)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Spellcasting ability{' '}
                          <select
                            value={miState.ability}
                            onChange={(e) =>
                              setMi({ ability: e.target.value as 'int' | 'wis' | 'cha' })
                            }
                          >
                            <option value="int">Intelligence</option>
                            <option value="wis">Wisdom</option>
                            <option value="cha">Charisma</option>
                          </select>
                        </label>
                      </div>
                      <SpellPicker
                        label="Two cantrips"
                        options={spellsFor(miState.list, 0).filter((s) => !cantrips.includes(s.id))}
                        selected={miState.cantrips}
                        max={2}
                        onChange={(ids) => setMi({ cantrips: ids })}
                      />
                      <SpellPicker
                        label="One level 1 spell (once per Long Rest without a slot)"
                        options={spellsFor(miState.list, 1)}
                        selected={miState.spell ? [miState.spell] : []}
                        max={1}
                        onChange={(ids) => setMi({ spell: ids[0] ?? '' })}
                      />
                    </fieldset>
                  )}
                </>
              );
            })()}

          {step === 6 && (
            <>
              <fieldset>
                <legend>You know Common. Choose two more languages.</legend>
                <div className="toggle-grid">
                  {STANDARD_LANGUAGES.map((l) => (
                    <label key={l} className="block">
                      <input
                        type="checkbox"
                        checked={b.languages.includes(l)}
                        onChange={() =>
                          set({
                            languages: b.languages.includes(l)
                              ? b.languages.filter((x) => x !== l)
                              : b.languages.length < 2
                                ? [...b.languages, l]
                                : b.languages,
                          })
                        }
                      />{' '}
                      <span className="toggle-name">{l}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="field">
                <span>Alignment (optional)</span>
                <select
                  value={b.alignment ?? ''}
                  onChange={(e) => set({ alignment: e.target.value || undefined })}
                >
                  <option value="">—</option>
                  {ALIGNMENTS.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
            </>
          )}

          {STEPS[step]?.id === 'wish' && (
            <>
              <p className="lead small">
                <strong>Optional.</strong> Is there a magic item your character dreams of? Pick up
                to {MAX_WISHES} from the SRD list, or describe your own idea. Your DM sees your
                wishes (other players don&rsquo;t) and may weave one into the story for you to find.
                You can skip this and add wishes later on your character sheet.
              </p>
              <WishPicker campaignId={campaignId} actorId={actorId} mode="owner" />
            </>
          )}

          {step === REVIEW && (
            <>
              {problems.length > 0 ? (
                <>
                  <p className="review-lead">
                    Almost there — {problems.length} choice{problems.length > 1 ? 's' : ''} still to
                    make:
                  </p>
                  <ul className="review-list">
                    {problems.map((p) => (
                      <li key={p.field + p.message}>
                        <span className="review-icon" aria-hidden="true">
                          !
                        </span>
                        <span className="review-text">{p.message}</span>
                        <button
                          type="button"
                          className="review-fix"
                          onClick={() =>
                            setStep(
                              Math.max(
                                0,
                                STEPS.findIndex((s) =>
                                  (s.fields as readonly string[]).includes(p.field),
                                ),
                              ),
                            )
                          }
                        >
                          Fix <Icon name="arrow-right" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="review-ready">
                  <span className="review-icon ok" aria-hidden="true">
                    <Icon name="check" />
                  </span>
                  <div>
                    <strong>Everything is chosen.</strong>
                    <p className="muted small">Check the summary on the right, then save.</p>
                  </div>
                </div>
              )}
              <div className="review-save">
                <button
                  type="button"
                  className="primary"
                  disabled={problems.length > 0 || saving}
                  onClick={() => void save()}
                  data-testid="builder-save"
                >
                  {saving ? 'Saving…' : 'Save character'}
                </button>
                <Link href={back}>Cancel</Link>
              </div>
              {error && (
                <p role="alert" className="alert">
                  {error}
                </p>
              )}
            </>
          )}

          {stepProblems(step).length > 0 && step !== REVIEW && (
            <ul className="step-todo small">
              {stepProblems(step).map((p) => (
                <li key={p.field + p.message}>{p.message}</li>
              ))}
            </ul>
          )}
          <div className="builder-nav">
            <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)}>
              <Icon name="arrow-left" /> Back
            </button>
            {step < STEPS.length - 1 && (
              <button type="button" className="primary" onClick={() => setStep(step + 1)}>
                Next: {STEPS[step + 1]?.label} <Icon name="arrow-right" />
              </button>
            )}
          </div>
        </section>

        <aside className="card stack small builder-summary" aria-label="Character summary">
          <div className="summary-hero">
            <CharacterPortrait
              campaignId={campaignId}
              portraitAssetId={loaded.portraitAssetId}
              classLabel={cls?.id}
              size={64}
              name={loaded.name}
            />
            <div>
              <span className="eyebrow">Level 1</span>
              <h2 className="summary-name">{loaded.name}</h2>
            </div>
          </div>
          <PortraitUpload
            campaignId={campaignId}
            actorId={actorId}
            hasPortrait={!!loaded.portraitAssetId}
            onDone={() => setPortraitTick((n) => n + 1)}
            compact
          />
          <dl className="summary-list">
            <dt>Class</dt>
            <dd>{cls?.name ?? <span className="muted">Not chosen</span>}</dd>
            <dt>Background</dt>
            <dd>{bg?.name ?? <span className="muted">Not chosen</span>}</dd>
            <dt>Species</dt>
            <dd>{sp?.name ?? <span className="muted">Not chosen</span>}</dd>
          </dl>
          {preview ? (
            <>
              <div className="summary-stats">
                <div>
                  <span className="stat-value">{preview.hpMax}</span>
                  <span className="stat-label">HP</span>
                </div>
                <div title={preview.armorClassNote}>
                  <span className="stat-value">{preview.armorClass}</span>
                  <span className="stat-label">AC</span>
                </div>
                <div>
                  <span className="stat-value">{signed(preview.initiative)}</span>
                  <span className="stat-label">Init</span>
                </div>
                <div>
                  <span className="stat-value">{preview.speed}</span>
                  <span className="stat-label">Speed</span>
                </div>
              </div>
              <div className="summary-abilities">
                {ABILITIES.map((a) => (
                  <div key={a}>
                    <span className="stat-label">{a.toUpperCase()}</span>
                    <span className="stat-value">{preview.scores[a]}</span>
                    <span className="stat-mod">
                      {signed(Math.floor((preview.scores[a] - 10) / 2))}
                    </span>
                  </div>
                ))}
              </div>
              <p>
                <strong>Passive Perception</strong> {preview.passivePerception}
                {preview.spellcasting && (
                  <>
                    {' '}
                    · <strong>Spells</strong> DC {preview.spellcasting.saveDc}, attack{' '}
                    {signed(preview.spellcasting.attackBonus)}
                  </>
                )}
              </p>
              {preview.attacks.length > 0 && (
                <ul className="summary-attacks">
                  {preview.attacks.map((x) => (
                    <li key={x.name}>
                      <span>{x.name}</span>
                      <span>
                        {signed(x.bonus)} · {x.damage}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="muted">
              HP, AC and ability scores appear here once every choice is made.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

const PRIORITY_TEXT: Record<AbilityPriority, string> = {
  main: 'Main',
  good: 'Important',
  useful: 'Useful',
  low: 'Least needed',
};

const PRIORITY_SENTENCE: Record<AbilityPriority, string> = {
  main: 'your main ability',
  good: 'an important ability',
  useful: 'a useful ability',
  low: 'the least needed ability',
};

function PriorityBadge({ p }: { p: AbilityPriority | null }) {
  if (!p) return null;
  return <span className={`ability-prio prio-${p}`}>{PRIORITY_TEXT[p]}</span>;
}

/** An ability's name with a pop-up (hover or keyboard focus) explaining what it does. */
function AbilityTip({
  ability: a,
  classId,
  className,
  saves,
}: {
  ability: Ability;
  classId?: string | undefined;
  className?: string | undefined;
  saves?: readonly Ability[] | undefined;
}) {
  const info = ABILITY_INFO[a];
  const p = classId ? abilityPriority(classId, a) : null;
  const id = `ability-tip-${a}`;
  return (
    <span className="ability-tip" tabIndex={0} aria-describedby={id}>
      {info.name}{' '}
      <span className="ability-tip-i" aria-hidden="true">
        <Icon name="info" />
      </span>
      <span role="tooltip" id={id} className="ability-tip-pop">
        <strong>{info.name}</strong> <em>· {info.measures}</em>
        <span>{info.uses}</span>
        <span className="muted">
          {info.skills.length ? `Skills: ${info.skills.join(', ')}.` : 'No skills use it.'}
        </span>
        {className && p && (
          <span className={`ability-tip-class prio-${p}`}>
            For a {className} this is {PRIORITY_SENTENCE[p]}
            {saves?.includes(a) ? ', and you are trained in its saving throws' : ''}.
          </span>
        )}
      </span>
    </span>
  );
}

/**
 * A short list of options as pick-cards (owner request 2026-11-24): a dropdown grows as wide as
 * its longest "name — what it does" line and spilled over the page; cards wrap in the box.
 */
function OptionCards({
  label,
  name,
  options,
  value,
  onChange,
}: {
  label: string;
  name: string;
  options: readonly { id: string; name: string; summary: string }[];
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  return (
    <fieldset className="plain-fieldset option-cards">
      <legend>{label}</legend>
      <div className="option-cards-grid">
        {options.map((o) => (
          <label key={o.id} className="option-card" data-picked={value === o.id}>
            <input
              type="radio"
              name={name}
              value={o.id}
              checked={value === o.id}
              onChange={() => onChange(o.id)}
            />
            <strong>{o.name}</strong>
            <span className="small muted">{o.summary}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
