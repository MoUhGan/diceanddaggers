'use client';

import {
  ABILITIES,
  CharacterResponse,
  missingFields,
  type CharacterListEntry,
  type CharacterSheet,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  FIELD_TEXT,
  STATUS_TEXT,
  nextStep,
} from '../../../../../features/characters/character-labels';
import { callGameApi, GameApiError } from '../../../../../lib/game-api';

/**
 * One character (T2.03). Read-only for now: the editor replaces the sheet section in T2.04.
 * Owners and the DM get the full sheet and the readiness checklist; others the summary.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; entry: CharacterListEntry };

const ABILITY_TEXT = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
} as const;
const HEALTH_TEXT = { healthy: 'Healthy', wounded: 'Wounded', down: 'Down' } as const;

export function CharacterView({ campaignId, actorId }: { campaignId: string; actorId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}`,
      );
      setState({ kind: 'ready', entry: CharacterResponse.parse(json).data });
    } catch (err) {
      setState(
        err instanceof GameApiError && err.failure.status === 404
          ? { kind: 'missing' }
          : { kind: 'error' },
      );
    }
  }, [campaignId, actorId]);
  useEffect(() => {
    void load();
  }, [load]);

  const back = (
    <nav aria-label="Breadcrumb" className="breadcrumbs">
      <Link href={`/campaigns/${encodeURIComponent(campaignId)}/characters`}>Characters</Link>
    </nav>
  );
  if (state.kind === 'loading') return <p className="muted">Loading character…</p>;
  if (state.kind === 'missing') {
    return (
      <div>
        {back}
        <h1>Character not found</h1>
        <p>It may not exist, or you cannot see it.</p>
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <div>
        {back}
        <p role="alert" className="alert">
          Could not load this character. Try again shortly.
        </p>
      </div>
    );
  }
  const e = state.entry;
  if (e.view === 'summary') {
    return (
      <div data-testid="character-summary">
        {back}
        <h1>{e.summary.name}</h1>
        <p className="muted">Played by {e.summary.ownerDisplayName}</p>
        <p>
          Condition: <strong>{HEALTH_TEXT[e.summary.healthBand]}</strong>
        </p>
      </div>
    );
  }
  return (
    <>
      {back}
      <Sheet s={e.sheet} />
    </>
  );
}

function Sheet({ s }: { s: CharacterSheet }) {
  const missing = missingFields(s.completenessProfile, s);
  const show = (v: string | number | null) => (v === null || v === '' ? '—' : String(v));
  return (
    <div data-testid="character-sheet">
      <h1 data-testid="character-name">{s.name}</h1>
      <p className="chips">
        <span className="chip" data-testid="character-status" data-status={s.status}>
          {STATUS_TEXT[s.status]}
        </span>
        <span className="muted small">Played by {s.ownerDisplayName}</span>
      </p>
      <p>{nextStep(s.status)}</p>
      {s.latestReview?.note && (
        <p className="notice" data-testid="review-note">
          DM note: {s.latestReview.note}
        </p>
      )}

      {missing.length > 0 && (
        <section className="card" aria-labelledby="missing-heading">
          <h2 id="missing-heading">Still needed before it can be marked ready</h2>
          <ul data-testid="missing-fields">
            {missing.map((f) => (
              <li key={f}>{FIELD_TEXT[f] ?? f}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="card" aria-labelledby="sheet-heading">
        <h2 id="sheet-heading">Sheet</h2>
        <p className="muted small">Editing arrives in the next update.</p>
        <dl className="sheet-grid">
          <dt>Class or role</dt>
          <dd>{show(s.classLabel)}</dd>
          <dt>Species</dt>
          <dd>{show(s.speciesLabel)}</dd>
          <dt>Background</dt>
          <dd>{show(s.backgroundLabel)}</dd>
          <dt>Level</dt>
          <dd>{show(s.level)}</dd>
          {ABILITIES.map((a) => (
            <div key={a} className="contents">
              <dt>{ABILITY_TEXT[a]}</dt>
              <dd>{show(s.abilityScores[a] ?? null)}</dd>
            </div>
          ))}
          <dt>Hit points</dt>
          <dd>
            {s.hpCurrent} / {s.hpMax}
            {s.tempHp > 0 ? ` (+${s.tempHp} temporary)` : ''}
          </dd>
          <dt>Armor Class</dt>
          <dd>{show(s.armorClass)}</dd>
          <dt>Walking speed</dt>
          <dd>{show(s.speed.walk ?? null)}</dd>
          <dt>Size</dt>
          <dd>{show(s.size)}</dd>
        </dl>
        {s.appearance && (
          <>
            <h3>Appearance</h3>
            <p className="pre-line">{s.appearance}</p>
          </>
        )}
        {s.backstory && (
          <>
            <h3>Backstory &amp; personality</h3>
            <p className="pre-line">{s.backstory}</p>
          </>
        )}
      </section>
    </div>
  );
}
