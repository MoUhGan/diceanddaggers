'use client';

import { CharacterResponse, MyCharactersResponse, type MyCharacter } from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { ClassPortrait } from './class-portraits/ClassPortrait';

/**
 * "Use one of your existing characters" (owner request 2026-11-18): when someone joins a
 * campaign, they can bring a COPY of a character they already made in another campaign.
 * The copy starts as a draft here (the DM's review rules apply); the original stays put.
 */
export function BringCharacter({
  campaignId,
  heading = 'Use one of your existing characters',
}: {
  campaignId: string;
  heading?: string;
}) {
  const router = useRouter();
  const [list, setList] = useState<MyCharacter[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    callGameApi('/api/me/characters')
      .then(({ json }) => {
        if (!live) return;
        // Characters from my OTHER campaigns, newest first (retired ones left out).
        setList(
          MyCharactersResponse.parse(json).data.filter(
            (c) => c.campaign.id !== campaignId && c.status !== 'retired',
          ),
        );
      })
      .catch(() => {
        if (live) setList([]);
      });
    return () => {
      live = false;
    };
  }, [campaignId]);

  if (!list || list.length === 0) return null;

  const bring = async (c: MyCharacter) => {
    setBusy(c.id);
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/actors/import`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceActorId: c.id }),
        },
      );
      const d = CharacterResponse.parse(json).data;
      const id = d.view === 'full' ? d.sheet.id : d.summary.id;
      router.push(`/campaigns/${encodeURIComponent(campaignId)}/characters/${id}?brought=1`);
    } catch (err) {
      setError(describeFailure(err));
      setBusy(null);
    }
  };

  return (
    <div className="bring-character stack" data-testid="bring-character">
      <h3>{heading}</h3>
      <p className="muted small">
        Bring a copy of a character you made in another campaign. It arrives here as a draft — your
        original stays where it is.
      </p>
      <ul className="plain bring-grid">
        {list.map((c) => (
          <li key={c.id} className="bring-card">
            <ClassPortrait className={c.classLabel} size={64} />
            <div className="bring-body">
              <strong>{c.name}</strong>
              <span className="muted small">
                {[c.classLabel, c.level !== null ? `Level ${c.level}` : null]
                  .filter(Boolean)
                  .join(' · ') || 'No class yet'}
              </span>
              <span className="muted small">from {c.campaign.name}</span>
            </div>
            <button
              type="button"
              className="primary"
              disabled={busy !== null}
              onClick={() => void bring(c)}
            >
              {busy === c.id ? 'Bringing…' : 'Use this character'}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
    </div>
  );
}
