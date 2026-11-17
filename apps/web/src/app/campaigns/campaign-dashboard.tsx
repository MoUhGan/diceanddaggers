'use client';

import { CampaignListResponse, RESTORE_WINDOW_DAYS, type CampaignSummary } from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { CampaignCard } from './campaign-card';

/**
 * Campaign dashboard (UI_UX_SPEC.md §5.2): Create Campaign, loading, error-with-retry,
 * empty guidance, active/draft cards with the most recent highlighted, archived cards in
 * their own section, "Show more" paging, and the owner's recently deleted campaigns with
 * Restore. Data: game-api `GET /api/campaigns`, which returns only this viewer's own.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; items: CampaignSummary[]; nextCursor: string | null; loadingMore: boolean };

async function fetchPage(cursor: string | null, view: 'current' | 'deleted' = 'current') {
  const q = new URLSearchParams();
  if (view === 'deleted') q.set('view', 'deleted');
  if (cursor) q.set('cursor', cursor);
  const { json } = await callGameApi(`/api/campaigns${q.size ? `?${q}` : ''}`);
  return CampaignListResponse.parse(json);
}

export function CampaignDashboard({ justDeleted = false }: { justDeleted?: boolean }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [deleted, setDeleted] = useState<CampaignSummary[]>([]);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(
    justDeleted
      ? {
          ok: true,
          text: `Campaign deleted. You can restore it below for ${RESTORE_WINDOW_DAYS} days.`,
        }
      : null,
  );
  const [restoring, setRestoring] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const [page, trash] = await Promise.all([fetchPage(null), fetchPage(null, 'deleted')]);
      setState({
        kind: 'ready',
        items: page.data,
        nextCursor: page.page.nextCursor,
        loadingMore: false,
      });
      setDeleted(trash.data);
    } catch {
      setState({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <div className="page-actions">
      <Link href="/campaigns/new" className="button-link primary">
        Create Campaign
      </Link>{' '}
      <Link href="/join" className="button-link" data-testid="join-campaign-link">
        Join a campaign
      </Link>
    </div>
  );

  if (state.kind === 'loading') {
    return (
      <>
        {header}
        <p className="muted" role="status" data-testid="campaigns-loading">
          Loading your campaigns…
        </p>
      </>
    );
  }
  if (state.kind === 'error') {
    return (
      <>
        {header}
        <div data-testid="campaigns-error">
          <p role="alert" className="alert">
            Could not load your campaigns. Check your connection and try again.
          </p>
          <button type="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      </>
    );
  }

  const { items, nextCursor, loadingMore } = state;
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

  const restore = async (c: CampaignSummary) => {
    setRestoring(c.id);
    setNotice(null);
    try {
      await callGameApi(`/api/campaigns/${c.id}/restore`, { method: 'POST' });
      setNotice({ ok: true, text: `“${c.name}” was restored.` });
      await load();
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
    } finally {
      setRestoring(null);
    }
  };

  return (
    <>
      {header}
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}
      {items.length === 0 && (
        <div className="card empty-state" data-testid="campaigns-empty">
          <h2>No campaigns yet</h2>
          <p>Create a campaign to run your own table.</p>
          <p className="muted">
            Invited by a Dungeon Master? Entering an invitation code arrives in an upcoming update.
          </p>
        </div>
      )}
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
      {deleted.length > 0 && (
        <section aria-labelledby="deleted-heading">
          <h2 id="deleted-heading">Recently deleted</h2>
          <p className="muted">
            Only you can see these. Each can be restored for {RESTORE_WINDOW_DAYS} days after
            deletion.
          </p>
          <div className="campaign-grid">
            {deleted.map((c) => (
              <CampaignCard key={c.id} campaign={c} recent={false}>
                <button type="button" disabled={restoring !== null} onClick={() => void restore(c)}>
                  {restoring === c.id ? 'Restoring…' : 'Restore'}
                </button>
              </CampaignCard>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
