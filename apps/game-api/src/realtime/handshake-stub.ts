import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { z } from 'zod';
import type { Env } from '../env.js';

/**
 * PHASE 0 STUB — Socket.IO transport handshake only (T0.41, P0-08).
 *
 * Proves the realtime transport works over localhost with the right CORS policy. It is
 * deliberately NOT the game protocol: there is no authentication yet (the game-access
 * JWT handshake arrives in Phase 1, AUTH_AND_PERMISSIONS.md §4/§9), so it exposes no
 * campaign data, joins no rooms and accepts exactly one harmless event.
 *
 *   client -> "handshake.hello" { protocolVersion: 1 }   (with ack)
 *   server -> ack { ok: true, protocolVersion: 1, stub: true, serverTime }
 *
 * Any other event is a protocol violation and the socket is disconnected (deny by default).
 */
export const STUB_PROTOCOL_VERSION = 1;

const Hello = z.object({ protocolVersion: z.literal(STUB_PROTOCOL_VERSION) }).strict();

export type HelloAck =
  | { ok: true; protocolVersion: 1; stub: true; serverTime: string }
  | { ok: false; error: { code: 'UNSUPPORTED_PROTOCOL' | 'INVALID_PAYLOAD'; message: string } };

export function attachRealtimeStub(app: FastifyInstance, env: Env): Server {
  const io = new Server(app.server, {
    path: '/socket.io',
    serveClient: false,
    cors: { origin: [env.webOrigin], methods: ['GET', 'POST'], credentials: false },
    // Reject cross-origin browser connections at the HTTP level too (CORS alone only
    // stops the browser from READING responses).
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, origin === undefined || origin === env.webOrigin);
    },
    maxHttpBufferSize: 16 * 1024,
    connectTimeout: 10_000,
  });

  io.on('connection', (socket) => {
    app.log.info({ socketId: socket.id }, 'realtime stub: client connected');

    socket.on('handshake.hello', (payload: unknown, ack?: (r: HelloAck) => void) => {
      if (typeof ack !== 'function') return;
      const parsed = Hello.safeParse(payload);
      if (!parsed.success) {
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
      ack({
        ok: true,
        protocolVersion: STUB_PROTOCOL_VERSION,
        stub: true,
        serverTime: new Date().toISOString(),
      });
    });

    socket.onAny((event: string) => {
      if (event === 'handshake.hello') return;
      app.log.warn({ socketId: socket.id }, 'realtime stub: unknown event, disconnecting');
      socket.disconnect(true);
    });
  });

  // Graceful shutdown: drop realtime clients BEFORE Fastify closes the HTTP server,
  // otherwise open WebSocket connections would keep the close waiting.
  app.addHook('preClose', async () => {
    io.disconnectSockets(true);
    io.engine.close();
  });
  return io;
}
