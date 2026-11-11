import type { FastifyInstance } from 'fastify';
import type { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createGameAccessVerifier, type SessionLookup } from '../security/game-access.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { BASE_TEST_ENV } from '../test-env.js';
import { SocketRevocationHub } from './revocation-hub.js';
import { attachSocketServer } from './socket-server.js';

// T1.17: idle-socket revalidation and post-commit eviction.
const env = loadEnv(BASE_TEST_ENV);
const key = newTestKey();
const sessions: Record<string, string> = { 's-alice': 'alice', 's-bob': 'bob' };
const lookup: SessionLookup = async (sid) => (sessions[sid] ? { profileId: sessions[sid] } : null);
const verifier = createGameAccessVerifier(gameAccessConfig(key), lookup);
let active = new Set<string>();
let app: FastifyInstance;
let io: Server;
let hub: SocketRevocationHub;
let url = '';
const clients: Socket[] = [];

async function client(sid: string, sub: string): Promise<Socket> {
  const s = connect(url, {
    transports: ['websocket'],
    extraHeaders: { origin: env.webOrigin },
    reconnection: false,
    auth: { token: await signTestToken({ key, sid, sub }) },
  });
  clients.push(s);
  await new Promise<void>((res, rej) => {
    s.once('connect', () => res());
    s.once('connect_error', rej);
  });
  return s;
}

const next = <T>(s: Socket, event: string, ms = 2_000) =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`no ${event}`)), ms);
    s.once(event, (v: T) => {
      clearTimeout(t);
      res(v);
    });
  });

const silentFor = (s: Socket, event: string, ms: number) =>
  new Promise<boolean>((res) => {
    const h = () => res(false);
    s.once(event, h);
    setTimeout(() => {
      s.off(event, h);
      res(true);
    }, ms);
  });

beforeEach(async () => {
  active = new Set(['s-alice', 's-bob']);
  app = await buildApp({ env, logger: false, verifier });
  io = attachSocketServer(app, env, verifier, {
    activeSessions: async (pairs) =>
      new Set(pairs.map((p) => p.sessionId).filter((s) => active.has(s))),
    revalidateEveryMs: 50,
  });
  hub = new SocketRevocationHub();
  hub.bind(io);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await app.close();
});

describe('idle socket revalidation (T1.17)', () => {
  it('a socket whose session ended is told and disconnected; others stay', async () => {
    const alice = await client('s-alice', 'alice');
    const bob = await client('s-bob', 'bob');
    const revoked = next<{ reason: string }>(alice, 'session.revoked');
    const gone = next(alice, 'disconnect');
    active.delete('s-alice'); // e.g. signed out in the web app
    expect(await revoked).toEqual({ reason: 'SESSION_ENDED' });
    await gone;
    expect(await silentFor(bob, 'disconnect', 200)).toBe(true);
    expect(bob.connected).toBe(true);
  });
});

describe('post-commit eviction (T1.17)', () => {
  it('membersChanged: only the affected person is told, and leaves the campaign rooms', async () => {
    const alice = await client('s-alice', 'alice');
    const bob = await client('s-bob', 'bob');
    io.in('profile:alice').socketsJoin(['campaign:c1', 'campaign:c1:dm']);
    io.in('profile:bob').socketsJoin(['campaign:c1']);

    const notice = next(alice, 'campaign.access_changed');
    const bobQuiet = silentFor(bob, 'campaign.access_changed', 200);
    hub.membersChanged('c1', ['alice']);
    expect(await notice).toEqual({ campaignId: 'c1', reason: 'membership_changed' });
    expect(await bobQuiet).toBe(true);
    const inDm = await io.in('campaign:c1:dm').fetchSockets();
    const inCampaign = await io.in('campaign:c1').fetchSockets();
    expect(inDm).toHaveLength(0);
    expect(inCampaign.map((s) => s.data.principal?.profileId)).toEqual(['bob']);
  });

  it('campaignClosed: everyone in the campaign is told and the rooms are emptied', async () => {
    const alice = await client('s-alice', 'alice');
    const bob = await client('s-bob', 'bob');
    io.in('profile:alice').socketsJoin(['campaign:c2', 'campaign:c2:dm']);
    io.in('profile:bob').socketsJoin(['campaign:c2']);
    const a = next(alice, 'campaign.access_changed');
    const b = next(bob, 'campaign.access_changed');
    hub.campaignClosed('c2', 'campaign_deleted');
    expect(await a).toEqual({ campaignId: 'c2', reason: 'campaign_deleted' });
    expect(await b).toEqual({ campaignId: 'c2', reason: 'campaign_deleted' });
    expect(await io.in(['campaign:c2', 'campaign:c2:dm']).fetchSockets()).toHaveLength(0);
  });

  it('an unbound hub is a harmless no-op', () => {
    const idle = new SocketRevocationHub();
    expect(() => idle.membersChanged('c', ['x'])).not.toThrow();
    expect(() => idle.campaignClosed('c', 'campaign_archived')).not.toThrow();
  });
});
