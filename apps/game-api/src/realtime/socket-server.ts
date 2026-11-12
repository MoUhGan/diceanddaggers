import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { z } from 'zod';
import type { Env } from '../env.js';
import type { GameAccessVerifier, Principal } from '../security/game-access.js';
import type { ActiveSessionsQuery } from '../security/session-lookup.js';
import { createLiveRooms, liveEventNames, type LiveDeps, type LiveRooms } from './live-rooms.js';
import { LIVE_COMMANDS } from './commands.js';
import {
  DEFAULT_LIVE_RATE_LIMITS,
  RateLimiter,
  RefusalLog,
  type LiveRateLimits,
} from './rate-limits.js';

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
 *
 * Revocation (T1.17): every socket joins `profile:<id>` and `session:<sid>`. Every
 * ~15 s the server re-checks, in one query, that each connected socket's Better Auth
 * session is still active (REALTIME_PROTOCOL.md §3); sockets whose session ended
 * (sign-out, expiry, password reset) get `session.revoked` and are disconnected.
 */

export const REVALIDATE_INTERVAL_MS = 15_000;

export type SocketServerOptions = {
  /** Batch session check; when omitted, idle revalidation is disabled (unit tests). */
  activeSessions?: ActiveSessionsQuery;
  revalidateEveryMs?: number;
  /** Live-traffic limits (T2.38); defaults apply when absent. */
  rateLimits?: Partial<LiveRateLimits>;
  /** Campaign rooms and live commands (T2.32). Without it only the handshake exists. */
  live?: Pick<
    LiveDeps,
    'snapshots' | 'pipeline' | 'previews' | 'presence' | 'playable' | 'playRecheckMs'
  > & {
    commands?: LiveDeps['commands'];
  };
};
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
  opts: SocketServerOptions = {},
): Server & { live: LiveRooms | undefined } {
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

  const live = opts.live
    ? createLiveRooms(io, {
        ...opts.live,
        commands: opts.live.commands ?? LIVE_COMMANDS,
        log: app.log,
        ...(opts.rateLimits ? { rateLimits: opts.rateLimits } : {}),
        ...(opts.activeSessions ? { activeSessions: opts.activeSessions } : {}),
      })
    : undefined;
  const allowed = new Set<string>([
    'handshake.hello',
    ...(live ? liveEventNames(opts.live?.commands ?? LIVE_COMMANDS) : []),
  ]);

  // Authentication runs once per connection, before any event handler (AUTH §9).
  // Failed handshakes are limited per client address (T2.38, §11.2). Once exhausted,
  // handshakes from that address are refused with the same generic reason, unverified.
  // NOTE: behind a proxy (Railway, Gate C) the address must come from a trusted header.
  const authFailures = new RateLimiter(
    opts.rateLimits?.authFailure ?? DEFAULT_LIVE_RATE_LIMITS.authFailure,
  );
  const authRefusals = new RefusalLog();
  const failed = (address: string, next: (err?: Error) => void) => {
    const now = Date.now();
    if (!authFailures.take(address, now) && authRefusals.shouldLog(address, now)) {
      app.log.warn({ address }, 'socket handshake failures over limit');
    }
    next(new Error('UNAUTHENTICATED')); // one generic reason, no details
  };
  io.use((socket, next) => {
    const address = socket.handshake.address;
    const now = Date.now();
    if (authFailures.exhausted(address, now)) {
      if (authRefusals.shouldLog(address, now)) {
        app.log.warn({ address }, 'socket handshake refused: too many failures');
      }
      next(new Error('UNAUTHENTICATED'));
      return;
    }
    const parsed = HandshakeAuth.safeParse(socket.handshake.auth);
    if (!parsed.success) {
      failed(address, next);
      return;
    }
    verifier
      .verifyToken(parsed.data.token)
      .then((principal) => {
        socket.data.principal = principal;
        next();
      })
      .catch(() => failed(address, next));
  });

  io.on('connection', (socket) => {
    const principal = socket.data.principal;
    if (!principal) {
      socket.disconnect(true);
      return;
    }
    app.log.info({ socketId: socket.id, profileId: principal.profileId }, 'socket connected');
    // Server-side addressing for revocation; never joined or named by the client.
    void socket.join([`profile:${principal.profileId}`, `session:${principal.sessionId}`]);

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

    live?.register(socket);

    socket.onAny((event: string) => {
      if (allowed.has(event)) return;
      app.log.warn({ socketId: socket.id }, 'unknown socket event, disconnecting');
      socket.disconnect(true);
    });
  });

  let revalidator: NodeJS.Timeout | null = null;
  const activeSessions = opts.activeSessions;
  if (activeSessions) {
    let running = false;
    revalidator = setInterval(() => {
      if (running) return; // never overlap slow checks
      running = true;
      void revalidate(io, activeSessions)
        .catch((err: unknown) => app.log.error({ err }, 'socket revalidation failed'))
        .finally(() => {
          running = false;
        });
    }, opts.revalidateEveryMs ?? REVALIDATE_INTERVAL_MS);
    revalidator.unref();
  }

  // Graceful shutdown: drop clients BEFORE Fastify closes the HTTP server.
  app.addHook('preClose', async () => {
    if (revalidator) clearInterval(revalidator);
    live?.close();
    io.disconnectSockets(true);
    io.engine.close();
  });
  return Object.assign(io, { live });
}

/** Disconnect every socket whose session is no longer active. Exported for tests. */
export async function revalidate(io: Server, activeSessions: ActiveSessionsQuery): Promise<number> {
  const sockets = await io.fetchSockets();
  const pairs = new Map<string, { sessionId: string; authUserId: string }>();
  for (const sock of sockets) {
    const p = sock.data.principal;
    if (p) pairs.set(p.sessionId, { sessionId: p.sessionId, authUserId: p.authUserId });
  }
  const active = await activeSessions([...pairs.values()]);
  let revoked = 0;
  for (const sock of sockets) {
    const p = sock.data.principal;
    if (!p || !active.has(p.sessionId)) {
      sock.emit('session.revoked', { reason: 'SESSION_ENDED' });
      sock.disconnect(true);
      revoked++;
    }
  }
  return revoked;
}
