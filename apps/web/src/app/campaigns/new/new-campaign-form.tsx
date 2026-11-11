'use client';

import { CAMPAIGN_DESCRIPTION_MAX, CampaignDetail } from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callGameApi, describeFailure } from '../../../lib/game-api';

/**
 * New campaign (UI_UX_SPEC.md route `/campaigns/new`). One Idempotency-Key per filled-in
 * form: a double click or a retry after a network error can never create two campaigns.
 * The key changes only when the content changes.
 */
export function NewCampaignForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  const edit = (fn: () => void) => {
    fn();
    setIdemKey(crypto.randomUUID());
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { json } = await callGameApi('/api/campaigns', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
        body: JSON.stringify({ name, description }),
      });
      const created = CampaignDetail.parse((json as { data: unknown }).data);
      router.push(`/campaigns/${created.id}`);
    } catch (err) {
      setError(describeFailure(err));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="campaign-name">Campaign name</label>
        <input
          id="campaign-name"
          value={name}
          required
          onChange={(e) => edit(() => setName(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor="campaign-description">Short description (optional)</label>
        <textarea
          id="campaign-description"
          rows={4}
          value={description}
          onChange={(e) => edit(() => setDescription(e.target.value))}
          aria-describedby="campaign-description-hint"
        />
        <span id="campaign-description-hint" className="hint">
          Players can read this. Up to {CAMPAIGN_DESCRIPTION_MAX} characters — keep secrets out.
        </span>
      </div>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Creating…' : 'Create Campaign'}
      </button>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <p className="hint">
        New campaigns start as a draft. You can activate it when you are ready.
      </p>
    </form>
  );
}
