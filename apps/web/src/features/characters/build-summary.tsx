'use client';

import { ABILITY_NAMES, checkBuild, deriveSheet, type CharacterBuild } from '@vtt/game-engine';
import type { CharacterSheet } from '@vtt/shared';
import Link from 'next/link';

/**
 * The character-builder side of a sheet: a link to (re)open the builder, and — when the
 * character was built with it — saves, skills, attacks, features and gear derived by the
 * same rules the server used.
 */

const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

export function BuildSummary({
  sheet,
  builderHref,
  canBuild,
}: {
  sheet: CharacterSheet;
  builderHref: string;
  canBuild: boolean;
}) {
  const build = sheet.build as CharacterBuild | null;
  const d = build && checkBuild(build).length === 0 ? deriveSheet(build) : null;

  if (!d) {
    if (!canBuild) return null;
    return (
      <section className="card stack" aria-labelledby="builder-cta">
        <h2 id="builder-cta" className="small">
          Character builder
        </h2>
        <p className="small muted">
          Build a level 1 character step by step: class, background, species and ability scores,
          with HP, AC, skills and saves worked out for you.
        </p>
        <p>
          <Link href={builderHref} className="button-link primary" data-testid="open-builder">
            Open the character builder
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section className="card stack" aria-labelledby="built-heading" data-testid="build-summary">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 id="built-heading" className="small">
          {d.speciesLabel} {d.classLabel} · {d.backgroundLabel}
        </h2>
        {canBuild && (
          <Link href={builderHref} className="button-link">
            Change in the builder
          </Link>
        )}
      </div>
      <p className="small">
        <strong>Proficiency</strong> {signed(d.proficiencyBonus)} · <strong>Initiative</strong>{' '}
        {signed(d.initiative)} · <strong>Passive Perception</strong> {d.passivePerception} ·{' '}
        <strong>Size</strong> {d.size}
        {d.darkvision ? ` · Darkvision ${d.darkvision} ft` : ''} · <strong>Hit die</strong>{' '}
        {d.hitDie}
      </p>
      <h3 className="small">Saving throws</h3>
      <ul className="sheet-stats small">
        {d.saves.map((s) => (
          <li key={s.ability}>
            {s.proficient ? '●' : '○'} {ABILITY_NAMES[s.ability]} {signed(s.bonus)}
          </li>
        ))}
      </ul>
      <h3 className="small">Skills</h3>
      <ul className="sheet-stats small">
        {d.skills.map((s) => (
          <li key={s.id}>
            {s.expertise ? '◆' : s.proficient ? '●' : '○'} {s.name} {signed(s.bonus)}
          </li>
        ))}
      </ul>
      {d.attacks.length > 0 && (
        <>
          <h3 className="small">Attacks</h3>
          <ul className="small">
            {d.attacks.map((a) => (
              <li key={a.name}>
                {a.name}: {signed(a.bonus)} to hit, {a.damage}
              </li>
            ))}
          </ul>
        </>
      )}
      {d.spellcasting && (
        <p className="small">
          <strong>Spellcasting</strong> ({ABILITY_NAMES[d.spellcasting.ability]}): save DC{' '}
          {d.spellcasting.saveDc}, attack {signed(d.spellcasting.attackBonus)}
          {d.spellcasting.cantrips ? `, ${d.spellcasting.cantrips} cantrips` : ''},{' '}
          {d.spellcasting.prepared} prepared spells, {d.spellcasting.slots} level 1{' '}
          {d.spellcasting.pact ? 'Pact slot' : 'slots'}.
        </p>
      )}
      <h3 className="small">Features and traits</h3>
      <ul className="small">
        {d.features.map((f) => (
          <li key={`${f.source}-${f.name}`}>
            <strong>{f.name}</strong> <span className="muted">({f.source})</span>
            {f.summary ? ` — ${f.summary}` : ''}
          </li>
        ))}
      </ul>
      <p className="small">
        <strong>Armor training</strong> {d.armorTraining} · <strong>Weapons</strong>{' '}
        {d.weaponProficiencies}
        {d.tools.length ? (
          <>
            {' '}
            · <strong>Tools</strong> {d.tools.join('; ')}
          </>
        ) : null}{' '}
        · <strong>Languages</strong> {d.languages.join(', ')}
      </p>
      <p className="small">
        <strong>Equipment</strong> {d.equipment.join(', ') || 'none'} · <strong>{d.gold} GP</strong>
      </p>
      {d.notes.length > 0 && (
        <p className="small muted">Still to choose with your DM: {d.notes.join(' ')}</p>
      )}
      <p className="small muted">
        Includes material from the System Reference Document 5.2.1 by Wizards of the Coast LLC
        (CC-BY-4.0).
      </p>
    </section>
  );
}
