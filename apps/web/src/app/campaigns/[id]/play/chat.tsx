'use client';

import { Icon } from '../../../../features/ui/icon';
import {
  CHAT_BODY_MAX,
  MemberListResponse,
  type ChatMessage,
  type MemberSummary,
} from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import type { CommandResult } from '../../../../features/live/use-campaign-live';
import { callGameApi } from '../../../../lib/game-api';
import { LogText, type NameColors } from './log-line';
import { PresenceDot } from '../../../../features/live/campaign-presence';

/**
 * Campaign chat and whispers (MVP-2; redesigned like a messenger, owner feedback
 * 2026-11-18). Whispers are delivered by the server only to the sender and the recipient;
 * the list here just shows what arrived. Your messages sit on the right.
 */

type Command = (type: string, payload: unknown, expectedVersion?: number) => Promise<CommandResult>;

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const HUES = [210, 150, 280, 20, 340, 180, 45, 260, 100, 0];
/** A steady colour per person (from their id). */
function hueOf(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length] ?? 210;
}

export function ChatPanel({
  campaignId,
  messages,
  command,
  canPost,
  log = [],
  colors = new Map(),
}: {
  /** The battle log (owner request 2026-11-18: it reads in the chat), newest first. */
  log?: readonly { id: string; round: number; text: string; at: string }[];
  /** Name → colour for the log lines (players' token colours; the DM's creatures red). */
  colors?: NameColors;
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
  const logRef = useRef<HTMLOListElement | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);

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

  // Keep the newest message in view.
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, log.length]);

  const me = members.find((m) => m.isSelf)?.profileId ?? null;
  const send = async () => {
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    const r = await command('chat.send', { body: text, toProfileId: to || null });
    setBusy(false);
    if (r.ok) {
      setBody('');
      if (boxRef.current) boxRef.current.style.height = '';
    } else setError(r.message);
  };

  // Oldest at the top, newest at the bottom, like a conversation; battle lines in between.
  const ordered = [...messages].reverse();
  type Item =
    | { kind: 'msg'; at: number; m: ChatMessage }
    | { kind: 'log'; at: number; l: (typeof log)[number] };
  const items: Item[] = [
    ...ordered.map((m) => ({ kind: 'msg' as const, at: Date.parse(m.createdAt), m })),
    ...log.map((l) => ({ kind: 'log' as const, at: Date.parse(l.at), l })),
  ].sort((a, b) => a.at - b.at);
  const whisperTo = members.find((m) => m.profileId === to);

  return (
    <section aria-labelledby="chat-heading" className="chat chat2">
      <h2 id="chat-heading" className="sr-only">
        Chat
      </h2>
      <ol
        className="plain chat-log chat2-log"
        data-testid="chat-log"
        aria-live="polite"
        ref={logRef}
      >
        {items.length === 0 && (
          <li className="chat2-empty muted small">No messages yet. Say hello to the table.</li>
        )}
        {items.map((it, i) => {
          if (it.kind === 'log') {
            return (
              <li key={`log-${it.l.id}`} className="chat2-battle" data-battle="yes">
                <span className="chat2-battle-round" aria-hidden="true">
                  <Icon name="swords" /> R{it.l.round}
                </span>{' '}
                <span>
                  <LogText text={it.l.text} colors={colors} />
                </span>
              </li>
            );
          }
          const m = it.m;
          const mine = m.from.profileId === me;
          const before = items[i - 1];
          const prev = before?.kind === 'msg' ? before.m : undefined;
          // A run of messages from the same person (and the same whisper) shows the name once.
          const first =
            !prev ||
            prev.from.profileId !== m.from.profileId ||
            (prev.to?.profileId ?? null) !== (m.to?.profileId ?? null) ||
            Date.parse(m.createdAt) - Date.parse(prev.createdAt) > 5 * 60_000;
          const hue = hueOf(m.from.profileId);
          return (
            <li
              key={m.id}
              data-whisper={m.to ? 'yes' : 'no'}
              className={`chat2-msg${mine ? ' mine' : ''}${m.to ? ' whisper' : ''}${first ? ' first' : ''}`}
            >
              {!mine && (
                <span
                  className="chat2-avatar"
                  aria-hidden="true"
                  style={{
                    visibility: first ? 'visible' : 'hidden',
                    background: `hsl(${hue} 55% 42%)`,
                  }}
                >
                  {(m.from.characterName ?? m.from.displayName).slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="chat2-stack">
                {first && (
                  <span className="chat2-meta">
                    {!mine && (
                      <span style={{ color: `hsl(${hue} 70% 68%)` }}>
                        <PresenceDot profileId={m.from.profileId} />
                        <Who person={m.from} strong />
                      </span>
                    )}
                    {m.to && (
                      <span className="chat2-whisper-tag">
                        <Icon name="lock" />{' '}
                        {mine ? (
                          <>
                            to <Who person={m.to} />
                          </>
                        ) : (
                          'whisper'
                        )}
                      </span>
                    )}
                    <span className="chat2-time">{time(m.createdAt)}</span>
                  </span>
                )}
                <span className="chat-body chat2-bubble" title={time(m.createdAt)}>
                  {m.body}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      {canPost && (
        <form
          className="chat2-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <select
            className={`chat2-to${to ? ' whispering' : ''}`}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            data-testid="chat-to"
            aria-label="Who sees it"
            title={whisperTo ? `Whisper to ${whisperTo.displayName}` : 'Everyone'}
          >
            <option value="">
              <Icon name="users" /> Everyone
            </option>
            {members
              .filter((m) => !m.isSelf)
              .map((m) => (
                <option key={m.profileId} value={m.profileId}>
                  <Icon name="lock" /> {m.displayName}
                </option>
              ))}
          </select>
          <textarea
            ref={boxRef}
            aria-label="Message"
            data-testid="chat-input"
            rows={1}
            value={body}
            maxLength={CHAT_BODY_MAX}
            placeholder={whisperTo ? `Whisper to ${whisperTo.displayName}…` : 'Message the table…'}
            onChange={(e) => {
              setBody(e.target.value);
              // Grow with the text, up to a few lines.
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="submit"
            className="chat2-send"
            disabled={busy || !body.trim()}
            aria-label="Send"
            title="Send (Enter)"
          >
            <Icon name="send" />
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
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
