/**
 * T1.17 — revocation end to end against real PostgreSQL: sign-out kills sockets within
 * the revalidation interval; REST membership/campaign changes evict sockets after commit
 * and the very next request is denied.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CampaignDetail } from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import type { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createCampaignStore } from '../campaigns/campaign-store.js';
import { createMemberStore } from '../campaigns/member-store.js';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createActiveSessionsQuery, createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { SocketRevocationHub } from './revocation-hub.js';
import { attachSocketServer } from './socket-server.js';

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;
let io: Server;
let url = '';
const clients: Socket[] = [];

type Person = { id: string; sid: string; profile: string };
const person = (n: string): Person => ({
  id: `rv-${n}-${run}`,
  sid: `rv-s-${n}-${run}`,
  profile: '',
});
const owner = person('owner');
const player = person('player');
const leaver = person('leaver');
const everyone = [owner, player, leaver];

async function seedPerson(p: Person) {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $1, $2, true)`,
    [p.id, `${p.id}@example.test`],
  );
  p.profile =
    (
      await pool.query<{ id: string }>(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $1) RETURNING id`,
        [p.id],
      )
    ).rows[0]?.id ?? '';
  await pool.query(
    `INSERT INTO session (id, user_id, token, expires_at, updated_at) VALUES ($1, $2, $3, now() + interval '1 hour', now())`,
    [p.sid, p.id, `tok-${p.sid}`],
  );
}

const token = (p: Person) => signTestToken({ key, sub: p.id, sid: p.sid });

async function call(
  p: Person,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url: path,
    headers: {
      authorization: `Bearer ${await token(p)}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
  });
}

async function socketFor(p: Person): Promise<Socket> {
  const s = connect(url, {
    transports: ['websocket'],
    extraHeaders: { origin: env.webOrigin },
    reconnection: false,
    auth: { token: await token(p) },
  });
  clients.push(s);
  await new Promise<void>((res, rej) => {
    s.once('connect', () => res());
    s.once('connect_error', rej);
  });
  return s;
}

const next = <T>(s: Socket, event: string, ms = 3_000) =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`no ${event}`)), ms);
    s.once(event, (v: T) => {
      clearTimeout(t);
      res(v);
    });
  });

async function newCampaign(): Promise<string> {
  const r = await call(
    owner,
    'POST',
    '/api/campaigns',
    { name: `Rv ${randomUUID().slice(0, 4)}` },
    { 'idempotency-key': randomUUID() },
  );
  const id = CampaignDetail.parse((r.json() as { data: unknown }).data).id;
  await pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'player'), ($1, $3, 'player')`,
    [id, player.profile, leaver.profile],
  );
  return id;
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  for (const p of everyone) await seedPerson(p);
  const verifier = createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool));
  const hub = new SocketRevocationHub();
  app = await buildApp({
    env,
    logger: false,
    verifier,
    accessDb: pool,
    revocations: hub,
    campaignStore: createCampaignStore(pool),
    memberStore: createMemberStore(pool),
  });
  io = attachSocketServer(app, env, verifier, {
    activeSessions: createActiveSessionsQuery(pool),
    revalidateEveryMs: 100,
  });
  hub.bind(io);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  url = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  for (const c of clients.splice(0)) c.close();
  await app?.close();
  const profiles = everyone.map((p) => p.profile);
  const ids = everyone.map((p) => p.id);
  const owned = `SELECT id FROM campaigns WHERE owner_profile_id = ANY($1)`;
  await pool.query(
    `DELETE FROM audit_log WHERE campaign_id IN (${owned}) OR actor_profile_id = ANY($1)`,
    [profiles],
  );
  await pool.query(`DELETE FROM campaign_state WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM campaign_members WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM http_idempotency_keys WHERE profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM campaigns WHERE owner_profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [ids]);
  await pool.end();
});

describe('revocation on PostgreSQL (T1.17)', () => {
  it('owner removes a player: the player’s socket is evicted and told; the next REST call is 404', async () => {
    const c = await newCampaign();
    const s = await socketFor(player);
    io.in(`profile:${player.profile}`).socketsJoin(`campaign:${c}`); // Phase 2 will do this via campaign.join
    const notice = next(s, 'campaign.access_changed');
    expect(
      (await call(owner, 'DELETE', `/api/campaigns/${c}/members/${player.profile}`)).statusCode,
    ).toBe(204);
    expect(await notice).toEqual({ campaignId: c, reason: 'membership_changed' });
    expect(await io.in(`campaign:${c}`).fetchSockets()).toHaveLength(0);
    expect((await call(player, 'GET', `/api/campaigns/${c}`)).statusCode).toBe(404);
    await pool.query(
      `UPDATE campaign_members SET is_active = true WHERE campaign_id = $1 AND profile_id = $2`,
      [c, player.profile],
    );
  });

  it('a member leaving and the owner deleting the campaign both evict', async () => {
    const c = await newCampaign();
    const leaving = await socketFor(leaver);
    const staying = await socketFor(player);
    io.in([`profile:${leaver.profile}`, `profile:${player.profile}`]).socketsJoin(`campaign:${c}`);
    const left = next(leaving, 'campaign.access_changed');
    expect(
      (await call(leaver, 'DELETE', `/api/campaigns/${c}/members/${leaver.profile}`)).statusCode,
    ).toBe(204);
    await left;

    const closed = next<{ reason: string }>(staying, 'campaign.access_changed');
    expect((await call(owner, 'DELETE', `/api/campaigns/${c}`)).statusCode).toBe(204);
    expect((await closed).reason).toBe('campaign_deleted');
    expect(await io.in(`campaign:${c}`).fetchSockets()).toHaveLength(0);
  });

  it('archiving notifies the campaign room', async () => {
    const c = await newCampaign();
    const s = await socketFor(player);
    io.in(`profile:${player.profile}`).socketsJoin(`campaign:${c}`);
    let v = CampaignDetail.parse(
      ((await call(owner, 'GET', `/api/campaigns/${c}`)).json() as { data: unknown }).data,
    ).version;
    const r1 = await call(
      owner,
      'PATCH',
      `/api/campaigns/${c}`,
      { status: 'active' },
      { 'if-match': `"${v}"` },
    );
    v = CampaignDetail.parse((r1.json() as { data: unknown }).data).version;
    const notice = next<{ reason: string }>(s, 'campaign.access_changed');
    expect(
      (
        await call(
          owner,
          'PATCH',
          `/api/campaigns/${c}`,
          { status: 'archived' },
          { 'if-match': `"${v}"` },
        )
      ).statusCode,
    ).toBe(200);
    expect((await notice).reason).toBe('campaign_archived');
  });

  it('signing out (session row deleted) disconnects that session’s sockets within the interval', async () => {
    const s = await socketFor(leaver);
    const revoked = next<{ reason: string }>(s, 'session.revoked', 2_000);
    const t0 = Date.now();
    await pool.query(`DELETE FROM session WHERE id = $1`, [leaver.sid]); // what Better Auth sign-out does
    expect(await revoked).toEqual({ reason: 'SESSION_ENDED' });
    expect(Date.now() - t0).toBeLessThan(1_000); // interval is 100 ms in this test (15 s in production)
    // REST was already immediate: the token is refused on the next request.
    expect((await call(leaver, 'GET', '/api/campaigns')).statusCode).toBe(401);
    // A fresh connection with the old token is refused too.
    const again = connect(url, {
      transports: ['websocket'],
      extraHeaders: { origin: env.webOrigin },
      reconnection: false,
      auth: { token: await token(leaver) },
    });
    clients.push(again);
    expect(await new Promise((res) => again.once('connect_error', (e) => res(e.message)))).toBe(
      'UNAUTHENTICATED',
    );
  });
});
