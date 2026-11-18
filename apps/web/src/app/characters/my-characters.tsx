'use client';

import { MyCharactersResponse, type MyCharacter } from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CharacterPortrait } from '../../features/characters/character-portrait';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * "Your characters" (owner request 2026-11-18): the signed-in person's own characters
 * across all their campaigns, as cards; each opens the character in its campaign.
 */

const STATUS: Record<MyCharacter['status'], string> = {
  draft: 'Draft',
  ready: 'Ready',
  pending_review: 'Waiting for review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  retired: 'Retired',
};

export function MyCharacters() {
  const [list, setList] = useState<MyCharacter[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    callGameApi('/api/me/characters')
      .then(({ json }) => {
        if (live) setList(MyCharactersResponse.parse(json).data);
      })
      .catch((err: unknown) => {
        if (live) setError(describeFailure(err));
      });
    return () => {
      live = false;
    };
  }, []);

  if (error) {
    return (
      <p role="alert" className="alert">
        {error}
      </p>
    );
  }
  if (!list) return <p className="muted">Loading your characters…</p>;
  if (list.length === 0) {
    return (
      <section className="card empty-state">
        <h2>No characters yet</h2>
        <p className="muted">
          Characters belong to a campaign. Open a campaign you play in, go to{' '}
          <strong>Characters</strong>, and create one — the character builder walks you through it.
        </p>
        <Link href="/campaigns" className="button-link primary">
          Go to your campaigns
        </Link>
      </section>
    );
  }

  return (
    <ul className="plain character-grid">
      {list.map((c) => {
        const archived = c.campaign.status === 'archived';
        return (
          <li key={c.id} className={`character-card${archived ? ' is-archived' : ''}`}>
            <Link
              href={`/campaigns/${c.campaign.id}/characters/${c.id}`}
              className="character-card-link"
            >
              <CharacterPortrait
                campaignId={c.campaign.id}
                portraitAssetId={c.portraitAssetId}
                classLabel={c.classLabel}
                size={64}
              />
              <span className="character-card-body">
                <strong className="character-card-name">{c.name}</strong>
                <span className="muted small">
                  {[c.classLabel, c.level !== null ? `Level ${c.level}` : null]
                    .filter(Boolean)
                    .join(' · ') || 'No class yet'}
                </span>
                <span className="chips">
                  <span className="chip">{STATUS[c.status]}</span>
                  {c.isSelected && <span className="chip chip-accent">Playing</span>}
                  {archived && <span className="chip chip-muted">Archived campaign</span>}
                </span>
              </span>
            </Link>
            <Link href={`/campaigns/${c.campaign.id}`} className="character-card-campaign small">
              ⚔ {c.campaign.name}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
