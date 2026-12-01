'use client';

import { Icon } from '../../features/ui/icon';
import {
  CampaignListResponse,
  CharacterResponse,
  MyLibraryResponse,
  type CampaignSummary,
} from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ImportCharacter } from '../../features/characters/import-character';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * "✚ New character" and "⇪ Bring a character" from Your characters (owner request
 * 2026-11-23). A new character needs no campaign: it is made in the player's own character
 * library and goes straight into the builder; they bring it to a table after joining one.
 * Bringing a character needs the table, so that one asks which campaign.
 */
export function NewCharacterButtons() {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);
  const [popup, setPopup] = useState<'new' | 'bring' | 'import' | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per intent: a retried click cannot make a second character.
  const [idem, setIdem] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let live = true;
    callGameApi('/api/campaigns')
      .then(({ json }) => {
        if (live) {
          setCampaigns(
            CampaignListResponse.parse(json).data.filter((c) => c.status !== 'archived'),
          );
        }
      })
      .catch(() => live && setCampaigns([]));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!popup) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPopup(null);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [popup]);

  const bringTo = (id: string) =>
    router.push(`/campaigns/${encodeURIComponent(id)}/characters?start=bring`);
  const bring = () => {
    if (!campaigns) return;
    const only = campaigns.length === 1 ? campaigns[0] : undefined;
    if (only) bringTo(only.id);
    else setPopup('bring');
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const lib = MyLibraryResponse.parse(
        (await callGameApi('/api/me/library', { method: 'POST' })).json,
      ).data.campaignId;
      const { json } = await callGameApi(`/api/campaigns/${encodeURIComponent(lib)}/actors`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idem },
        body: JSON.stringify({ name: name.trim() }),
      });
      const d = CharacterResponse.parse(json).data;
      const id = d.view === 'full' ? d.sheet.id : d.summary.id;
      router.push(`/campaigns/${encodeURIComponent(lib)}/characters/${id}/builder`);
    } catch (err) {
      setError(describeFailure(err));
      setIdem(crypto.randomUUID());
      setBusy(false);
    }
  };

  return (
    <>
      <div className="row new-character-buttons">
        <button type="button" onClick={() => setPopup('import')}>
          <Icon name="bring-in" /> Import
        </button>
        <button type="button" disabled={!campaigns} onClick={bring}>
          <Icon name="bring-in" /> Bring a character
        </button>
        <button type="button" className="primary" onClick={() => setPopup('new')}>
          <Icon name="plus" /> New character
        </button>
      </div>
      {popup && (
        <div className="notice-backdrop fate-light" onClick={() => setPopup(null)}>
          <div
            className="dash-modal"
            role="dialog"
            aria-modal="true"
            aria-label={
              popup === 'new'
                ? 'New character'
                : popup === 'import'
                  ? 'Import a character'
                  : 'Bring a character'
            }
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="notice-x"
              aria-label="Close"
              onClick={() => setPopup(null)}
            >
              <Icon name="x" />
            </button>
            {popup === 'import' ? (
              <ImportCharacter />
            ) : popup === 'new' ? (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim() && !busy) void create();
                }}
              >
                <h2>
                  <Icon name="plus" /> New character
                </h2>
                <label className="field">
                  <span>Character name</span>
                  <input
                    value={name}
                    maxLength={120}
                    autoFocus
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <p className="small muted">
                  Next, the character builder walks you through class, background, species and
                  abilities. When you join a table, bring this character along.
                </p>
                {error && (
                  <p role="alert" className="alert">
                    {error}
                  </p>
                )}
                <button type="submit" className="primary" disabled={!name.trim() || busy}>
                  {busy ? 'Creating…' : 'Start building'}
                </button>
              </form>
            ) : (
              <>
                <h2>
                  <Icon name="bring-in" /> Bring a character
                </h2>
                {campaigns && campaigns.length > 0 ? (
                  <>
                    <p className="muted small">Which table are you bringing a character to?</p>
                    <ul className="plain stack pick-campaign">
                      {campaigns.map((c) => (
                        <li key={c.id}>
                          <button type="button" onClick={() => bringTo(c.id)}>
                            <strong>{c.name}</strong>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="muted">
                    Join a table first with the invite link from your DM, then bring your character
                    there.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
