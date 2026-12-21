'use client';

import {
  AccessChangedEvent,
  PRESENCE_EVENTS,
  PresenceUpdatedEvent,
  PresenceWatchAck,
  type PresenceStatus,
} from '@vtt/shared';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Socket } from 'socket.io-client';
import { authClient } from '../../lib/auth-client';
import { gameAccess } from '../../lib/game-access-client';
import { connectGameSocket } from '../../lib/game-socket';
import { publicConfig } from '../../lib/public-config';
import { JOIN_TIMEOUT_MS } from './reconnect-timing';

/**
 * Who is online, on every campaign page (owner request 2026-12-18). A light connection that
 * only watches presence (`presence.watch`): any member counts as online while a campaign
 * page is open and visible, "away" when it sits in a background tab. It never carries game
 * state; the table keeps its own connection. When not known (signed out, connecting, no
 * longer a member) nobody is shown, rather than everyone as offline.
 */

const HEARTBEAT_EVERY_MS = 15_000;

export type Presence = {
  /** False until the first list arrives, and after the connection drops. */
  known: boolean;
  status(profileId: string): PresenceStatus | 'offline';
  /** When this page saw them go offline (newer than a "last seen" loaded earlier). */
  leftAt(profileId: string): string | null;
};

const UNKNOWN: Presence = { known: false, status: () => 'offline', leftAt: () => null };
const PresenceContext = createContext<Presence>(UNKNOWN);

export function usePresence(): Presence {
  return useContext(PresenceContext);
}

export function CampaignPresenceProvider({
  campaignId,
  children,
}: {
  campaignId: string;
  children: ReactNode;
}) {
  const [map, setMap] = useState<ReadonlyMap<string, PresenceStatus> | null>(null);
  const [left, setLeft] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const watch = async () => {
      if (!socket || cancelled) return;
      try {
        const raw: unknown = await socket
          .timeout(JOIN_TIMEOUT_MS)
          .emitWithAck(PRESENCE_EVENTS.watch, { protocolVersion: 1, campaignId });
        if (cancelled) return;
        const ack = PresenceWatchAck.parse(raw);
        setMap(ack.ok ? new Map(ack.members.map((m) => [m.profileId, m.status])) : null);
        if (!ack.ok && ack.error.retryable) retry = setTimeout(() => void watch(), 10_000);
      } catch {
        if (cancelled) return;
        setMap(null);
        retry = setTimeout(() => void watch(), 10_000);
      }
    };

    authClient
      .getSession()
      .then(({ data }) => (data ? gameAccess.getToken() : Promise.reject(new Error('signed out'))))
      .then(() => {
        if (cancelled) return;
        socket = connectGameSocket(publicConfig.gameApiUrl);
        socket.on('connect', () => void watch());
        socket.on('disconnect', () => {
          if (!cancelled) setMap(null);
        });
        socket.on(PRESENCE_EVENTS.updated, (e: unknown) => {
          const ev = PresenceUpdatedEvent.safeParse(e);
          if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
          const { profileId, status } = ev.data;
          if (status === 'offline') {
            const at = new Date().toISOString();
            setLeft((cur) => new Map(cur).set(profileId, at));
          }
          setMap((cur) => {
            if (!cur) return cur;
            const next = new Map(cur);
            if (status === 'offline') next.delete(profileId);
            else next.set(profileId, status);
            return next;
          });
        });
        // Access changed (role, removal, archive): forget what we knew, then ask again;
        // a non-member is refused and sees no dots.
        socket.on('campaign.access_changed', (e: unknown) => {
          const ev = AccessChangedEvent.safeParse(e);
          if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
          setMap(null);
          void watch();
        });
        socket.on('session.revoked', () => {
          if (!cancelled) setMap(null);
        });
      })
      .catch(() => undefined);

    // Heartbeat only while the page is visible; coming back sends one at once.
    const heartbeat = () => {
      if (cancelled || !socket?.connected || document.visibilityState !== 'visible') return;
      socket.emit(PRESENCE_EVENTS.heartbeat, { protocolVersion: 1, campaignId });
    };
    const beatTimer = setInterval(heartbeat, HEARTBEAT_EVERY_MS);
    document.addEventListener('visibilitychange', heartbeat);

    return () => {
      cancelled = true;
      clearInterval(beatTimer);
      if (retry) clearTimeout(retry);
      document.removeEventListener('visibilitychange', heartbeat);
      socket?.close();
    };
  }, [campaignId]);

  const value: Presence = map
    ? {
        known: true,
        status: (id) => map.get(id) ?? 'offline',
        leftAt: (id) => left.get(id) ?? null,
      }
    : UNKNOWN;
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

const TEXT = { online: 'Online', away: 'Away', offline: 'Offline' } as const;

/** "Seen 5 minutes ago", "Seen yesterday", "Seen 3 days ago", or "Never seen". */
export function seenAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'Not seen yet';
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (mins < 2) return 'Seen just now';
  if (mins < 60) return `Seen ${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Seen ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Seen yesterday';
  if (days < 30) return `Seen ${days} days ago`;
  return `Seen ${new Date(iso).toLocaleDateString()}`;
}

/**
 * The dot beside a person's name. Status is also given in words (screen readers, and a
 * tooltip), never by colour alone. With `withText`, the words show beside the dot; for an
 * offline person with `lastSeenAt`, they say when they were last seen.
 */
export function PresenceDot({
  profileId,
  lastSeenAt,
  withText = false,
}: {
  profileId: string;
  lastSeenAt?: string | null;
  withText?: boolean;
}) {
  const p = usePresence();
  if (!p.known) return null;
  const status = p.status(profileId);
  const left = p.leftAt(profileId);
  const seen = left && (!lastSeenAt || left > lastSeenAt) ? left : lastSeenAt;
  const words = status === 'offline' && lastSeenAt !== undefined ? seenAgo(seen) : TEXT[status];
  return (
    <span className="presence-tag" data-presence={status} title={withText ? undefined : words}>
      <span className={`presence-dot presence-${status}`} aria-hidden="true" />
      {withText ? (
        <span className="presence-words muted small">{words}</span>
      ) : (
        <span className="visually-hidden">{words}</span>
      )}
    </span>
  );
}
