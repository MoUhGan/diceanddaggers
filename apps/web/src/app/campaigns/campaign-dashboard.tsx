'use client';

import { CampaignListResponse, type CampaignSummary } from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { gameAccess } from '../../lib/game-access-client';
import { publicConfig } from '../../lib/public-config';
import { CampaignCard } from './campaign-card';

/**
 * Campaign dashboard (UI_UX_SPEC.md §5.2): loading, error-with-retry, empty guidance,
 * active/draft cards with the most recent highlighted, archived cards in their own
 * section, and "Show more" paging. Data: game-api `GET /api/campaigns`, which returns
 * only campaigns this viewer belongs to.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; items: CampaignSummary[]; nextCursor: string | null; loadingMore: boolean };

async function fetchPage(cursor: string | null) {
  const url = new URL('/api/campaigns', publicConfig.gameApiUrl);
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await gameAccess.apiFetch(url.toString(), { cache: 'no-store' });
  if (!res.ok) throw new Error(`campaigns ${res.status}`);
  return CampaignListResponse.parse(await res.json());
}

export function CampaignDashboard() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const page = await fetchPage(null);
      setState({
        kind: 'ready',
        items: page.data,
        nextCursor: page.page.nextCursor,
        loadingMore: false,
      });
    } catch {
      setState({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === 'loading') {
    return (
      <p className="muted" role="status" data-testid="campaigns-loading">
        Loading your campaigns…
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <div data-testid="campaigns-error">
        <p role="alert" className="alert">
          Could not load your campaigns. Check your connection and try again.
        </p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const { items, nextCursor, loadingMore } = state;
  if (items.length === 0) {
    return (
      <div className="card empty-state" data-testid="campaigns-empty">
        <h2>No campaigns yet</h2>
        <p>When a Dungeon Master invites you, the campaign will show up here.</p>
        <p className="muted">
          Creating your own campaign and entering an invitation code arrive in the next updates.
        </p>
      </div>
    );
  }

  const current = items.filter((c) => c.status !== 'archived');
  const archived = items.filter((c) => c.status === 'archived');

  const more = async () => {
    setState({ ...state, loadingMore: true });
    try {
      const page = await fetchPage(nextCursor);
      setState({
        kind: 'ready',
        items: [...items, ...page.data],
        nextCursor: page.page.nextCursor,
        loadingMore: false,
      });
    } catch {
      setState({ kind: 'error' });
    }
  };

  return (
    <>
      {current.length > 0 && (
        <section aria-labelledby="current-heading">
          <h2 id="current-heading">Your campaigns</h2>
          <div className="campaign-grid">
            {current.map((c, i) => (
              <CampaignCard key={c.id} campaign={c} recent={i === 0} />
            ))}
          </div>
        </section>
      )}
      {archived.length > 0 && (
        <section aria-labelledby="archived-heading">
          <h2 id="archived-heading">Archived</h2>
          <div className="campaign-grid">
            {archived.map((c) => (
              <CampaignCard key={c.id} campaign={c} recent={false} />
            ))}
          </div>
        </section>
      )}
      {nextCursor && (
        <button type="button" disabled={loadingMore} onClick={() => void more()}>
          {loadingMore ? 'Loading…' : 'Show more'}
        </button>
      )}
    </>
  );
}
