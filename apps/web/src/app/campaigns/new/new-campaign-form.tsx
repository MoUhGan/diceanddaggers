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
  // Optional: let the AI write the campaign story right after creating it.
  const [theme, setTheme] = useState('');
  const [tone, setTone] = useState('');
  const [chapters, setChapters] = useState(4);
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
      if (theme.trim().length >= 2) {
        const q = new URLSearchParams({
          ai: '1',
          theme: theme.trim(),
          tone: tone.trim(),
          chapters: String(chapters),
        });
        router.push(`/campaigns/${created.id}/story?${q.toString()}`);
      } else {
        router.push(`/campaigns/${created.id}`);
      }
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
      <fieldset className="plain-fieldset stack">
        <legend>✨ Story (optional) — the AI writes it for you</legend>
        <div className="field">
          <label htmlFor="campaign-theme">Theme</label>
          <input
            id="campaign-theme"
            value={theme}
            maxLength={200}
            placeholder="e.g. Steampunk pirates"
            onChange={(e) => setTheme(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="campaign-tone">Tone</label>
          <input
            id="campaign-tone"
            value={tone}
            maxLength={400}
            placeholder="e.g. swashbuckling, hopeful, a little spooky"
            onChange={(e) => setTone(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="campaign-chapters">Chapters</label>
          <input
            id="campaign-chapters"
            type="number"
            min={1}
            max={8}
            value={chapters}
            onChange={(e) => setChapters(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
          />
        </div>
        <span className="hint">
          Fill in a theme and, after creating the campaign, the AI drafts the story (about a
          minute). You review it before anything is saved. Leave it empty to skip.
        </span>
      </fieldset>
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
