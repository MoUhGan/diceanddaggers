'use client';

import {
  CreatedInvite,
  INVITE_MAX_USES,
  InviteListResponse,
  type InvitableRole,
  type InviteListItem,
  type InviteSummary,
} from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure } from '../../../lib/game-api';

/**
 * Invitations (T1.14), shown only to people the server says may invite (`canInvite`).
 * The link is displayed ONCE after creation and kept only in this component's memory;
 * the server cannot show it again (it stores only a hash).
 */

const ROLE_TEXT: Record<InvitableRole, string> = {
  co_dm: 'Co-DM',
  player: 'Player',
  spectator: 'Spectator',
};
const STATUS_TEXT: Record<InviteSummary['status'], string> = {
  open: 'Open',
  expired: 'Expired',
  revoked: 'Revoked',
  used_up: 'Used up',
};
const EXPIRY_CHOICES = [
  { hours: 24, label: '1 day' },
  { hours: 72, label: '3 days' },
  { hours: 168, label: '7 days' },
  { hours: 720, label: '30 days' },
];

export function InvitePanel({
  campaignId,
  isOwner,
  archived,
}: {
  campaignId: string;
  isOwner: boolean;
  archived: boolean;
}) {
  const [invites, setInvites] = useState<InviteListItem[] | null>(null);
  const [role, setRole] = useState<InvitableRole>('player');
  const [hours, setHours] = useState(168);
  const [maxUses, setMaxUses] = useState(1);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [fresh, setFresh] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  // One key per filled-in form, so a double click never makes two invitations.
  const [idemKey, setIdemKey] = useState(() => crypto.randomUUID());

  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(`/api/campaigns/${campaignId}/invites`);
      setInvites(InviteListResponse.parse(json).data);
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  const changed =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setIdemKey(crypto.randomUUID());
    };

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    setCopied(false);
    setCodeCopied(false);
    try {
      const { json } = await callGameApi(`/api/campaigns/${campaignId}/invites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
        body: JSON.stringify({ invitedRole: role, expiresInHours: hours, maxUses }),
      });
      const inv = CreatedInvite.parse((json as { data: unknown }).data);
      if (inv.codeUnavailable) {
        setNotice({
          ok: false,
          text: 'That invitation was already created, but its link can only be shown once. Revoke it and create a new one.',
        });
      } else {
        setFresh(inv);
      }
      setIdemKey(crypto.randomUUID());
      await load();
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    try {
      await callGameApi(`/api/campaigns/${campaignId}/invites/${id}`, { method: 'DELETE' });
      setNotice({ ok: true, text: 'Invitation revoked. Its link no longer works.' });
      if (fresh?.id === id) setFresh(null);
      await load();
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
    }
  }

  const roles: InvitableRole[] = isOwner
    ? ['player', 'spectator', 'co_dm']
    : ['player', 'spectator'];

  return (
    <section className="card" aria-labelledby="invites-heading">
      <h2 id="invites-heading">Invitations</h2>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}

      {fresh?.inviteUrl && (
        <div className="invite-link" role="region" aria-label="New invitation link">
          <p>
            <strong>Share this link now — it will not be shown again.</strong> Anyone who has it can
            join as {ROLE_TEXT[fresh.invitedRole].toLowerCase()} until it expires or is used up.
          </p>
          <input
            readOnly
            aria-label="Invitation link"
            value={fresh.inviteUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="actions">
            <button
              type="button"
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(fresh.inviteUrl ?? '');
                  setCopied(true);
                } catch {
                  setNotice({
                    ok: false,
                    text: 'Could not copy automatically. Select the link and copy it.',
                  });
                }
              }}
            >
              {copied ? 'Copied' : 'Copy link'}
            </button>
            <button type="button" onClick={() => setFresh(null)}>
              Done
            </button>
          </div>
          {fresh.inviteCode && (
            <>
              <p className="small">
                Or give them just the code — they paste it under <strong>Join a campaign</strong> on
                their Campaigns page:
              </p>
              <input
                readOnly
                aria-label="Invite code"
                data-testid="invite-code"
                value={fresh.inviteCode}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="actions">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(fresh.inviteCode ?? '');
                      setCodeCopied(true);
                    } catch {
                      setNotice({
                        ok: false,
                        text: 'Could not copy automatically. Select the code and copy it.',
                      });
                    }
                  }}
                >
                  {codeCopied ? 'Copied' : 'Copy code'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {archived ? (
        <p className="muted">Unarchive the campaign to invite people.</p>
      ) : (
        <form className="form" onSubmit={create}>
          <div className="field">
            <label htmlFor="invite-role">Join as</label>
            <select
              id="invite-role"
              value={role}
              onChange={(e) => changed(setRole)(e.target.value as InvitableRole)}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_TEXT[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="invite-expiry">Link expires after</label>
            <select
              id="invite-expiry"
              value={hours}
              onChange={(e) => changed(setHours)(Number(e.target.value))}
            >
              {EXPIRY_CHOICES.map((c) => (
                <option key={c.hours} value={c.hours}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="invite-uses">Number of people who can use it</label>
            <input
              id="invite-uses"
              type="number"
              min={1}
              max={INVITE_MAX_USES}
              value={maxUses}
              onChange={(e) =>
                changed(setMaxUses)(
                  Math.max(1, Math.min(INVITE_MAX_USES, Number(e.target.value) || 1)),
                )
              }
            />
          </div>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create invitation link'}
          </button>
        </form>
      )}

      <h3>Existing invitations</h3>
      {!invites ? (
        <p className="muted">Loading invitations…</p>
      ) : invites.length === 0 ? (
        <p className="muted">No invitations yet.</p>
      ) : (
        <ul className="member-list" aria-label="Existing invitations">
          {invites.map((i) => (
            <li key={i.id} className="member-row" data-testid="invite-row">
              <span>
                {ROLE_TEXT[i.invitedRole]} · {i.usesCount}/{i.maxUses} used ·{' '}
                {STATUS_TEXT[i.status]}
                {i.status === 'open' && (
                  <span className="muted"> · expires {new Date(i.expiresAt).toLocaleString()}</span>
                )}
                <span className="muted"> · by {i.createdBy.displayName}</span>
                {i.status === 'open' &&
                  (i.inviteCode ? (
                    <span className="invite-code-row">
                      <span className="small">Code:</span>{' '}
                      <code className="invite-code" data-testid="invite-row-code">
                        {i.inviteCode}
                      </code>{' '}
                      <CopyButton text={i.inviteCode} label="Copy code" />{' '}
                      {i.inviteUrl && <CopyButton text={i.inviteUrl} label="Copy link" />}
                    </span>
                  ) : (
                    <span className="small muted invite-code-row">
                      Code not saved (made before codes were kept). Revoke it and create a new one
                      to get a code.
                    </span>
                  ))}
              </span>
              {i.status === 'open' && (
                <button type="button" className="danger" onClick={() => void revoke(i.id)}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState<'ok' | 'fail' | null>(null);
  return (
    <button
      type="button"
      className="small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone('ok');
        } catch {
          setDone('fail');
        }
        setTimeout(() => setDone(null), 2000);
      }}
    >
      {done === 'ok' ? 'Copied' : done === 'fail' ? 'Select and copy' : label}
    </button>
  );
}
