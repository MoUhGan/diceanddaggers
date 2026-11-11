import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createGameAccessVerifier, type SessionLookup } from '../security/game-access.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { BASE_TEST_ENV } from '../test-env.js';
import { attachSocketServer, type HelloAck } from './socket-server.js';

// T1.08: Socket.IO connections require a verified game-access token.
const env = loadEnv(BASE_TEST_ENV);
const key = newTestKey();
const lookup: SessionLookup = async (sid) => (sid === 'session-1' ? { profileId: 'p1' } : null);
const verifier = createGameAccessVerifier(gameAccessConfig(key), lookup);
let app: FastifyInstance;
let url: string;
const clients: Socket[] = [];

function client(auth: Record<string, unknown> | undefined, origin = env.webOrigin): Socket {
  const s = connect(url, {
    transports: ['websocket'],
    extraHeaders: { origin },
    reconnection: false,
    timeout: 3_000,
    ...(auth ? { auth } : {}),
  });
  clients.push(s);
  return s;
}

const outcome = (s: Socket) =>
  new Promise<string>((resolve) => {
    s.once('connect', () => resolve('connected'));
    s.once('connect_error', (e) => resolve(`error:${e.message}`));
  });

beforeEach(async () => {
  app = await buildApp({ env, logger: false, verifier });
  attachSocketServer(app, env, verifier);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await app.close();
});

describe('authenticated socket handshake (T1.08)', () => {
  it('connects with a valid token and completes the hello handshake', async () => {
    const s = client({ token: await signTestToken({ key }) });
    expect(await outcome(s)).toBe('connected');
    const ack = (await s
      .timeout(3_000)
      .emitWithAck('handshake.hello', { protocolVersion: 1 })) as HelloAck;
    expect(ack).toMatchObject({ ok: true, protocolVersion: 1 });
  });

  it('refuses missing, malformed, foreign-key and revoked-session tokens with one generic error', async () => {
    const cases: (Record<string, unknown> | undefined)[] = [
      undefined,
      { token: '' },
      { token: 'not-a-jwt' },
      { token: await signTestToken({ key: newTestKey(key.kid) }) },
      { token: await signTestToken({ key, sid: 'session-revoked' }) },
      { token: await signTestToken({ key, exp: -60 }) },
    ];
    for (const auth of cases) {
      expect(await outcome(client(auth)), JSON.stringify(auth)).toBe('error:UNAUTHENTICATED');
    }
  });

  it('refuses a connection from another origin even with a valid token', async () => {
    const s = client({ token: await signTestToken({ key }) }, 'http://evil.example');
    expect(await outcome(s)).toMatch(/^error:/);
  });

  it('disconnects the socket when its token expires', async () => {
    const s = client({ token: await signTestToken({ key, exp: 1 }) });
    expect(await outcome(s)).toBe('connected');
    const expired = new Promise<string>((resolve) =>
      s.once('session.expired', (m) => resolve(m.reason)),
    );
    const closed = new Promise<string>((resolve) => s.once('disconnect', resolve));
    expect(await expired).toBe('TOKEN_EXPIRED');
    expect(await closed).toBe('io server disconnect');
  }, 10_000);

  it('rejects bad hello payloads and disconnects on unknown events', async () => {
    const s = client({ token: await signTestToken({ key }) });
    await outcome(s);
    const v2 = (await s
      .timeout(3_000)
      .emitWithAck('handshake.hello', { protocolVersion: 2 })) as HelloAck;
    expect(v2).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_PROTOCOL' } });
    const reason = new Promise<string>((resolve) => s.once('disconnect', resolve));
    s.emit('token.move', { tokenId: 'x' });
    expect(await reason).toBe('io server disconnect');
  });

  it('does not block graceful shutdown while clients are connected', async () => {
    const s = client({ token: await signTestToken({ key }) });
    await outcome(s);
    const started = Date.now();
    await app.close();
    expect(Date.now() - started).toBeLessThan(2_000);
    app = await buildApp({ env, logger: false }); // afterEach closes a fresh instance
  });
});
