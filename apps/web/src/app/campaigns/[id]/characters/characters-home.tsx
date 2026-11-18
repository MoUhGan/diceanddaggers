'use client';

import { CharacterResponse, type CharacterSheet } from '@vtt/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Field, FormError } from '../../../_components/field';
import { STATUS_TEXT, nextStep } from '../../../../features/characters/character-labels';
import {
  useCampaignCharacters,
  type CampaignCharacters,
} from '../../../../features/characters/use-campaign-characters';
import { callGameApi, describeFailure } from '../../../../lib/game-api';
import { BringCharacter } from '../../../../features/characters/bring-character';
import { CharacterPortrait } from '../../../../features/characters/character-portrait';

/**
 * My Characters (UI_UX_SPEC.md §6.1) — T2.03. Players see their own characters and can start
 * one; the DM (and a co-DM with "manage all characters") also see every player's character.
 * Other members appear as summaries. Selecting a character for play arrives with T2.09.
 */
export function CharactersHome({
  campaignId,
  deleted = false,
}: {
  campaignId: string;
  /** Just deleted a character (shows a notice). */
  deleted?: boolean;
}) {
  const { state, reload } = useCampaignCharacters(campaignId);

  if (state.kind === 'loading') return <p className="muted">Loading characters…</p>;
  if (state.kind === 'missing') {
    return (
      <div>
        <h1>Campaign not found</h1>
        <p>It may have been deleted, or you are not a member of it.</p>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <p role="alert" className="alert">
        Could not load characters. Try again shortly.
      </p>
    );
  }
  const d = state.data;
  const c = d.campaign;
  const role = c.myRole;
  const mayCreate =
    c.status !== 'archived' &&
    role !== 'spectator' &&
    (role !== 'player' || c.settings.characters.creationAllowed);
  const oneOnly = !c.settings.characters.allowMultiplePlayerCharacters;
  const hasLive = d.mine.some((x) => x.status !== 'retired');

  return (
    <>
      <nav aria-label="Breadcrumb" className="breadcrumbs">
        <Link href="/campaigns">Campaigns</Link> / <Link href={`/campaigns/${c.id}`}>{c.name}</Link>{' '}
        / <span aria-current="page">Characters</span>
      </nav>
      <h1>Characters</h1>
      {deleted && (
        <p role="status" className="notice">
          Character deleted.
        </p>
      )}

      {role !== 'spectator' && (
        <section className="card" aria-labelledby="mine-heading">
          <h2 id="mine-heading">Your characters</h2>
          {d.mine.length === 0 ? (
            <p className="muted" data-testid="no-characters">
              {role === 'player'
                ? 'You have no character in this campaign yet.'
                : 'You have no characters of your own here. As the DM you do not need one.'}
            </p>
          ) : (
            <ul className="plain char-grid" data-testid="my-characters">
              {d.mine.map((x) => (
                <CharacterCard
                  key={x.id}
                  campaignId={c.id}
                  sheet={x}
                  canPick={c.status !== 'archived'}
                  onPicked={reload}
                />
              ))}
            </ul>
          )}
          {mayCreate && !(oneOnly && hasLive && role === 'player') && (
            <>
              <BringCharacter campaignId={c.id} />
              <CreateCharacter campaignId={c.id} first={d.mine.length === 0} />
            </>
          )}
          {role === 'player' && !c.settings.characters.creationAllowed && (
            <p className="muted">The DM creates characters in this campaign.</p>
          )}
        </section>
      )}

      <ReviewQueue data={d} />
      <Party data={d} />
    </>
  );
}

function CharacterCard({
  campaignId,
  sheet,
  canPick,
  onPicked,
}: {
  campaignId: string;
  sheet: CharacterSheet;
  canPick: boolean;
  onPicked: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const details = [sheet.classLabel, sheet.level !== null ? `level ${sheet.level}` : null]
    .filter(Boolean)
    .join(', ');
  const pickable =
    canPick && !sheet.isSelected && sheet.status !== 'rejected' && sheet.status !== 'retired';
  // Choosing which character to play (T2.09). It does not make a draft playable by itself.
  const pick = async () => {
    setBusy(true);
    setError(null);
    try {
      await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(sheet.id)}/select`,
        { method: 'POST' },
      );
      await onPicked();
    } catch (err) {
      setError(describeFailure(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li
      data-character-id={sheet.id}
      data-status={sheet.status}
      className={`char-tile${sheet.isSelected ? ' playing' : ''}`}
    >
      <Link href={`/campaigns/${campaignId}/characters/${sheet.id}`} className="char-tile-link">
        <CharacterPortrait
          campaignId={campaignId}
          portraitAssetId={sheet.portraitAssetId}
          classLabel={sheet.classLabel}
          size={64}
          name={sheet.name}
        />
        <span className="char-tile-text">
          <strong>{sheet.name}</strong>
          <span className="muted small">{details || 'No class yet'}</span>
        </span>
      </Link>
      <span className="char-tile-badges">
        <span className={`chip status-${sheet.status}`}>{STATUS_TEXT[sheet.status]}</span>
        {sheet.isSelected && <span className="chip chip-accent">★ Playing</span>}
      </span>
      <span className="small muted">{nextStep(sheet.status)}</span>
      {pickable && (
        <button type="button" className="primary" disabled={busy} onClick={() => void pick()}>
          {busy ? 'Choosing…' : `▶ Play ${sheet.name}`}
        </button>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </li>
  );
}

function CreateCharacter({ campaignId, first }: { campaignId: string; first: boolean }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per intent: a retried submit cannot create a second character.
  const [idem, setIdem] = useState(() => crypto.randomUUID());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': idem },
          body: JSON.stringify({ name: name.trim() }),
        },
      );
      const d = CharacterResponse.parse(json).data;
      const id = d.view === 'full' ? d.sheet.id : d.summary.id;
      router.push(`/campaigns/${campaignId}/characters/${id}`);
    } catch (err) {
      setError(describeFailure(err));
      setIdem(crypto.randomUUID());
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="stack" aria-labelledby="create-heading">
      <h3 id="create-heading">{first ? 'Create your character' : 'Create another character'}</h3>
      <FormError message={error} />
      <Field
        id="new-character-name"
        label="Character name"
        hint="You can fill in everything else on the next page. It saves as a draft."
        value={name}
        maxLength={80}
        required
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy || !name.trim()}>
        {busy ? 'Creating…' : 'Create character'}
      </button>
    </form>
  );
}

/** Characters waiting for this reviewer (T2.11): owner DM, or co-DM with the review grant. */
function ReviewQueue({ data }: { data: CampaignCharacters }) {
  const c = data.campaign;
  if (!c.canReviewCharacters) return null;
  const waiting = [
    ...data.others.flatMap((e) => (e.view === 'full' ? [e.sheet] : [])),
    ...(c.isOwner ? data.mine : []), // the owner DM may review their own; a co-DM may not
  ].filter((x) => x.status === 'pending_review');
  return (
    <section className="card" aria-labelledby="review-queue-heading">
      <h2 id="review-queue-heading">Waiting for your review</h2>
      {waiting.length === 0 ? (
        <p className="muted" data-testid="review-queue-empty">
          Nothing to review right now.
        </p>
      ) : (
        <ul className="plain stack" data-testid="review-queue">
          {waiting.map((x) => (
            <li key={x.id} data-character-id={x.id}>
              <Link href={`/campaigns/${c.id}/characters/${x.id}`}>
                <strong>{x.name}</strong>
              </Link>{' '}
              <span className="muted">({x.ownerDisplayName})</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Everyone else's characters: full rows for the DM, otherwise name and a health band. */
function Party({ data }: { data: CampaignCharacters }) {
  if (data.others.length === 0) return null;
  const c = data.campaign;
  return (
    <section className="card" aria-labelledby="party-heading">
      <h2 id="party-heading">Player characters</h2>
      <ul className="plain char-grid" data-testid="party-characters">
        {data.others.map((e) =>
          e.view === 'full' ? (
            <li key={e.sheet.id} data-character-id={e.sheet.id} className="char-tile">
              <Link href={`/campaigns/${c.id}/characters/${e.sheet.id}`} className="char-tile-link">
                <CharacterPortrait
                  campaignId={c.id}
                  portraitAssetId={e.sheet.portraitAssetId}
                  classLabel={e.sheet.classLabel}
                  size={64}
                  name={e.sheet.name}
                />
                <span className="char-tile-text">
                  <strong>{e.sheet.name}</strong>
                  <span className="muted small">
                    {[e.sheet.classLabel, e.sheet.level ? `level ${e.sheet.level}` : null]
                      .filter(Boolean)
                      .join(', ') || 'No class yet'}
                  </span>
                  <span className="muted small">Played by {e.sheet.ownerDisplayName}</span>
                </span>
              </Link>
              <span className="char-tile-badges">
                <span className={`chip status-${e.sheet.status}`}>
                  {STATUS_TEXT[e.sheet.status]}
                </span>
                {e.sheet.isSelected && <span className="chip chip-accent">★ Playing</span>}
              </span>
            </li>
          ) : (
            <li key={e.summary.id} data-character-id={e.summary.id} className="char-tile">
              <span className="char-tile-link">
                <CharacterPortrait
                  campaignId={c.id}
                  portraitAssetId={e.summary.portraitAssetId}
                  classLabel={e.summary.classLabel}
                  size={64}
                  name={e.summary.name}
                />
                <span className="char-tile-text">
                  <strong>{e.summary.name}</strong>
                  <span className="muted small">{e.summary.classLabel ?? 'Adventurer'}</span>
                  <span className="muted small">Played by {e.summary.ownerDisplayName}</span>
                </span>
              </span>
              {e.summary.isSelected && (
                <span className="char-tile-badges">
                  <span className="chip chip-accent">★ Playing</span>
                </span>
              )}
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
