'use client';

import { DISPLAY_NAME_MAX, Me, type PreferenceValues } from '@vtt/shared';
import { useCallback, useEffect, useState } from 'react';
import { gameAccess } from '../../lib/game-access-client';
import { publicConfig } from '../../lib/public-config';

/**
 * "Table profile" card: display name and presentation preferences, read from and saved
 * to game-api `GET/PATCH /api/me` (T1.10) with the in-memory game token. Saves send
 * `If-Match`, so a change made in another tab is never silently overwritten.
 */

type Loaded = { me: Me; etag: string };
type State =
  { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; loaded: Loaded };

const ME_URL = `${publicConfig.gameApiUrl}/api/me`;

type ErrorBody = {
  error?: { code?: string; message?: string; details?: { field: string; message: string }[] };
};

async function load(): Promise<Loaded> {
  const res = await gameAccess.apiFetch(ME_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error('load');
  const body = (await res.json()) as { data: unknown };
  return { me: Me.parse(body.data), etag: res.headers.get('etag') ?? '' };
}

export function ProfileSettings() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [prefs, setPrefs] = useState<PreferenceValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = useCallback((loaded: Loaded) => {
    setState({ kind: 'ready', loaded });
    setName(loaded.me.displayName);
    const p = loaded.me.preferences; // drop the schema version; edit values only
    setPrefs({
      theme: p.theme,
      reducedMotion: p.reducedMotion,
      diceAnimation: p.diceAnimation,
      mapQuality: p.mapQuality,
      distanceUnits: p.distanceUnits,
    });
  }, []);

  const reload = useCallback(async () => {
    try {
      apply(await load());
    } catch {
      setState({ kind: 'error', message: 'Could not load your table profile. Try again shortly.' });
    }
  }, [apply]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (state.kind === 'loading') return <p className="muted">Loading your table profile…</p>;
  if (state.kind === 'error' || !prefs) {
    return (
      <>
        <p role="alert" className="alert">
          {state.kind === 'error' ? state.message : 'Could not load your table profile.'}
        </p>
        <button type="button" onClick={() => void reload()}>
          Try again
        </button>
      </>
    );
  }
  const { loaded } = state;
  const current = prefs;
  const set = <K extends keyof PreferenceValues>(k: K, v: PreferenceValues[K]) =>
    setPrefs({ ...current, [k]: v });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      // Send only what changed: a partial preferences merge on the server.
      const changedPrefs = Object.fromEntries(
        Object.entries(current).filter(
          ([k, v]) => v !== loaded.me.preferences[k as keyof PreferenceValues],
        ),
      );
      const body: { displayName?: string; preferences?: Record<string, unknown> } = {};
      if (name !== loaded.me.displayName) body.displayName = name;
      if (Object.keys(changedPrefs).length > 0) body.preferences = changedPrefs;
      if (Object.keys(body).length === 0) {
        setNotice({ ok: true, text: 'Nothing to save.' });
        return;
      }

      const res = await gameAccess.apiFetch(ME_URL, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'if-match': loaded.etag },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const json = (await res.json()) as { data: unknown };
        apply({ me: Me.parse(json.data), etag: res.headers.get('etag') ?? '' });
        setNotice({ ok: true, text: 'Saved.' });
        return;
      }
      const err = ((await res.json().catch(() => null)) as ErrorBody | null)?.error;
      if (res.status === 412) {
        await reload();
        setNotice({
          ok: false,
          text: 'Your profile was changed somewhere else. We loaded the latest version — check it and save again.',
        });
      } else if (res.status === 422) {
        setNotice({ ok: false, text: err?.details?.[0]?.message ?? 'Some fields are not valid.' });
      } else if (res.status === 401) {
        setNotice({ ok: false, text: 'Your session ended. Sign in again to save.' });
      } else {
        setNotice({ ok: false, text: 'Could not save right now. Try again shortly.' });
      }
    } catch {
      setNotice({ ok: false, text: 'Could not save right now. Try again shortly.' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form" onSubmit={save} noValidate>
      <div className="field">
        <label htmlFor="display-name">Display name</label>
        <input
          id="display-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-describedby="display-name-hint"
        />
        <span id="display-name-hint" className="hint">
          What other people at the table see. 1–{DISPLAY_NAME_MAX} characters.
        </span>
      </div>
      <div className="field">
        <label htmlFor="pref-theme">Theme</label>
        <select
          id="pref-theme"
          value={prefs.theme}
          onChange={(e) => set('theme', e.target.value as PreferenceValues['theme'])}
        >
          <option value="system">Match my device</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="pref-units">Distance units</label>
        <select
          id="pref-units"
          value={prefs.distanceUnits}
          onChange={(e) =>
            set('distanceUnits', e.target.value as PreferenceValues['distanceUnits'])
          }
        >
          <option value="feet">Feet</option>
          <option value="meters">Meters</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="pref-quality">Map quality</label>
        <select
          id="pref-quality"
          value={prefs.mapQuality}
          onChange={(e) => set('mapQuality', e.target.value as PreferenceValues['mapQuality'])}
        >
          <option value="low">Low (faster)</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={prefs.reducedMotion}
          onChange={(e) => set('reducedMotion', e.target.checked)}
        />
        Reduce motion
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={prefs.diceAnimation}
          onChange={(e) => set('diceAnimation', e.target.checked)}
        />
        Animate dice rolls
      </label>
      <button type="submit" className="primary" disabled={saving}>
        {saving ? 'Saving…' : 'Save table profile'}
      </button>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'notice' : 'alert'}>
          {notice.text}
        </p>
      )}
    </form>
  );
}
