import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { z } from 'zod';
import type { Env } from '../env.js';
import type { GameAccessVerifier, Principal } from '../security/game-access.js';

/**
 * Socket.IO server (T1.08). Every connection must present a valid game-access token in
 * the handshake `auth` payload (never a URL query); the verified principal is attached
 * to the socket. Campaign rooms and game commands arrive in Phase 2 and will re-check
 * membership on every command (REALTIME_PROTOCOL.md §4, §11).
 *
 *   client -> "handshake.hello" { protocolVersion: 1 }   (with ack)
 *   server -> ack { ok: true, protocolVersion: 1, serverTime }
 *
 * Unknown events disconnect the socket (deny by default). A socket is disconnected when
 * its token expires; the client must reconnect with a fresh token.
 */
export const PROTOCOL_VERSION = 1;

const Hello = z.object({ protocolVersion: z.literal(PROTOCOL_VERSION) }).strict();
const HandshakeAuth = z.object({ token: z.string().min(1).max(4096) }).loose();

export type HelloAck =
  | { ok: true; protocolVersion: 1; serverTime: string }
  | { ok: false; error: { code: 'UNSUPPORTED_PROTOCOL' | 'INVALID_PAYLOAD'; message: string } };

declare module 'socket.io' {
  interface SocketData {
    principal?: Principal;
  }
}

export function attachSocketServer(
  app: FastifyInstance,
  env: Env,
  verifier: GameAccessVerifier,
): Server {
  const io = new Server(app.server, {
    path: '/socket.io',
    serveClient: false,
    cors: { origin: [env.webOrigin], methods: ['GET', 'POST'], credentials: false },
    // Reject cross-origin browser connections at the HTTP level too.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, origin === undefined || origin === env.webOrigin);
    },
    maxHttpBufferSize: 16 * 1024,
    connectTimeout: 10_000,
  });

  // Authentication runs once per connection, before any event handler (AUTH §9).
  io.use((socket, next) => {
    const parsed = HandshakeAuth.safeParse(socket.handshake.auth);
    if (!parsed.success) {
      next(new Error('UNAUTHENTICATED'));
      return;
    }
    verifier
      .verifyToken(parsed.data.token)
      .then((principal) => {
        socket.data.principal = principal;
        next();
      })
      .catch(() => next(new Error('UNAUTHENTICATED'))); // one generic reason, no details
  });

  io.on('connection', (socket) => {
    const principal = socket.data.principal;
    if (!principal) {
      socket.disconnect(true);
      return;
    }
    app.log.info({ socketId: socket.id, profileId: principal.profileId }, 'socket connected');

    // Token lifetime bounds the connection: no indefinitely authorized sockets.
    const msLeft = principal.expiresAt - Date.now();
    const expiry = setTimeout(
      () => {
        socket.emit('session.expired', { reason: 'TOKEN_EXPIRED' });
        socket.disconnect(true);
      },
      Math.max(0, msLeft),
    );
    socket.on('disconnect', () => clearTimeout(expiry));

    socket.on('handshake.hello', (payload: unknown, ack?: (r: HelloAck) => void) => {
      if (typeof ack !== 'function') return;
      const ok = Hello.safeParse(payload);
      if (!ok.success) {
        const unsupported =
          typeof payload === 'object' && payload !== null && 'protocolVersion' in payload;
        ack({
          ok: false,
          error: unsupported
            ? { code: 'UNSUPPORTED_PROTOCOL', message: 'Unsupported protocol version.' }
            : { code: 'INVALID_PAYLOAD', message: 'Invalid handshake.' },
        });
        return;
      }
      ack({ ok: true, protocolVersion: PROTOCOL_VERSION, serverTime: new Date().toISOString() });
    });

    socket.onAny((event: string) => {
      if (event === 'handshake.hello') return;
      app.log.warn({ socketId: socket.id }, 'unknown socket event, disconnecting');
      socket.disconnect(true);
    });
  });

  // Graceful shutdown: drop clients BEFORE Fastify closes the HTTP server.
  app.addHook('preClose', async () => {
    io.disconnectSockets(true);
    io.engine.close();
  });
  return io;
}
