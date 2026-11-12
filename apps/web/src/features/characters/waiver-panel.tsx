'use client';

import { WaiverListResponse, WAIVER_REASON_MAX, type Waiver } from '@vtt/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';

/**
 * The DM lets one player play with this unfinished character for a while (T2.12). Shows
 * the active waiver covering it, with Revoke, or a short form to issue one. Owner only; the
 * server enforces that, the campaign setting, the 30-day limit and who it can be for.
 */

const DURATIONS = [
  { days: 1, label: '1 day' },
  { days: 3, label: '3 days' },
  { days: 7, label: '1 week' },
  { days: 14, label: '2 weeks' },
  { days: 30, label: '30 days (longest)' },
] as const;

export function WaiverPanel({
  campaignId,
  actorId,
  profileId,
  playerName,
  allowed,
}: {
  campaignId: string;
  actorId: string;
  profileId: string;
  playerName: string;
  /** The campaign's "I may let an incomplete character play temporarily" setting. */
  allowed: boolean;
}) {
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/waivers`;
  const [waivers, setWaivers] = useState<Waiver[] | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState<number>(7);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(base);
      setWaivers(WaiverListResponse.parse(json).data);
    } catch {
      setWaivers([]);
    }
  }, [base]);
  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const covering = (waivers ?? []).filter(
    (w) => w.active && w.profileId === profileId && (w.actorId === null || w.actorId === actorId),
  );

  const issue = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await callGameApi(base, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          profileId,
          actorId,
          reason: reason.trim(),
          expiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
        }),
      });
      setReason('');
      setMessage({ ok: true, text: `${playerName} may now play with this character.` });
      await load();
    } catch (err) {
      setMessage({ ok: false, text: describeFailure(err) });
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await callGameApi(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setMessage({ ok: true, text: 'Waiver revoked.' });
      await load();
    } catch (err) {
      setMessage({ ok: false, text: describeFailure(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="waiver-heading" data-testid="waiver-panel">
      <h2 id="waiver-heading">Let them play anyway</h2>
      {!allowed ? (
        <p className="muted">
          To let a player join before their character is finished, turn on “I may let an incomplete
          character play temporarily” in the campaign settings.
        </p>
      ) : (
        <>
          {message && (
            <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'notice' : 'alert'}>
              {message.text}
            </p>
          )}
          {covering.length > 0 ? (
            <ul className="plain stack" data-testid="active-waivers">
              {covering.map((w) => (
                <li key={w.id}>
                  {playerName} may play {w.actorId ? 'this character' : 'any of their characters'}{' '}
                  until <time dateTime={w.expiresAt}>{new Date(w.expiresAt).toLocaleString()}</time>
                  . <span className="muted">Reason: {w.reason}</span>{' '}
                  <button type="button" disabled={busy} onClick={() => void revoke(w.id)}>
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <form onSubmit={(e) => void issue(e)} className="stack">
              <p>
                {playerName} can join the game with this character before it is ready. It stays in
                the history and you can revoke it at any time.
              </p>
              <div className="field">
                <label htmlFor="waiver-reason">Reason</label>
                <input
                  id="waiver-reason"
                  value={reason}
                  maxLength={WAIVER_REASON_MAX}
                  required
                  disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="waiver-days">For how long</label>
                <select
                  id="waiver-days"
                  value={days}
                  disabled={busy}
                  onChange={(e) => setDays(Number(e.target.value))}
                >
                  {DURATIONS.map((d) => (
                    <option key={d.days} value={d.days}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" disabled={busy || !reason.trim()}>
                Allow {playerName} to play
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
