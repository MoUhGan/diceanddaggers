'use client';

import { CampaignDetail, NEW_CAMPAIGN_NAME } from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callGameApi, describeFailure } from '../../../lib/game-api';
import type { StoryStartChoice } from '../../../features/story/story-start';
import { StoryStartCards } from '../../../features/story/story-start-cards';

/**
 * New campaign (owner request 2026-11-24): the first and only question is how to start the
 * story. Picking a card creates the campaign as a draft and opens that path on the Story page;
 * the campaign takes its name and description from the story when the story is saved.
 *
 * One Idempotency-Key per visit, so a double click can never create two campaigns.
 */
export function NewCampaignForm() {
  const router = useRouter();
  const [busy, setBusy] = useState<StoryStartChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idemKey = useRef(crypto.randomUUID());

  const pick = async (choice: StoryStartChoice) => {
    if (busy) return;
    setBusy(choice);
    setError(null);
    try {
      const { json } = await callGameApi('/api/campaigns', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idemKey.current },
        body: JSON.stringify({ name: NEW_CAMPAIGN_NAME }),
      });
      const created = CampaignDetail.parse((json as { data: unknown }).data);
      router.push(`/campaigns/${created.id}/story?start=${choice}`);
    } catch (err) {
      setError(describeFailure(err));
      setBusy(null);
    }
  };

  return (
    <div className="stack new-campaign">
      <StoryStartCards busy={busy} onPick={(c) => void pick(c)} />
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p className="hint">
        The campaign takes its name from your story&rsquo;s title. It stays a draft until you
        activate it.
      </p>
    </div>
  );
}
