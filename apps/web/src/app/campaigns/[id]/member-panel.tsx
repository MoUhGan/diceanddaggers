'use client';

import {
  GRANTS_FOR_ROLE,
  MemberListResponse,
  type CampaignRole,
  type GrantName,
  type MemberSummary,
} from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../../lib/game-api';
import { PresenceDot } from '../../../features/live/campaign-presence';

/**
 * Campaign members (T1.13). Everyone sees names and roles. Management controls appear
 * only on members the SERVER marked `canManage` for this viewer, and every action is
 * re-checked by game-api (owner protection, co-DM limits, If-Match).
 */

const ROLE_TEXT: Record<CampaignRole, string> = {
  dm: 'Owner DM',
  co_dm: 'Co-DM',
  player: 'Player',
  spectator: 'Spectator',
};

const GRANT_TEXT: Record<GrantName, string> = {
  'dm_notes.read': 'Read DM notes',
  'dm_notes.write': 'Write DM notes',
  'scene.manage': 'Manage scenes',
  'fog.manage': 'Manage fog of war',
  'combat.manage': 'Run combat',
  'actor.manage_all': 'Manage all characters and monsters',
  'characters.review': 'Review player characters',
  'invites.manage_limited': 'Invite players and spectators',
  'members.manage_limited': 'Manage players and spectators',
  'handouts.publish': 'Publish handouts',
  'media.moderate': 'Moderate voice/video',
  'spectator.chat_public': 'Spectator may use party chat',
  'spectator.media_join': 'Spectator may join voice/video',
};

export function MemberPanel({ campaignId, archived }: { campaignId: string; archived: boolean }) {
  const router = useRouter();
  const [members, setMembers] = useState<MemberSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/members`,
      );
      setMembers(MemberListResponse.parse(json).data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (failed) {
    return (
      <section className="card" aria-labelledby="members-heading">
        <h2 id="members-heading">Members</h2>
        <p role="alert" className="alert">
          Could not load members.
        </p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </section>
    );
  }
  if (!members) return <p className="muted">Loading members…</p>;

  const me = members.find((m) => m.isSelf);
  const iAmOwner = me?.isOwner ?? false;
  const active = members.filter((m) => m.admin === null || m.admin.isActive);
  const inactive = members.filter((m) => m.admin !== null && !m.admin.isActive);

  const leave = async () => {
    if (!me) return;
    try {
      await callGameApi(`/api/campaigns/${campaignId}/members/${me.profileId}`, {
        method: 'DELETE',
      });
      router.push('/campaigns');
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
      setConfirmLeave(false);
    }
  };

  return (
    <section className="card" aria-labelledby="members-heading">
      <h2 id="members-heading">Members</h2>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}
      <ul className="member-list" aria-label="Active members">
        {active.map((m) => (
          <MemberRow
            key={m.profileId}
            campaignId={campaignId}
            member={m}
            viewerIsOwner={iAmOwner}
            frozen={archived}
            onSaved={(text) => {
              setNotice({ ok: true, text });
              void load();
            }}
            onError={(text) => setNotice({ ok: false, text })}
            onStale={async () => {
              await load();
              setNotice({
                ok: false,
                text: 'That member changed somewhere else. We loaded the latest — try again.',
              });
            }}
          />
        ))}
      </ul>
      {inactive.length > 0 && (
        <>
          <h3>Former members</h3>
          <ul className="member-list" aria-label="Former members">
            {inactive.map((m) => (
              <li key={m.profileId} className="member-row">
                <span>
                  {m.displayName} <span className="muted">({ROLE_TEXT[m.role]})</span>
                </span>
                {m.canManage && !archived && m.admin && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await callGameApi(`/api/campaigns/${campaignId}/members/${m.profileId}`, {
                          method: 'PATCH',
                          headers: {
                            'content-type': 'application/json',
                            'if-match': `"${m.admin?.version}"`,
                          },
                          body: JSON.stringify({ isActive: true }),
                        });
                        setNotice({
                          ok: true,
                          text: `${m.displayName} can access the campaign again.`,
                        });
                        void load();
                      } catch (err) {
                        setNotice({ ok: false, text: describeFailure(err) });
                      }
                    }}
                  >
                    Reactivate
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {me && !me.isOwner && (
        <>
          {!confirmLeave ? (
            <button type="button" className="danger" onClick={() => setConfirmLeave(true)}>
              Leave campaign…
            </button>
          ) : (
            <div role="alertdialog" aria-labelledby="leave-text" className="confirm">
              <p id="leave-text">
                Leave this campaign? You will need a new invitation to come back.
              </p>
              <div className="actions">
                <button type="button" className="danger" onClick={() => void leave()}>
                  Yes, leave
                </button>
                <button type="button" onClick={() => setConfirmLeave(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function MemberRow({
  campaignId,
  member: m,
  viewerIsOwner,
  frozen,
  onSaved,
  onError,
  onStale,
}: {
  campaignId: string;
  member: MemberSummary;
  viewerIsOwner: boolean;
  frozen: boolean;
  onSaved: (text: string) => void;
  onError: (text: string) => void;
  onStale: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(m.role);
  const [grants, setGrants] = useState(m.admin?.permissions.grants);
  const [busy, setBusy] = useState(false);
  const editable = m.canManage && m.admin !== null && !frozen;

  const roles: CampaignRole[] = viewerIsOwner
    ? ['co_dm', 'player', 'spectator']
    : ['player', 'spectator'];
  const grantChoices = GRANTS_FOR_ROLE[role].filter(
    (g) => viewerIsOwner || g.startsWith('spectator.'),
  );

  async function send(body: Record<string, unknown>, okText: string) {
    setBusy(true);
    try {
      await callGameApi(`/api/campaigns/${campaignId}/members/${m.profileId}`, {
        method: body.isActive === false ? 'DELETE' : 'PATCH',
        headers: {
          'if-match': `"${m.admin?.version}"`,
          ...(body.isActive === false ? {} : { 'content-type': 'application/json' }),
        },
        ...(body.isActive === false ? {} : { body: JSON.stringify(body) }),
      });
      setOpen(false);
      onSaved(okText);
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 412) await onStale();
      else onError(describeFailure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="member-row" data-testid="member-row">
      <span>
        <strong>{m.displayName}</strong>
        {m.isSelf && <span className="muted"> (you)</span>}{' '}
        <span className="chip">{ROLE_TEXT[m.role]}</span>{' '}
        <PresenceDot profileId={m.profileId} lastSeenAt={m.lastSeenAt} withText />
      </span>
      {editable && !open && (
        <button type="button" onClick={() => setOpen(true)} aria-label={`Manage ${m.displayName}`}>
          Manage
        </button>
      )}
      {editable && open && grants && (
        <form
          className="form member-form"
          onSubmit={(e) => {
            e.preventDefault();
            const body: Record<string, unknown> = {};
            if (role !== m.role) body.role = role;
            const changed = grantChoices.filter(
              (g) => grants[g] !== (role === m.role ? m.admin?.permissions.grants[g] : false),
            );
            if (changed.length > 0) {
              body.permissions = {
                schemaVersion: 1,
                grants: Object.fromEntries(changed.map((g) => [g, grants[g]])),
              };
            }
            if (Object.keys(body).length === 0) {
              setOpen(false);
              return;
            }
            void send(body, `${m.displayName} updated.`);
          }}
        >
          <div className="field">
            <label htmlFor={`role-${m.profileId}`}>Role</label>
            <select
              id={`role-${m.profileId}`}
              value={role}
              onChange={(e) => setRole(e.target.value as CampaignRole)}
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_TEXT[r]}
                </option>
              ))}
            </select>
          </div>
          {grantChoices.length > 0 && (
            <fieldset className="plain-fieldset">
              <legend>Permissions</legend>
              {grantChoices.map((g) => (
                <label key={g} className="check">
                  <input
                    type="checkbox"
                    checked={grants[g]}
                    onChange={(e) => setGrants({ ...grants, [g]: e.target.checked })}
                  />
                  {GRANT_TEXT[g]}
                </label>
              ))}
            </fieldset>
          )}
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>
              Save
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() =>
                void send({ isActive: false }, `${m.displayName} was removed from the campaign.`)
              }
            >
              Remove from campaign
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
