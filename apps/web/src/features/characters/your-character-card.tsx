'use client';

import { CharacterListResponse, Me, type CharacterSheet } from '@vtt/shared';
import Link from 'next/link';
import { BringCharacter } from './bring-character';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../lib/game-api';
import { STATUS_TEXT, nextStep, primaryCharacter } from './character-labels';

/**
 * "Your character" on the campaign home (T2.03, UI_UX_SPEC.md §6): a player with no
 * character is sent to create one, not to the map. Players only.
 */
export function YourCharacterCard({ campaignId }: { campaignId: string }) {
  const [pc, setPc] = useState<CharacterSheet | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const base = `/campaigns/${encodeURIComponent(campaignId)}`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([callGameApi('/api/me'), callGameApi(`/api${base}/actors?kind=pc`)])
      .then(([me, list]) => {
        const myId = Me.parse((me.json as { data: unknown }).data).profileId;
        const mine = CharacterListResponse.parse(list.json).data.flatMap((e) =>
          e.view === 'full' && e.sheet.ownerProfileId === myId ? [e.sheet] : [],
        );
        if (!cancelled) setPc(primaryCharacter(mine));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [base]);

  if (failed) return null; // the Characters link still works
  if (pc === undefined) return null;
  return (
    <section className="card" aria-labelledby="your-character-heading" data-testid="your-character">
      <h2 id="your-character-heading">Your character</h2>
      {pc === null ? (
        <>
          <p>You need a character before you can join the game.</p>
          <Link href={`${base}/characters`} className="button-link primary">
            Create a new character
          </Link>
          <BringCharacter campaignId={campaignId} heading="…or use one you already have" />
        </>
      ) : (
        <>
          <p>
            <strong>{pc.name}</strong> <span className="chip">{STATUS_TEXT[pc.status]}</span>
          </p>
          <p className="muted">{nextStep(pc.status)}</p>
          <Link href={`${base}/characters/${pc.id}`} className="button-link primary">
            {pc.status === 'ready' || pc.status === 'approved'
              ? 'Open character'
              : 'Continue character'}
          </Link>{' '}
          <Link href={`${base}/characters`}>All your characters</Link>
        </>
      )}
    </section>
  );
}
