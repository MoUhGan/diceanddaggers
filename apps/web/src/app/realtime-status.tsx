'use client';

import { useEffect, useState } from 'react';
import { authClient } from '../lib/auth-client';
import { gameAccess, NotSignedInError } from '../lib/game-access-client';
import { connectGameSocket } from '../lib/game-socket';
import { publicConfig } from '../lib/public-config';

type State = 'checking' | 'connected' | 'signed-out' | 'unavailable';

/**
 * Shows whether this browser can open an AUTHENTICATED realtime connection to game-api
 * (token from /api/game-access, kept in memory only). Never shows raw errors.
 */
export function RealtimeStatus() {
  const [state, setState] = useState<State>('checking');

  useEffect(() => {
    let cancelled = false;
    let socket: ReturnType<typeof connectGameSocket> | null = null;

    // Ask for a game token only when signed in (avoids a pointless 401 for visitors).
    authClient
      .getSession()
      .then(({ data }) => {
        if (!data) throw new NotSignedInError();
        return gameAccess.getToken();
      })
      .then(() => {
        if (cancelled) return;
        socket = connectGameSocket(publicConfig.gameApiUrl);
        socket.on('connect', async () => {
          try {
            const ack = (await socket
              ?.timeout(5_000)
              .emitWithAck('handshake.hello', { protocolVersion: 1 })) as { ok?: boolean };
            if (!cancelled) setState(ack?.ok ? 'connected' : 'unavailable');
          } catch {
            if (!cancelled) setState('unavailable');
          }
        });
        let revoked = false;
        socket.on('session.revoked', () => {
          revoked = true;
          if (!cancelled) setState('signed-out');
        });
        socket.on('disconnect', () => {
          if (!cancelled && !revoked) setState('checking');
        });
      })
      .catch((e: unknown) => {
        if (!cancelled) setState(e instanceof NotSignedInError ? 'signed-out' : 'unavailable');
      });

    return () => {
      cancelled = true;
      socket?.close();
    };
  }, []);

  const text = {
    checking: 'Connecting…',
    connected: 'Connected',
    'signed-out': 'Sign in to connect.',
    unavailable: 'Unavailable right now.',
  }[state];

  return (
    <span className="server-status-item" aria-live="polite">
      Live connection:{' '}
      <span
        data-testid="realtime-status"
        className={
          state === 'connected' ? 'status-ok' : state === 'unavailable' ? 'status-fail' : ''
        }
      >
        {text}
      </span>
    </span>
  );
}
