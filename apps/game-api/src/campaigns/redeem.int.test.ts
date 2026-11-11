/**
 * T1.15 — invitation redemption against real PostgreSQL (test database, synthetic
 * rows) through the real token verifier and session lookup.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  CampaignDetail,
  CreatedInvite,
  ErrorResponse,
  INVITE_INVALID_MESSAGE,
  noGrants,
  RedeemInviteResult,
} from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { createCampaignStore } from './campaign-store.js';
import { createInviteStore } from './invite-store.js';
import type { RedeemLimits } from './redeem-routes.js';
import { createRedeemStore } from './redeem-store.js';

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;
const extraApps: FastifyInstance[] = [];

type Person = { id: string; sid: string; profile: string; name: string; verified: boolean };
const person = (n: string, verified = true): Person => ({
  id: `rd-${n}-${run}`,
  sid: `rd-s-${n}-${run}`,
  profile: '',
  name: n,
  verified,
});
const owner = person('Owner');
const joiner = person('Joiner');
const unverified = person('Unverified', false);
const player = person('Player'); // active player
const former = person('Former'); // inactive co-DM with grants
const crowd = Array.from({ length: 10 }, (_, i) => person(`Crowd${i}`));
const everyone = [owner, joiner, unverified, player, former, ...crowd];
let A = '';

const generous: RedeemLimits = {
  perProfile: { max: 1000, windowMs: 60_000 },
  perIp: { max: 1000, windowMs: 60_000 },
};

async function seedPerson(p: Person) {
  await pool.query(`INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, $4)`, [
    p.id,
    p.name,
    `${p.id}@example.test`,
    p.verified,
  ]);
  p.profile =
    (
      await pool.query<{ id: string }>(
        `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $2) RETURNING id`,
        [p.id, p.name],
      )
    ).rows[0]?.id ?? '';
  await pool.query(
    `INSERT INTO session (id, user_id, token, expires_at, updated_at) VALUES ($1, $2, $3, now() + interval '1 hour', now())`,
    [p.sid, p.id, `tok-${p.sid}`],
  );
}

function makeApp(redeemLimits: RedeemLimits) {
  return buildApp({
    env,
    logger: false,
    verifier: createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    accessDb: pool,
    campaignStore: createCampaignStore(pool),
    inviteStore: createInviteStore(pool),
    redeemStore: createRedeemStore(pool),
    redeemLimits,
  });
}

async function call(
  a: FastifyInstance,
  p: Person,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  opts: { body?: unknown; headers?: Record<string, string>; ip?: string } = {},
): Promise<LightMyRequestResponse> {
  return a.inject({
    method,
    url,
    ...(opts.ip ? { remoteAddress: opts.ip } : {}),
    headers: {
      authorization: `Bearer ${await signTestToken({ key, sub: p.id, sid: p.sid })}`,
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...opts.headers,
    },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
}

const redeem = (
  p: Person,
  inviteCode: unknown,
  idem: string = randomUUID(),
  a: FastifyInstance = app,
  ip?: string,
) =>
  call(a, p, 'POST', '/api/invites/redeem', {
    body: { inviteCode },
    headers: { 'idempotency-key': idem },
    ...(ip ? { ip } : {}),
  });
const ok = (r: LightMyRequestResponse) =>
  RedeemInviteResult.parse((r.json() as { data: unknown }).data);
const err = (r: LightMyRequestResponse) => ErrorResponse.parse(r.json()).error;

async function newInvite(
  body: Record<string, unknown> = {},
  campaignId = A,
): Promise<CreatedInvite> {
  const r = await call(app, owner, 'POST', `/api/campaigns/${campaignId}/invites`, {
    body,
    headers: { 'idempotency-key': randomUUID() },
  });
  expect(r.statusCode).toBe(201);
  return CreatedInvite.parse((r.json() as { data: unknown }).data);
}

async function membership(p: Person, campaignId = A) {
  return (
    await pool.query<{
      role: string;
      is_active: boolean;
      permissions: { grants: Record<string, boolean> };
    }>(
      `SELECT role, is_active, permissions FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
      [campaignId, p.profile],
    )
  ).rows[0];
}
const uses = async (inviteId: string) =>
  Number(
    (
      await pool.query<{ u: number }>(
        `SELECT uses_count AS u FROM campaign_invites WHERE id = $1`,
        [inviteId],
      )
    ).rows[0]?.u,
  );

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  for (const p of everyone) await seedPerson(p);
  app = await makeApp(generous);
});

beforeEach(async () => {
  const r = await call(app, owner, 'POST', '/api/campaigns', {
    body: { name: `Redeem ${randomUUID().slice(0, 6)}` },
    headers: { 'idempotency-key': randomUUID() },
  });
  A = CampaignDetail.parse((r.json() as { data: unknown }).data).id;
  await pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, is_active, permissions)
     VALUES ($1, $2, 'player', true, '{}'), ($1, $3, 'co_dm', false, $4)`,
    [
      A,
      player.profile,
      former.profile,
      JSON.stringify({ schemaVersion: 1, grants: { ...noGrants(), 'scene.manage': true } }),
    ],
  );
});

afterAll(async () => {
  for (const a of extraApps) await a.close();
  await app?.close();
  const profiles = everyone.map((p) => p.profile);
  const ids = everyone.map((p) => p.id);
  const owned = `SELECT id FROM campaigns WHERE owner_profile_id = ANY($1)`;
  await pool.query(
    `DELETE FROM audit_log WHERE campaign_id IN (${owned}) OR actor_profile_id = ANY($1)`,
    [profiles],
  );
  await pool.query(`DELETE FROM campaign_invites WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM campaign_state WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM campaign_members WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM http_idempotency_keys WHERE profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM campaigns WHERE owner_profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [ids]);
  await pool.end();
});

describe('POST /api/invites/redeem (T1.15)', () => {
  it('a verified user joins with the invited role and no grants; one use consumed; audited', async () => {
    const inv = await newInvite({ invitedRole: 'spectator' });
    const res = await redeem(joiner, inv.inviteCode);
    expect(res.statusCode).toBe(200);
    expect(ok(res)).toEqual({
      campaignId: A,
      campaignName: expect.any(String),
      myRole: 'spectator',
      joined: true,
    });
    const m = await membership(joiner);
    expect(m).toMatchObject({ role: 'spectator', is_active: true });
    expect(Object.values(m?.permissions.grants ?? {}).some(Boolean)).toBe(false);
    expect(await uses(inv.id)).toBe(1);
    expect((await call(app, joiner, 'GET', `/api/campaigns/${A}`)).statusCode).toBe(200);
    const audit = await pool.query(
      `SELECT metadata FROM audit_log WHERE campaign_id = $1 AND action = 'invite.redeem'`,
      [A],
    );
    expect(audit.rows).toEqual([{ metadata: { role: 'spectator', rejoined: false } }]);
    // Redemption never stores the code anywhere.
    const leak = await pool.query(
      `SELECT count(*) AS n FROM http_idempotency_keys t WHERE t::text LIKE '%' || $1 || '%'`,
      [inv.inviteCode],
    );
    expect(Number(leak.rows[0]?.n)).toBe(0);
  });

  it('clicking the used-up link again says "already joined" — no extra use; same-key retry replays', async () => {
    const inv = await newInvite();
    const idem = randomUUID();
    expect(ok(await redeem(joiner, inv.inviteCode, idem)).joined).toBe(true);
    expect(ok(await redeem(joiner, inv.inviteCode, idem)).joined).toBe(true); // replay
    const again = ok(await redeem(joiner, inv.inviteCode)); // new key, link now used up
    expect(again).toMatchObject({ joined: false, myRole: 'player' });
    expect(await uses(inv.id)).toBe(1);
  });

  it('an active member cannot escalate with a higher-role invite; nothing consumed', async () => {
    const inv = await newInvite({ invitedRole: 'co_dm' });
    expect(ok(await redeem(player, inv.inviteCode))).toMatchObject({
      joined: false,
      myRole: 'player',
    });
    expect(await membership(player)).toMatchObject({ role: 'player' });
    expect(await uses(inv.id)).toBe(0);
    expect(ok(await redeem(owner, inv.inviteCode))).toMatchObject({ joined: false, myRole: 'dm' });
    expect(await uses(inv.id)).toBe(0);
  });

  it('a former member rejoins with the new invite’s role and loses old grants', async () => {
    const inv = await newInvite({ invitedRole: 'player' });
    expect(ok(await redeem(former, inv.inviteCode))).toMatchObject({
      joined: true,
      myRole: 'player',
    });
    const m = await membership(former);
    expect(m).toMatchObject({ role: 'player', is_active: true });
    expect(m?.permissions.grants['scene.manage']).toBe(false);
  });

  it('unverified email → 403 before the code is even considered (same answer for garbage)', async () => {
    const inv = await newInvite();
    for (const code of [inv.inviteCode, 'A'.repeat(43)]) {
      const r = await redeem(unverified, code);
      expect(r.statusCode).toBe(403);
      expect(err(r).code).toBe('EMAIL_NOT_VERIFIED');
    }
    expect(await membership(unverified)).toBeUndefined();
    expect(await uses(inv.id)).toBe(0);
  });

  it('every unusable code gets the same generic 404', async () => {
    const revoked = await newInvite();
    await call(app, owner, 'DELETE', `/api/campaigns/${A}/invites/${revoked.id}`);
    const expired = await newInvite();
    await pool.query(
      `UPDATE campaign_invites SET expires_at = now() - interval '1 second' WHERE id = $1`,
      [expired.id],
    );
    const usedUp = await newInvite();
    expect(ok(await redeem(crowd[0] as Person, usedUp.inviteCode)).joined).toBe(true);

    const archivedCampaign = await (async () => {
      const r = await call(app, owner, 'POST', '/api/campaigns', {
        body: { name: 'Arch' },
        headers: { 'idempotency-key': randomUUID() },
      });
      const id = CampaignDetail.parse((r.json() as { data: unknown }).data).id;
      const inv = await newInvite({}, id);
      await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [id]);
      return inv;
    })();
    const deletedCampaign = await (async () => {
      const r = await call(app, owner, 'POST', '/api/campaigns', {
        body: { name: 'Gone' },
        headers: { 'idempotency-key': randomUUID() },
      });
      const id = CampaignDetail.parse((r.json() as { data: unknown }).data).id;
      const inv = await newInvite({}, id);
      await pool.query(`UPDATE campaigns SET deleted_at = now() WHERE id = $1`, [id]);
      return inv;
    })();

    const bodies: string[] = [];
    for (const code of [
      'B'.repeat(43), // well-formed, unknown
      'short',
      `${'x'.repeat(42)}!`,
      12345,
      revoked.inviteCode,
      expired.inviteCode,
      usedUp.inviteCode,
      archivedCampaign.inviteCode,
      deletedCampaign.inviteCode,
    ]) {
      const r = await redeem(joiner, code);
      expect(r.statusCode, String(code)).toBe(404);
      const e = err(r);
      expect(e.code).toBe('INVITE_INVALID');
      expect(e.message).toBe(INVITE_INVALID_MESSAGE);
      bodies.push(JSON.stringify(e));
    }
    expect(new Set(bodies).size).toBe(1); // indistinguishable
    expect(await membership(joiner)).toBeUndefined();
  });

  it('10 different users race for a 3-use invite → exactly 3 join', async () => {
    const inv = await newInvite({ maxUses: 3 });
    const results = await Promise.all(crowd.map((p) => redeem(p, inv.inviteCode)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(3);
    expect(results.filter((r) => r.statusCode === 404)).toHaveLength(7);
    expect(await uses(inv.id)).toBe(3);
    const n = await pool.query(
      `SELECT count(*) AS n FROM campaign_members WHERE campaign_id = $1 AND profile_id = ANY($2)`,
      [A, crowd.map((p) => p.profile)],
    );
    expect(Number(n.rows[0]?.n)).toBe(3);
  });

  it('one user clicking 5 times at once (different keys) joins once and uses one slot', async () => {
    const inv = await newInvite({ maxUses: 5 });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => redeem(joiner, inv.inviteCode)),
    );
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    expect(results.map((r) => ok(r).joined).filter(Boolean)).toHaveLength(1);
    expect(await uses(inv.id)).toBe(1);
  });

  it('request shape: key required, extra fields 422, sign-in required', async () => {
    const inv = await newInvite();
    expect(
      (
        await call(app, joiner, 'POST', '/api/invites/redeem', {
          body: { inviteCode: inv.inviteCode },
        })
      ).statusCode,
    ).toBe(400);
    const extra = await call(app, joiner, 'POST', '/api/invites/redeem', {
      body: { inviteCode: inv.inviteCode, role: 'co_dm' },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(extra.statusCode).toBe(422);
    expect(
      (await app.inject({ method: 'POST', url: '/api/invites/redeem', payload: {} })).statusCode,
    ).toBe(401);
    expect(await uses(inv.id)).toBe(0);
  });
});

describe('redeem attempt limits (T1.15)', () => {
  it('per account: the 4th attempt within the window is refused with Retry-After', async () => {
    const limited = await makeApp({
      perProfile: { max: 3, windowMs: 60_000 },
      perIp: { max: 1000, windowMs: 60_000 },
    });
    extraApps.push(limited);
    for (let i = 0; i < 3; i++)
      expect((await redeem(joiner, 'C'.repeat(43), randomUUID(), limited)).statusCode).toBe(404);
    const blocked = await redeem(joiner, 'C'.repeat(43), randomUUID(), limited);
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Even a valid code is refused while limited: no oracle through the limiter.
    const inv = await newInvite();
    expect((await redeem(joiner, inv.inviteCode, randomUUID(), limited)).statusCode).toBe(429);
    // Another account is unaffected.
    expect((await redeem(player, 'C'.repeat(43), randomUUID(), limited)).statusCode).toBe(404);
  });

  it('per IP: attempts from one address are capped across accounts', async () => {
    const limited = await makeApp({
      perProfile: { max: 1000, windowMs: 60_000 },
      perIp: { max: 2, windowMs: 60_000 },
    });
    extraApps.push(limited);
    const ip = '10.9.8.7';
    expect(
      (await redeem(crowd[1] as Person, 'D'.repeat(43), randomUUID(), limited, ip)).statusCode,
    ).toBe(404);
    expect(
      (await redeem(crowd[2] as Person, 'D'.repeat(43), randomUUID(), limited, ip)).statusCode,
    ).toBe(404);
    expect(
      (await redeem(crowd[3] as Person, 'D'.repeat(43), randomUUID(), limited, ip)).statusCode,
    ).toBe(429);
    expect(
      (await redeem(crowd[3] as Person, 'D'.repeat(43), randomUUID(), limited, '10.9.8.8'))
        .statusCode,
    ).toBe(404);
  });
});
