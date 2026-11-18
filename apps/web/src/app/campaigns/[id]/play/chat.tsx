'use client';

import {
  CHAT_BODY_MAX,
  MemberListResponse,
  type ChatMessage,
  type MemberSummary,
} from '@vtt/shared';
import { useEffect, useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';
import { callGameApi } from '../../../../lib/game-api';

/**
 * Campaign chat and whispers (MVP-2). Whispers are delivered by the server only to the
 * sender and the recipient; the list here just shows what arrived.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function ChatPanel({
  campaignId,
  messages,
  command,
  canPost,
}: {
  campaignId: string;
  messages: ChatMessage[];
  command: Command;
  canPost: boolean;
}) {
  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [body, setBody] = useState('');
  const [to, setTo] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/members`)
      .then(({ json }) => {
        if (!cancelled) setMembers(MemberListResponse.parse(json).data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  const send = async () => {
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    const r = await command('chat.send', { body: text, toProfileId: to || null });
    setBusy(false);
    if (r.ok) setBody('');
    else setError(r.message);
  };

  // Oldest at the top, newest at the bottom, like a conversation.
  const ordered = [...messages].reverse();

  return (
    <section aria-labelledby="chat-heading" className="chat">
      <h2 id="chat-heading" className="small">
        Chat
      </h2>
      <ol className="plain chat-log" data-testid="chat-log" aria-live="polite">
        {ordered.length === 0 && <li className="muted small">No messages yet.</li>}
        {ordered.map((m) => (
          <li
            key={m.id}
            data-whisper={m.to ? 'yes' : 'no'}
            className={m.to ? 'whisper' : undefined}
          >
            <span className="muted small">{time(m.createdAt)}</span> <Who person={m.from} strong />
            {m.to && (
              <span className="muted small">
                {' '}
                whispers to <Who person={m.to} />
              </span>
            )}
            : <span className="chat-body">{m.body}</span>
          </li>
        ))}
      </ol>
      {canPost && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label>
            To{' '}
            <select value={to} onChange={(e) => setTo(e.target.value)} data-testid="chat-to">
              <option value="">Everyone</option>
              {members
                .filter((m) => !m.isSelf)
                .map((m) => (
                  <option key={m.profileId} value={m.profileId}>
                    Whisper: {m.displayName}
                  </option>
                ))}
            </select>
          </label>
          <div className="row">
            <input
              aria-label="Message"
              data-testid="chat-input"
              value={body}
              maxLength={CHAT_BODY_MAX}
              placeholder="Say something…"
              style={{ flex: 1, minWidth: 0 }}
              onChange={(e) => setBody(e.target.value)}
            />
            <button type="submit" disabled={busy || !body.trim()}>
              Send
            </button>
          </div>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

/**
 * A chat name: the character they play (owner request 2026-11-18); hovering shows the
 * account behind it. People without a character (the DM) show their account name.
 */
function Who({
  person,
  strong = false,
}: {
  person: { displayName: string; characterName: string | null };
  strong?: boolean;
}) {
  const name = person.characterName ?? person.displayName;
  const inner = strong ? <strong>{name}</strong> : <>{name}</>;
  if (!person.characterName) return inner;
  return (
    <span
      className="chat-who"
      tabIndex={0}
      title={`Played by ${person.displayName}`}
      aria-label={`${name}, played by ${person.displayName}`}
    >
      {inner}
      <span className="chat-who-tip" role="tooltip">
        Played by <strong>{person.displayName}</strong>
      </span>
    </span>
  );
}
