import { io, type Socket } from 'socket.io-client';
import { CONNECT_TIMEOUT_MS, RECONNECT_DELAY_MAX_MS } from '../features/live/reconnect-timing';
import { gameAccess, NotSignedInError, type GameAccessClient } from './game-access-client';

/**
 * Authenticated Socket.IO connection to game-api (T1.09). The token is supplied through
 * the handshake `auth` callback, which socket.io calls on EVERY (re)connect, so a fresh
 * token is always used; it never appears in the URL.
 */
export function connectGameSocket(apiUrl: string, client: GameAccessClient = gameAccess): Socket {
  let retriedAuth = false;
  const socket = io(apiUrl, {
    transports: ['websocket'],
    autoConnect: false,
    // Bounded so a held offline command outlasts a reconnect (features/live/reconnect-timing).
    reconnectionDelayMax: RECONNECT_DELAY_MAX_MS,
    timeout: CONNECT_TIMEOUT_MS, // socket.io's default is 20 s per hanging attempt
    auth: (cb) => {
      client.getToken().then(
        (token) => cb({ token }),
        () => cb({}), // not signed in: the server will refuse the handshake
      );
    },
  });

  socket.on('connect', () => {
    retriedAuth = false;
  });

  // A refused handshake may just mean the cached token went stale: refresh once.
  socket.on('connect_error', (err) => {
    if (err.message !== 'UNAUTHENTICATED' || retriedAuth) return;
    retriedAuth = true;
    client
      .refresh()
      .then(() => socket.connect())
      .catch((e: unknown) => {
        if (e instanceof NotSignedInError) socket.disconnect();
      });
  });

  // The server ends sockets whose token expired; reconnect with a new one.
  socket.on('session.expired', () => {
    client
      .refresh()
      .then(() => socket.connect())
      .catch(() => socket.disconnect());
  });

  // The Better Auth session behind this connection ended (signed out elsewhere, password
  // reset, expiry): drop the in-memory token and stay disconnected (T1.17).
  socket.on('session.revoked', () => {
    client.clear();
    socket.disconnect();
  });

  socket.connect();
  return socket;
}
