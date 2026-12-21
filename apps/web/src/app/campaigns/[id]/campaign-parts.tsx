'use client';

import {
  CHARACTER_TOGGLES,
  CampaignDetail,
  type CharacterToggle,
  type CompletenessProfile,
} from '@vtt/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon } from '../../../features/ui/icon';
import { callGameApi, describeFailure, GameApiError } from '../../../lib/game-api';

/**
 * Parts of a campaign shared by the players' campaign page and the DM's Story page, which
 * took over the DM's Overview (owner request 2026-12-21).
 */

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

export const STATUS_TEXT = { draft: 'Draft', active: 'Active', archived: 'Archived' } as const;

/** The same rules in a few words, for the About panel. */
const CHARACTER_SETTING_SHORT: Record<CharacterToggle, string> = {
  requiredBeforePlay: 'Character needed to play',
  approvalRequired: 'DM approves characters',
  creationAllowed: 'Players create characters',
  allowMultiplePlayerCharacters: 'More than one character each',
  allowTemporaryIncompleteOverride: 'Unfinished characters may play',
  allowHomebrewAndManualEntries: 'Homebrew allowed',
  requireReviewAfterMajorEdit: 'Re-review after big changes',
};

export const parseDetail = (json: unknown) =>
  CampaignDetail.parse((json as { data: unknown }).data);

/** The description and the rules for characters. */
export function CampaignAbout({ campaign: c }: { campaign: CampaignDetail }) {
  return (
    <>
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
            <Icon name={c.settings.characters[k] ? 'check' : 'x'} /> {CHARACTER_SETTING_SHORT[k]}
            <span className="visually-hidden">: {c.settings.characters[k] ? 'yes' : 'no'}</span>
          </li>
        ))}
      </ul>
      <p className="small muted" data-testid="readiness-rule">
        Ready means: {PROFILE_TEXT[c.settings.characters.completenessProfile].needs} (
        {PROFILE_TEXT[c.settings.characters.completenessProfile].name}). Distances in{' '}
        {c.settings.gridDistanceUnit === 'ft' ? 'feet' : 'meters'}.
      </p>
    </>
  );
}

/** The owner's settings: status, name, rules and delete. The server checks every change. */
export function OwnerControls({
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
