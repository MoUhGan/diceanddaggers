/**
 * T1.14 — invitation create/list/revoke against real PostgreSQL (test database,
 * synthetic rows) through the real token verifier and session lookup.
 */
import { createHash, randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  CampaignDetail,
  CreatedInvite,
  ErrorResponse,
  InviteListResponse,
  noGrants,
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

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;
const logs: string[] = [];

type Person = { id: string; sid: string; profile: string; name: string };
const person = (n: string): Person => ({
  id: `iv-${n}-${run}`,
  sid: `iv-s-${n}-${run}`,
  profile: '',
  name: n,
});
const owner = person('Owner');
const inviter = person('Inviter'); // co-DM with invites.manage_limited
const coDm = person('CoDm'); // co-DM, no grants
const player = person('Player');
const outsider = person('Outsider');
const busy = person('Busy'); // owns a campaign, used for rate limits
const everyone = [owner, inviter, coDm, player, outsider, busy];
let A = '';

async function seedPerson(p: Person) {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)`,
    [p.id, p.name, `${p.id}@example.test`],
  );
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

async function call(
  p: Person,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  opts: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url,
    headers: {
      authorization: `Bearer ${await signTestToken({ key, sub: p.id, sid: p.sid })}`,
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...opts.headers,
    },
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  });
}

const invite = (p: Person, campaignId: string, body: unknown = {}, idem: string = randomUUID()) =>
  call(p, 'POST', `/api/campaigns/${campaignId}/invites`, {
    body,
    headers: { 'idempotency-key': idem },
  });
const created = (r: LightMyRequestResponse) =>
  CreatedInvite.parse((r.json() as { data: unknown }).data);
const errorOf = (r: LightMyRequestResponse) => ErrorResponse.parse(r.json()).error;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function createCampaign(p: Person): Promise<string> {
  const res = await call(p, 'POST', '/api/campaigns', {
    body: { name: `Inv ${randomUUID().slice(0, 6)}` },
    headers: { 'idempotency-key': randomUUID() },
  });
  return CampaignDetail.parse((res.json() as { data: unknown }).data).id;
}

async function addMember(campaignId: string, p: Person, role: string, grants: string[] = []) {
  await pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, $3, $4)`,
    [
      campaignId,
      p.profile,
      role,
      JSON.stringify({
        schemaVersion: 1,
        grants: { ...noGrants(), ...Object.fromEntries(grants.map((g) => [g, true])) },
      }),
    ],
  );
}

/** Seed invites directly (for limits), with a dummy hash per row. */
async function seedInvites(
  campaignId: string,
  by: Person,
  n: number,
  createdAgo: string,
  extra = '',
) {
  for (let i = 0; i < n; i++) {
    await pool.query(
      `INSERT INTO campaign_invites (campaign_id, created_by_profile_id, token_hash, expires_at, created_at)
       VALUES ($1, $2, $3, now() + interval '1 day', now() - $4::interval)${extra}`,
      [campaignId, by.profile, sha(randomUUID()), createdAgo],
    );
  }
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  for (const p of everyone) await seedPerson(p);
  app = await buildApp({
    env,
    logStream: { write: (m) => void logs.push(m) },
    verifier: createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    accessDb: pool,
    campaignStore: createCampaignStore(pool),
    inviteStore: createInviteStore(pool),
  });
});

beforeEach(async () => {
  A = await createCampaign(owner);
  await addMember(A, inviter, 'co_dm', ['invites.manage_limited']);
  await addMember(A, coDm, 'co_dm');
  await addMember(A, player, 'player');
});

afterAll(async () => {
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

describe('POST /invites (T1.14)', () => {
  it('defaults: player, 7 days, 1 use; code shown once; only its SHA-256 is stored', async () => {
    const res = await invite(owner, A);
    expect(res.statusCode).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const inv = created(res);
    expect(inv).toMatchObject({
      invitedRole: 'player',
      maxUses: 1,
      usesCount: 0,
      status: 'open',
      codeUnavailable: false,
    });
    expect(inv.inviteCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(inv.inviteUrl).toBe(`${env.webOrigin}/join#${inv.inviteCode}`);
    const days = (new Date(inv.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);

    const code = inv.inviteCode ?? '';
    const row = await pool.query(`SELECT * FROM campaign_invites WHERE id = $1`, [inv.id]);
    expect(row.rows[0]?.token_hash).toBe(sha(code));
    // The plaintext code is nowhere in the database or the logs.
    for (const table of ['campaign_invites', 'http_idempotency_keys', 'audit_log']) {
      const hit = await pool.query(
        `SELECT count(*) AS n FROM ${table} t WHERE t::text LIKE '%' || $1 || '%'`,
        [code],
      );
      expect(Number(hit.rows[0]?.n), table).toBe(0);
    }
    expect(logs.join('\n')).not.toContain(code);
  });

  it('two invites never share a code', async () => {
    const a = created(await invite(owner, A));
    const b = created(await invite(owner, A));
    expect(a.inviteCode).not.toBe(b.inviteCode);
  });

  it('a retried create replays metadata with codeUnavailable — never the code', async () => {
    const idem = randomUUID();
    const first = created(await invite(owner, A, { maxUses: 2 }, idem));
    const again = await invite(owner, A, { maxUses: 2 }, idem);
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const replay = created(again);
    expect(replay).toMatchObject({
      id: first.id,
      inviteCode: null,
      inviteUrl: null,
      codeUnavailable: true,
    });
    const count = await pool.query(
      `SELECT count(*) AS n FROM campaign_invites WHERE campaign_id = $1`,
      [A],
    );
    expect(Number(count.rows[0]?.n)).toBe(1);
    const reused = await invite(owner, A, { maxUses: 3 }, idem);
    expect(reused.statusCode).toBe(422);
    expect(errorOf(reused).code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('validates bounds and refuses owner/unknown roles and extra fields', async () => {
    expect(
      created(await invite(owner, A, { invitedRole: 'spectator', expiresInHours: 1, maxUses: 20 })),
    ).toMatchObject({
      invitedRole: 'spectator',
      maxUses: 20,
    });
    for (const body of [
      { maxUses: 0 },
      { maxUses: 21 },
      { expiresInHours: 0 },
      { expiresInHours: 721 },
      { invitedRole: 'dm' },
      { invitedRole: 'owner' },
      { campaignId: randomUUID() },
      { tokenHash: 'x' },
    ]) {
      expect((await invite(owner, A, body)).statusCode, JSON.stringify(body)).toBe(422);
    }
    expect(
      (await call(owner, 'POST', `/api/campaigns/${A}/invites`, { body: {} })).statusCode,
    ).toBe(400); // no key
  });

  it('role limits: owner any role; limited co-DM players/spectators; others refused', async () => {
    expect((await invite(owner, A, { invitedRole: 'co_dm' })).statusCode).toBe(201);
    expect((await invite(inviter, A, { invitedRole: 'player' })).statusCode).toBe(201);
    expect((await invite(inviter, A, { invitedRole: 'spectator' })).statusCode).toBe(201);
    const esc = await invite(inviter, A, { invitedRole: 'co_dm' });
    expect(esc.statusCode).toBe(403);
    expect(errorOf(esc).message).toBe('You can only invite players and spectators.');
    expect((await invite(coDm, A)).statusCode).toBe(403);
    expect((await invite(player, A)).statusCode).toBe(403);
    expect((await invite(outsider, A)).statusCode).toBe(404);
    const denied = await pool.query(
      `SELECT count(*) AS n FROM audit_log WHERE campaign_id = $1 AND action = 'invite.create' AND outcome = 'denied'`,
      [A],
    );
    expect(Number(denied.rows[0]?.n)).toBe(3);
  });

  it('archived campaigns accept no new invitations', async () => {
    let v = CampaignDetail.parse(
      ((await call(owner, 'GET', `/api/campaigns/${A}`)).json() as { data: unknown }).data,
    ).version;
    for (const status of ['active', 'archived']) {
      const r = await call(owner, 'PATCH', `/api/campaigns/${A}`, {
        body: { status },
        headers: { 'if-match': `"${v}"` },
      });
      v = CampaignDetail.parse((r.json() as { data: unknown }).data).version;
    }
    expect((await invite(owner, A)).statusCode).toBe(409);
  });
});

describe('confirmed email required (owner request 2026-12-17)', () => {
  it('an unconfirmed account cannot create a campaign or send invitations; nothing is written', async () => {
    await pool.query(`UPDATE "user" SET email_verified = false WHERE id = $1`, [owner.id]);
    try {
      const before = await pool.query(
        `SELECT count(*)::int AS n FROM campaigns WHERE owner_profile_id = $1`,
        [owner.profile],
      );
      const camp = await call(owner, 'POST', '/api/campaigns', {
        body: { name: 'Unconfirmed' },
        headers: { 'idempotency-key': randomUUID() },
      });
      expect(camp.statusCode).toBe(403);
      expect(errorOf(camp).code).toBe('EMAIL_NOT_VERIFIED');
      const after = await pool.query(
        `SELECT count(*)::int AS n FROM campaigns WHERE owner_profile_id = $1`,
        [owner.profile],
      );
      expect(after.rows[0]).toEqual(before.rows[0]);

      const inv = await invite(owner, A);
      expect(inv.statusCode).toBe(403);
      expect(errorOf(inv).code).toBe('EMAIL_NOT_VERIFIED');
      const open = await pool.query(
        `SELECT count(*)::int AS n FROM campaign_invites WHERE campaign_id = $1`,
        [A],
      );
      expect(open.rows[0]).toEqual({ n: 0 });

      // A non-member still sees 404, never the email message.
      const outside = await invite(outsider, A);
      expect(outside.statusCode).toBe(404);
    } finally {
      await pool.query(`UPDATE "user" SET email_verified = true WHERE id = $1`, [owner.id]);
    }
  });
});

describe('limits (T1.14)', () => {
  it('per-person rate limit: 20 per hour, then 429 with Retry-After; nothing written', async () => {
    const C = await createCampaign(busy);
    await seedInvites(C, busy, 20, '10 minutes');
    const res = await invite(busy, C);
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(3600);
    const n = await pool.query(
      `SELECT count(*) AS n FROM campaign_invites WHERE created_by_profile_id = $1`,
      [busy.profile],
    );
    expect(Number(n.rows[0]?.n)).toBe(20);
    await pool.query(`DELETE FROM campaign_invites WHERE created_by_profile_id = $1`, [
      busy.profile,
    ]);
  });

  it('10 concurrent creates with 15 already used this hour → exactly 5 succeed', async () => {
    const C = await createCampaign(busy);
    await seedInvites(C, busy, 15, '5 minutes');
    const results = await Promise.all(Array.from({ length: 10 }, () => invite(busy, C)));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(5);
    expect(results.filter((r) => r.statusCode === 429)).toHaveLength(5);
    await pool.query(`DELETE FROM campaign_invites WHERE created_by_profile_id = $1`, [
      busy.profile,
    ]);
  });

  it('at most 25 OPEN invitations per campaign; revoked/expired ones do not count', async () => {
    await seedInvites(A, owner, 25, '2 hours');
    const full = await invite(owner, A);
    expect(full.statusCode).toBe(409);
    expect(errorOf(full).code).toBe('TOO_MANY_OPEN_INVITES');
    await pool.query(
      `UPDATE campaign_invites SET revoked_at = now() WHERE id = (SELECT id FROM campaign_invites WHERE campaign_id = $1 LIMIT 1)`,
      [A],
    );
    expect((await invite(owner, A)).statusCode).toBe(201);
  });
});

describe('GET /invites and DELETE revoke (T1.14)', () => {
  it('owner lists everything; limited co-DM only player/spectator; no codes or hashes; others refused', async () => {
    const coInv = created(await invite(owner, A, { invitedRole: 'co_dm' }));
    const plInv = created(await invite(inviter, A));
    const ownerList = await call(owner, 'GET', `/api/campaigns/${A}/invites`);
    const o = InviteListResponse.parse(ownerList.json());
    expect(o.data.map((i) => i.id).sort()).toEqual([coInv.id, plInv.id].sort());
    expect(o.data.find((i) => i.id === plInv.id)?.createdBy.displayName).toBe('Inviter');
    for (const secret of [
      coInv.inviteCode ?? '',
      plInv.inviteCode ?? '',
      sha(plInv.inviteCode ?? ''),
    ]) {
      expect(ownerList.body).not.toContain(secret);
    }
    const m = InviteListResponse.parse(
      (await call(inviter, 'GET', `/api/campaigns/${A}/invites`)).json(),
    );
    expect(m.data.map((i) => i.id)).toEqual([plInv.id]);
    expect((await call(coDm, 'GET', `/api/campaigns/${A}/invites`)).statusCode).toBe(403);
    expect((await call(player, 'GET', `/api/campaigns/${A}/invites`)).statusCode).toBe(403);
    expect((await call(outsider, 'GET', `/api/campaigns/${A}/invites`)).statusCode).toBe(404);
  });

  it('revoke: owner any, limited co-DM only lower roles (co-DM invites look absent), idempotent, scoped', async () => {
    const coInv = created(await invite(owner, A, { invitedRole: 'co_dm' }));
    const plInv = created(await invite(owner, A));
    expect(
      (await call(inviter, 'DELETE', `/api/campaigns/${A}/invites/${coInv.id}`)).statusCode,
    ).toBe(404);
    expect(
      (await call(player, 'DELETE', `/api/campaigns/${A}/invites/${plInv.id}`)).statusCode,
    ).toBe(403);
    expect(
      (await call(inviter, 'DELETE', `/api/campaigns/${A}/invites/${plInv.id}`)).statusCode,
    ).toBe(204);
    expect(
      (await call(owner, 'DELETE', `/api/campaigns/${A}/invites/${plInv.id}`)).statusCode,
    ).toBe(204);
    expect(
      (await call(owner, 'DELETE', `/api/campaigns/${A}/invites/${coInv.id}`)).statusCode,
    ).toBe(204);

    const list = InviteListResponse.parse(
      (await call(owner, 'GET', `/api/campaigns/${A}/invites`)).json(),
    );
    expect(list.data.every((i) => i.status === 'revoked' && i.revokedAt)).toBe(true);
    const audits = await pool.query<{ outcome: string; n: string }>(
      `SELECT outcome, count(*) AS n FROM audit_log
        WHERE campaign_id = $1 AND action = 'invite.revoke' GROUP BY outcome`,
      [A],
    );
    const byOutcome = Object.fromEntries(audits.rows.map((r) => [r.outcome, Number(r.n)]));
    // Two real revocations (the repeat wrote nothing) + the player's refused attempt.
    expect(byOutcome).toEqual({ success: 2, denied: 1 });

    // Another campaign's invite id is not reachable through campaign A.
    const C = await createCampaign(outsider);
    const foreign = created(await invite(outsider, C));
    expect(
      (await call(owner, 'DELETE', `/api/campaigns/${A}/invites/${foreign.id}`)).statusCode,
    ).toBe(404);
    const still = await pool.query(`SELECT revoked_at FROM campaign_invites WHERE id = $1`, [
      foreign.id,
    ]);
    expect(still.rows[0]?.revoked_at).toBeNull();
  });

  it('campaign detail tells the UI who may invite', async () => {
    const detail = async (p: Person) =>
      CampaignDetail.parse(
        ((await call(p, 'GET', `/api/campaigns/${A}`)).json() as { data: unknown }).data,
      ).canInvite;
    expect(await detail(owner)).toBe(true);
    expect(await detail(inviter)).toBe(true);
    expect(await detail(coDm)).toBe(false);
    expect(await detail(player)).toBe(false);
  });
});
