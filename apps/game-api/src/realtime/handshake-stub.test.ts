import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { BASE_TEST_ENV } from '../test-env.js';
import { attachRealtimeStub, type HelloAck } from './handshake-stub.js';

// T0.41: real Socket.IO handshake over localhost (clearly labeled Phase 0 stub).
const env = loadEnv(BASE_TEST_ENV);
let app: FastifyInstance;
let url: string;
const clients: Socket[] = [];

function client(origin = env.webOrigin): Socket {
  const s = connect(url, {
    transports: ['websocket'],
    extraHeaders: { origin },
    reconnection: false,
    timeout: 3_000,
  });
  clients.push(s);
  return s;
}

const connected = (s: Socket) =>
  new Promise<void>((resolve, reject) => {
    s.once('connect', () => resolve());
    s.once('connect_error', reject);
  });

beforeEach(async () => {
  app = await buildApp({ env, logger: false });
  attachRealtimeStub(app, env);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await app.close();
});

describe('realtime handshake stub (T0.41)', () => {
  it('completes a hello handshake from the web origin', async () => {
    const s = client();
    await connected(s);
    const ack = (await s
      .timeout(3_000)
      .emitWithAck('handshake.hello', { protocolVersion: 1 })) as HelloAck;
    expect(ack).toMatchObject({ ok: true, protocolVersion: 1, stub: true });
  });

  it('rejects an unsupported protocol version or malformed payload', async () => {
    const s = client();
    await connected(s);
    const v2 = (await s
      .timeout(3_000)
      .emitWithAck('handshake.hello', { protocolVersion: 2 })) as HelloAck;
    expect(v2).toEqual({
      ok: false,
      error: { code: 'UNSUPPORTED_PROTOCOL', message: 'Unsupported protocol version.' },
    });
    const junk = (await s.timeout(3_000).emitWithAck('handshake.hello', 'x')) as HelloAck;
    expect(junk).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });

  it('disconnects a client that sends any other event (deny by default)', async () => {
    const s = client();
    await connected(s);
    const reason = new Promise<string>((resolve) => s.once('disconnect', resolve));
    s.emit('token.move', { tokenId: 'x' });
    expect(await reason).toBe('io server disconnect');
  });

  it('refuses a connection from another origin', async () => {
    const s = client('http://evil.example');
    await expect(connected(s)).rejects.toBeTruthy();
  });

  it('does not block graceful shutdown while clients are connected', async () => {
    const s = client();
    await connected(s);
    const started = Date.now();
    await app.close();
    expect(Date.now() - started).toBeLessThan(2_000);
    app = await buildApp({ env, logger: false }); // afterEach closes a fresh instance
  });
});
