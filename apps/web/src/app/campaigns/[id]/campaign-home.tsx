'use client';
import { Lobby } from './lobby/lobby';

import {
  CHARACTER_TOGGLES,
  CampaignDetail,
  StoryResponse,
  type CharacterToggle,
  type CompletenessProfile,
} from '@vtt/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { roleLabel } from '../../../lib/campaign-labels';
import { callGameApi, describeFailure, GameApiError } from '../../../lib/game-api';
import { YourCharacterCard } from '../../../features/characters/your-character-card';
import { InvitePanel } from './invite-panel';
import { MemberPanel } from './member-panel';

/**
 * Campaign home (UI_UX_SPEC.md §5.3, minimal Phase 1 version). Everyone sees the
 * overview; the OWNER also gets edit, status, settings and delete controls. The server
 * decides who may do what (`canEdit` / 403); these controls are convenience only.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; campaign: CampaignDetail };

/** Readiness rules a DM can choose (T2.08, API_CONTRACTS §8.0 E). */
const PROFILE_TEXT: Record<CompletenessProfile, { name: string; needs: string }> = {
  'tabletop-basic-v1': {
    name: 'Tabletop basic',
    needs: 'name, class or role, level, six ability scores, HP, Armor Class and speed',
  },
  'freeform-minimal-v1': { name: 'Freeform', needs: 'only a name' },
};

const CHARACTER_SETTING_LABELS: Record<CharacterToggle, string> = {
  requiredBeforePlay: 'Players need a character before joining play',
  approvalRequired: 'I approve characters before they can play',
  creationAllowed: 'Players may create their own characters',
  allowMultiplePlayerCharacters: 'Players may have more than one character',
  allowTemporaryIncompleteOverride: 'I may let an incomplete character play temporarily',
  allowHomebrewAndManualEntries: 'Allow homebrew and manual entries',
  requireReviewAfterMajorEdit: 'Re-review characters after major changes',
};

const STATUS_TEXT = { draft: 'Draft', active: 'Active', archived: 'Archived' } as const;

/** The same rules in a few words, for the dashboard's About panel. */
const CHARACTER_SETTING_SHORT: Record<CharacterToggle, string> = {
  requiredBeforePlay: 'Character needed to play',
  approvalRequired: 'DM approves characters',
  creationAllowed: 'Players create characters',
  allowMultiplePlayerCharacters: 'More than one character each',
  allowTemporaryIncompleteOverride: 'Unfinished characters may play',
  allowHomebrewAndManualEntries: 'Homebrew allowed',
  requireReviewAfterMajorEdit: 'Re-review after big changes',
};

const parseDetail = (json: unknown) => CampaignDetail.parse((json as { data: unknown }).data);

export function CampaignHome({ campaignId }: { campaignId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  /** The long forms open as pop-ups so the dashboard fits one screen (owner request). */
  const [popup, setPopup] = useState<'settings' | 'invites' | null>(null);
  useEffect(() => {
    if (!popup) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPopup(null);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [popup]);

  const load = useCallback(async () => {
    try {
      const { json } = await callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`);
      setState({ kind: 'ready', campaign: parseDetail(json) });
    } catch (err) {
      setState(
        err instanceof GameApiError && err.failure.status === 404
          ? { kind: 'missing' }
          : { kind: 'error' },
      );
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === 'loading') return <p className="muted">Loading campaign…</p>;
  if (state.kind === 'missing') {
    return (
      <div data-testid="campaign-missing">
        <h1>Campaign not found</h1>
        <p>It may have been deleted, or you are not a member of it.</p>
        <Link href="/campaigns">Back to your campaigns</Link>
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <div>
        <p role="alert" className="alert">
          Could not load this campaign. Try again shortly.
        </p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const c = state.campaign;
  // The character library is not a table (owner request 2026-11-23).
  if (c.isLibrary) {
    return (
      <p className="muted">
        This is your character library. <Link href="/characters">Go to Your characters</Link>.
      </p>
    );
  }
  const setCampaign = (next: CampaignDetail) => setState({ kind: 'ready', campaign: next });
  return (
    // One screen, no scrolling (owner request 2026-11-20): a top strip with the actions,
    // three short panels, and the long forms (settings, invitations) in pop-ups.
    <div className="home-dash">
      <header className="home-top">
        <div className="home-top-title">
          <h1 data-testid="campaign-title">{c.name}</h1>
          <span className="chip">{roleLabel(c)}</span>
          <span className="chip chip-muted" data-testid="campaign-status">
            {STATUS_TEXT[c.status]}
          </span>
        </div>
        <div className="home-top-actions">
          {c.canEdit && (
            <button type="button" onClick={() => setPopup('settings')}>
              ⚙ Campaign settings
            </button>
          )}
          {c.canInvite && (
            <button type="button" onClick={() => setPopup('invites')}>
              ✉ Invite players
            </button>
          )}
          <Link
            href={`/campaigns/${encodeURIComponent(c.id)}/play`}
            className="button-link primary join-table"
          >
            ▶ Join the table
          </Link>
        </div>
      </header>

      {c.isOwner && c.status !== 'archived' && <StoryStartStrip campaignId={c.id} />}

      <div className="home-panels">
        <section className="dash-panel" aria-labelledby="ready-panel">
          <h2 id="ready-panel" className="dash-panel-title">
            🎲 Ready check
          </h2>
          <div className="dash-panel-body">
            <div className="home-ready">
              <Lobby campaignId={c.id} embedded />
            </div>
            {c.myRole === 'player' && <YourCharacterCard campaignId={c.id} />}
          </div>
        </section>

        <section className="dash-panel" aria-labelledby="members-panel">
          <h2 id="members-panel" className="dash-panel-title">
            👥 Members
          </h2>
          <div className="dash-panel-body">
            <MemberPanel campaignId={c.id} archived={c.status === 'archived'} />
          </div>
        </section>

        <section className="dash-panel" aria-labelledby="overview-heading">
          <h2 id="overview-heading" className="dash-panel-title">
            📜 About
          </h2>
          <div className="dash-panel-body">
            {c.description ? (
              <p className="pre-line home-desc">{c.description}</p>
            ) : (
              <p className="muted">No description yet.</p>
            )}
            <ul className="rule-chips" aria-label="Character rules">
              {CHARACTER_TOGGLES.map((k) => (
                <li
                  key={k}
                  className={c.settings.characters[k] ? 'on' : 'off'}
                  title={CHARACTER_SETTING_LABELS[k]}
                >
                  <span aria-hidden="true">{c.settings.characters[k] ? '✓' : '✕'}</span>{' '}
                  {CHARACTER_SETTING_SHORT[k]}
                  <span className="visually-hidden">
                    : {c.settings.characters[k] ? 'yes' : 'no'}
                  </span>
                </li>
              ))}
            </ul>
            <p className="small muted" data-testid="readiness-rule">
              Ready means: {PROFILE_TEXT[c.settings.characters.completenessProfile].needs} (
              {PROFILE_TEXT[c.settings.characters.completenessProfile].name}). Distances in{' '}
              {c.settings.gridDistanceUnit === 'ft' ? 'feet' : 'meters'}.
            </p>
          </div>
        </section>
      </div>

      {popup && (
        <div className="notice-backdrop fate-light" onClick={() => setPopup(null)}>
          <div
            className="dash-modal"
            role="dialog"
            aria-modal="true"
            aria-label={popup === 'settings' ? 'Campaign settings' : 'Invite players'}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="notice-x"
              aria-label="Close"
              onClick={() => setPopup(null)}
            >
              ✕
            </button>
            {popup === 'settings' && c.canEdit && (
              <OwnerControls campaign={c} onChange={setCampaign} onReload={load} />
            )}
            {popup === 'invites' && c.canInvite && (
              <InvitePanel
                campaignId={c.id}
                isOwner={c.isOwner}
                archived={c.status === 'archived'}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function OwnerControls({
  campaign: c,
  onChange,
  onReload,
}: {
  campaign: CampaignDetail;
  onChange: (c: CampaignDetail) => void;
  onReload: () => Promise<void>;
}) {
  const router = useRouter();
  const [name, setName] = useState(c.name);
  const [description, setDescription] = useState(c.description);
  const [chars, setChars] = useState(c.settings.characters);
  const [unit, setUnit] = useState(c.settings.gridDistanceUnit);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    setName(c.name);
    setDescription(c.description);
    setChars(c.settings.characters);
    setUnit(c.settings.gridDistanceUnit);
  }, [c]);

  const archived = c.status === 'archived';

  async function patch(body: Record<string, unknown>, okText: string) {
    setBusy(true);
    setNotice(null);
    try {
      const { json } = await callGameApi(`/api/campaigns/${c.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'if-match': `"${c.version}"` },
        body: JSON.stringify(body),
      });
      onChange(parseDetail(json));
      setNotice({ ok: true, text: okText });
    } catch (err) {
      if (err instanceof GameApiError && err.failure.status === 412) {
        await onReload();
        setNotice({
          ok: false,
          text: 'This campaign was changed somewhere else. We loaded the latest version — check it and try again.',
        });
      } else {
        setNotice({ ok: false, text: describeFailure(err) });
      }
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await callGameApi(`/api/campaigns/${c.id}`, {
        method: 'DELETE',
        headers: { 'if-match': `"${c.version}"` },
      });
      router.push('/campaigns?deleted=1');
    } catch (err) {
      setNotice({ ok: false, text: describeFailure(err) });
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const settingsChanged =
    unit !== c.settings.gridDistanceUnit ||
    chars.completenessProfile !== c.settings.characters.completenessProfile ||
    CHARACTER_TOGGLES.some((k) => chars[k] !== c.settings.characters[k]);

  return (
    <section className="card" aria-labelledby="manage-heading">
      <h2 id="manage-heading">Manage campaign</h2>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}

      <div className="actions">
        {c.status === 'draft' && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void patch({ status: 'active' }, 'Campaign activated.')}
          >
            Activate campaign
          </button>
        )}
        {c.status === 'active' && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void patch({ status: 'archived' }, 'Campaign archived. Nothing was deleted.')
            }
          >
            Archive campaign
          </button>
        )}
        {archived && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void patch({ status: 'active' }, 'Campaign unarchived.')}
          >
            Unarchive campaign
          </button>
        )}
      </div>
      {archived && (
        <p className="muted">Archived campaigns are read-only. Unarchive to make changes.</p>
      )}

      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          const body: Record<string, unknown> = {};
          if (name !== c.name) body.name = name;
          if (description !== c.description) body.description = description;
          if (settingsChanged) body.settings = { gridDistanceUnit: unit, characters: chars };
          if (Object.keys(body).length === 0) {
            setNotice({ ok: true, text: 'Nothing to save.' });
            return;
          }
          void patch(body, 'Saved.');
        }}
      >
        <fieldset disabled={archived || busy} className="plain-fieldset">
          <div className="field">
            <label htmlFor="edit-name">Campaign name</label>
            <input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="edit-description">Description</label>
            <textarea
              id="edit-description"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="edit-unit">Distance units</label>
            <select
              id="edit-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value as 'ft' | 'm')}
            >
              <option value="ft">Feet</option>
              <option value="m">Meters</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="edit-profile">What a character needs to be ready</label>
            <select
              id="edit-profile"
              value={chars.completenessProfile}
              aria-describedby="edit-profile-hint"
              onChange={(e) =>
                setChars({ ...chars, completenessProfile: e.target.value as CompletenessProfile })
              }
            >
              {(Object.keys(PROFILE_TEXT) as CompletenessProfile[]).map((k) => (
                <option key={k} value={k}>
                  {PROFILE_TEXT[k].name}
                </option>
              ))}
            </select>
            <span id="edit-profile-hint" className="hint">
              {PROFILE_TEXT[chars.completenessProfile].name}:{' '}
              {PROFILE_TEXT[chars.completenessProfile].needs}. Applies to new characters and to the
              next time a character is marked ready.
            </span>
          </div>
          <fieldset className="plain-fieldset">
            <legend>Character rules</legend>
            {CHARACTER_TOGGLES.map((k) => (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={chars[k]}
                  onChange={(e) => setChars({ ...chars, [k]: e.target.checked })}
                />
                {CHARACTER_SETTING_LABELS[k]}
              </label>
            ))}
          </fieldset>
          <button type="submit" className="primary">
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </fieldset>
      </form>

      <h3>Delete campaign</h3>
      {!confirmDelete ? (
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={() => setConfirmDelete(true)}
        >
          Delete campaign…
        </button>
      ) : (
        <div role="alertdialog" aria-labelledby="confirm-delete-text" className="confirm">
          <p id="confirm-delete-text">
            Delete <strong>{c.name}</strong>? Every member — players and spectators — loses access
            right away: the table, characters, maps, story and chat all close. You can restore it
            from your campaign list for 30 days; after that it is gone.
          </p>
          <label className="field">
            <span>
              To confirm, type <strong>DELETE</strong>
            </span>
            <input
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              data-testid="confirm-campaign-name"
            />
          </label>
          <label className="small">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />{' '}
            I understand that everyone in this campaign loses access to it.
          </label>
          <div className="actions">
            <button
              type="button"
              className="danger"
              disabled={busy || !accepted || typedName.trim() !== 'DELETE'}
              onClick={() => void remove()}
            >
              Yes, delete campaign
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false);
                setTypedName('');
                setAccepted(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * A campaign without a story yet shows the DM how to start one (owner request 2026-11-22),
 * the same three ways as the Story page. Gone as soon as a story is saved.
 */
function StoryStartStrip({ campaignId }: { campaignId: string }) {
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/story`)
      .then(({ json }) => live && setEmpty(StoryResponse.parse(json).data.story === null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [campaignId]);
  if (!empty) return null;
  const to = (start: string) => `/campaigns/${encodeURIComponent(campaignId)}/story?start=${start}`;
  return (
    <section className="home-story-start" aria-labelledby="story-start-heading">
      <h2 id="story-start-heading">📖 Start your campaign story</h2>
      <p className="small muted">Only you see the story. Pick one way to begin:</p>
      <div className="story-start story-start-pick">
        <Link href={to('ai')} className="story-start-card">
          <span className="story-start-icon">✨</span>
          <strong>Create with AI</strong>
          <small>Give a theme and a tone; the AI writes a first draft for you to review.</small>
        </Link>
        <Link href={to('upload')} className="story-start-card">
          <span className="story-start-icon">📁</span>
          <strong>Upload a story file</strong>
          <small>Fill in the template yourself or with any AI chat, then upload it.</small>
        </Link>
        <Link href={to('blank')} className="story-start-card">
          <span className="story-start-icon">✎</span>
          <strong>Write it myself</strong>
          <small>Start with an empty outline and write it by hand.</small>
        </Link>
      </div>
    </section>
  );
}
