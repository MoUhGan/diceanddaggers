'use client';

import { SceneHelperReply, type SceneDraft, type SceneHelperMode } from '@vtt/shared';
import { useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { Icon, type IconName } from '../ui/icon';
import { SendToPlayersButton } from './table-story';

/**
 * Ask the Keeper (owner request 2026-12-18): the DM's one place for help at the table.
 * Four big buttons, one answer at a time. Ideas for the DM are a plain list; only text
 * meant for the players looks different, and it is never sent without the DM pressing
 * Send (and seeing it in the send dialog). Uses the scene helper, so it needs a map open.
 */
const ASKS: { mode: Exclude<SceneHelperMode, 'plan'>; icon: IconName; label: string }[] = [
  { mode: 'next', icon: 'arrow-right', label: 'What next?' },
  { mode: 'room', icon: 'eye', label: 'Describe it' },
  { mode: 'npc', icon: 'user', label: 'A character' },
  { mode: 'fight', icon: 'swords', label: 'A fight' },
];

const failure = (err: unknown) =>
  err instanceof GameApiError && err.failure.code.startsWith('AI_')
    ? err.failure.message
    : describeFailure(err);

/**
 * The DM notes as short lines: the model writes "Name: …" lines, or one paragraph, which is
 * split into its sentences so the DM can skim it at the table.
 */
export const noteLines = (s: string): string[] => {
  const lines = s
    .split(/\n+/)
    .map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim())
    .filter(Boolean);
  if (lines.length !== 1) return lines;
  return (lines[0] ?? '')
    .split(/(?<=[.!?])\s+(?=[A-Z"“])/)
    .map((l) => l.trim())
    .filter(Boolean);
};

export function KeeperPanel({
  campaignId,
  sceneId,
  sceneName,
}: {
  campaignId: string;
  /** The scene on the table; the Keeper needs one for its context. */
  sceneId: string | null;
  sceneName: string | null;
}) {
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState<SceneHelperMode | 'add' | null>(null);
  const [answer, setAnswer] = useState<{ mode: SceneHelperMode; draft: SceneDraft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  if (!sceneId) {
    return (
      <p className="muted small keeper-empty">
        Open a map first. The Keeper uses the scene on the table and your story to help.
      </p>
    );
  }
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/scenes/${encodeURIComponent(sceneId)}`;

  const run = async (mode: SceneHelperMode) => {
    setBusy(mode);
    setError(null);
    setAdded(null);
    try {
      const { json } = await callGameApi(`${base}/helper`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode, ask: ask.trim() }),
      });
      setAnswer({ mode, draft: SceneHelperReply.parse(json).data.draft });
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(null);
    }
  };

  const addFight = async (draft: SceneDraft) => {
    setBusy('add');
    setError(null);
    try {
      const { json } = await callGameApi(`${base}/helper/apply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ monsters: draft.monsters, notes: draft.dmNotes }),
      });
      const n = (json as { data: { monsters: number } }).data.monsters;
      setAdded(
        n
          ? `${n} creature${n === 1 ? '' : 's'} placed hidden on the map. Reveal them when the fight starts.`
          : 'Saved to your story notes.',
      );
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(null);
    }
  };

  const d = answer?.draft;
  const forYou = d ? (answer.mode === 'next' ? d.ideas : noteLines(d.dmNotes)) : [];

  return (
    <div className="keeper stack" data-testid="keeper-panel">
      <label className="stack-tight small">
        <span className="visually-hidden">What&rsquo;s happening?</span>
        <textarea
          rows={2}
          value={ask}
          maxLength={800}
          placeholder="What's happening? (optional)"
          onChange={(e) => setAsk(e.target.value)}
        />
      </label>
      <div className="keeper-asks">
        {ASKS.map((a) => (
          <button
            key={a.mode}
            type="button"
            className={answer?.mode === a.mode ? 'keeper-ask current' : 'keeper-ask'}
            disabled={busy !== null}
            onClick={() => void run(a.mode)}
          >
            <Icon name={a.icon} /> {busy === a.mode ? 'Thinking…' : a.label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}

      {d && (
        <div className="keeper-answer stack" aria-live="polite">
          {answer.mode === 'fight' && d.monsters && (
            <p className="keeper-monsters">
              <Icon name="swords" /> {d.monsters}
            </p>
          )}
          {forYou.length > 0 && (
            <div>
              <p className="small muted keeper-label">For you</p>
              {answer.mode === 'next' ? (
                <ol className="keeper-ideas">
                  {forYou.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ol>
              ) : (
                <ul className="keeper-notes">
                  {forYou.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {answer.mode === 'fight' && d.monsters && (
            <div className="row">
              <button
                type="button"
                disabled={busy !== null || added !== null}
                onClick={() => void addFight(d)}
              >
                <Icon name="plus" /> {busy === 'add' ? 'Adding…' : 'Add to this map'}
              </button>
              {added && <span className="small">{added}</span>}
            </div>
          )}
          {d.readAloud && (
            <div className="keeper-read">
              <p className="small keeper-label">Read to the players</p>
              <p className="keeper-read-text">{d.readAloud}</p>
              <SendToPlayersButton campaignId={campaignId} text={d.readAloud} />
            </div>
          )}
        </div>
      )}

      <p className="small muted keeper-using">
        Using {sceneName ? `the scene ${sceneName}` : 'this scene'} and your story.
      </p>
    </div>
  );
}
