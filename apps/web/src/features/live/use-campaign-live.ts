'use client';

import {
  AccessChangedEvent,
  GameAck,
  SceneActivatedEvent,
  SnapshotAck,
  type Snapshot,
} from '@vtt/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { authClient } from '../../lib/auth-client';
import { gameAccess, NotSignedInError } from '../../lib/game-access-client';
import { connectGameSocket } from '../../lib/game-socket';
import { publicConfig } from '../../lib/public-config';

/**
 * Live campaign view (T2.32; REALTIME_PROTOCOL.md §4.2, §10.2). Joins the campaign room on
 * every (re)connect and REPLACES its whole view with each snapshot the server sends —
 * never merges — so nothing from an older, more privileged view can linger.
 *
 * When the server says our access changed, the old view is dropped at once and we join
 * again; if that is refused, the campaign is gone for us.
 */

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'gone' | 'signed-out' | 'error';

export function useCampaignLive(campaignId: string) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;

    const join = async () => {
      if (!socket || cancelled) return;
      try {
        const raw: unknown = await socket
          .timeout(10_000)
          .emitWithAck('campaign.join', { protocolVersion: 1, campaignId });
        if (cancelled) return;
        const ack = SnapshotAck.parse(raw);
        if (ack.ok) {
          setSnapshot(ack.snapshot);
          setStatus('live');
        } else {
          setSnapshot(null);
          setStatus(ack.error.code === 'NOT_FOUND' ? 'gone' : 'error');
        }
      } catch {
        if (!cancelled) setStatus('error');
      }
    };

    authClient
      .getSession()
      .then(({ data }) => {
        if (!data) throw new NotSignedInError();
        return gameAccess.getToken();
      })
      .then(() => {
        if (cancelled) return;
        socket = connectGameSocket(publicConfig.gameApiUrl);
        socketRef.current = socket;
        socket.on('connect', () => void join());
        socket.on('disconnect', () => {
          if (!cancelled)
            setStatus((s) => (s === 'signed-out' || s === 'gone' ? s : 'reconnecting'));
        });
        socket.on('scene.activated', (e: unknown) => {
          const ev = SceneActivatedEvent.safeParse(e);
          if (!cancelled && ev.success && ev.data.campaignId === campaignId) {
            setSnapshot(ev.data.snapshot);
          }
        });
        socket.on('campaign.access_changed', (e: unknown) => {
          const ev = AccessChangedEvent.safeParse(e);
          if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
          setSnapshot(null); // drop any privileged view first
          setStatus('connecting');
          void join();
        });
        socket.on('session.revoked', () => {
          if (cancelled) return;
          setSnapshot(null);
          setStatus('signed-out');
        });
      })
      .catch((e: unknown) => {
        if (!cancelled) setStatus(e instanceof NotSignedInError ? 'signed-out' : 'error');
      });

    return () => {
      cancelled = true;
      socketRef.current = null;
      socket?.close();
    };
  }, [campaignId]);

  /** DM: put a scene in play (or clear the table with null). Resolves to an error message or null. */
  const activate = useCallback(
    async (sceneId: string | null): Promise<string | null> => {
      const socket = socketRef.current;
      if (!socket?.connected) return 'Not connected. Try again in a moment.';
      try {
        const raw: unknown = await socket.timeout(10_000).emitWithAck('scene.activate', {
          protocolVersion: 1,
          commandId: crypto.randomUUID(),
          campaignId,
          payload: { sceneId },
        });
        const ack = GameAck.parse(raw);
        return ack.ok ? null : ack.error.message;
      } catch {
        return 'The server did not answer. Check the scene in play before trying again.';
      }
    },
    [campaignId],
  );

  return { status, snapshot, activate };
}
