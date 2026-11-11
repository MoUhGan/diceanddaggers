/**
 * T1.19 — Phase 1 authorization matrix: AUTH_AND_PERMISSIONS.md §13.2 (identity,
 * roles/membership, invitations) and API_CONTRACTS.md §15.1 API-002…API-009, API-026,
 * API-027 — as DIRECT requests against the real API (no UI), using the §13.1 world.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  CampaignDetail,
  CampaignListResponse,
  CreatedInvite,
  ErrorResponse,
  MemberListResponse,
} from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { AUDIENCE, ISSUER, newTestKey, signTestToken } from './test-tokens.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
type BadRequest = {
  method: 'PATCH';
  url: string;
  payload: string | Record<string, unknown>;
  headers?: Record<string, string>;
};

const err = (r: LightMyRequestResponse) => ErrorResponse.parse(r.json()).error;
const idem = () => ({ 'idempotency-key': randomUUID() });
const A = () => w.campaigns.A.id;
const B = () => w.campaigns.B.id;

async function version(campaignId: string): Promise<number> {
  const r = await pool.query<{ v: string }>(
    `SELECT version::text AS v FROM campaigns WHERE id = $1`,
    [campaignId],
  );
  return Number(r.rows[0]?.v);
}
async function memberRow(campaignId: string, who: IdentityName) {
  return (
    await pool.query<{ role: string; is_active: boolean; version: string }>(
      `SELECT role, is_active, version::text AS version FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
      [campaignId, w.people[who].profileId],
    )
  ).rows[0];
}
async function deniedAudits(campaignId: string, actor: IdentityName): Promise<string[]> {
  const r = await pool.query<{ action: string }>(
    `SELECT action FROM audit_log WHERE campaign_id = $1 AND actor_profile_id = $2 AND outcome = 'denied' ORDER BY occurred_at`,
    [campaignId, w.people[actor].profileId],
  );
  return r.rows.map((x) => x.action);
}
const memberVersion = async (c: string, who: IdentityName) =>
  `"${(await memberRow(c, who))?.version}"`;

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});

// A fresh world per test: every check starts from exactly §13.1.
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});

afterAll(async () => {
  await w?.cleanup();
  await app?.close();
  await pool.end();
});

/** Every protected route with real ids from the world (A's owner/target ids). */
function allRoutes(): [Method, string][] {
  const c = A();
  const p = w.people.drew.profileId;
  return [
    ['GET', '/api/me'],
    ['PATCH', '/api/me'],
    ['GET', '/api/campaigns'],
    ['POST', '/api/campaigns'],
    ['GET', `/api/campaigns/${c}`],
    ['PATCH', `/api/campaigns/${c}`],
    ['DELETE', `/api/campaigns/${c}`],
    ['POST', `/api/campaigns/${c}/restore`],
    ['GET', `/api/campaigns/${c}/members`],
    ['PATCH', `/api/campaigns/${c}/members/${p}`],
    ['DELETE', `/api/campaigns/${c}/members/${p}`],
    ['GET', `/api/campaigns/${c}/invites`],
    ['POST', `/api/campaigns/${c}/invites`],
    ['DELETE', `/api/campaigns/${c}/invites/${w.campaigns.A.inviteId}`],
    ['POST', '/api/invites/redeem'],
    ['GET', `/api/campaigns/${c}/assets`],
    ['POST', `/api/campaigns/${c}/assets/upload-intent`],
    ['POST', `/api/campaigns/${c}/assets/confirm`],
    ['GET', `/api/campaigns/${c}/assets/${randomUUID()}/access`],
    ['DELETE', `/api/campaigns/${c}/assets/${randomUUID()}`],
    ['GET', `/api/campaigns/${c}/scenes`],
    ['POST', `/api/campaigns/${c}/scenes`],
    ['GET', `/api/campaigns/${c}/scenes/${randomUUID()}`],
    ['PATCH', `/api/campaigns/${c}/scenes/${randomUUID()}`],
    ['DELETE', `/api/campaigns/${c}/scenes/${randomUUID()}`],
    ['GET', `/api/campaigns/${c}/snapshot`],
    ['GET', `/api/campaigns/${c}/actors`],
  ];
}

// ---------------------------------------------------------------------------
// Identity and sessions
// ---------------------------------------------------------------------------

describe('API-002: no credentials → 401 on every protected route, no data', () => {
  it('all 27 routes', async () => {
    const routes = allRoutes();
    expect(routes).toHaveLength(27); // same set as the reviewed policy table (policy.test.ts)
    for (const [method, url] of routes) {
      const r = await app.inject({
        method,
        url,
        ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
      });
      expect(r.statusCode, `${method} ${url}`).toBe(401);
      const body = r.json() as Record<string, unknown>;
      expect(Object.keys(body).sort(), `${method} ${url}`).toEqual(['error', 'meta']);
      expect(r.body).not.toContain(w.campaigns.A.name);
    }
    expect(await version(A())).toBe(0);
  });
});

describe('API-003: bad tokens and logged-out sessions are refused', () => {
  it('expired, not-yet-valid, wrong issuer/audience/kid/signature, missing sid', async () => {
    const alice = w.people.alice;
    const base = { key, sub: alice.authUserId, sid: alice.sessionId };
    const tokens = {
      expired: await signTestToken({ ...base, exp: -120 }),
      future: await signTestToken({ ...base, nbf: 600 }),
      issuer: await signTestToken({ ...base, iss: 'https://evil.example' }),
      audience: await signTestToken({ ...base, aud: 'some-other-api' }),
      kid: await signTestToken({ ...base, kid: 'unknown-kid' }),
      signature: await signTestToken({ ...base, key: newTestKey(key.kid) }), // same kid, other key
      noSid: await signTestToken({ ...base, omit: ['sid'] }),
      otherUsersSession: await signTestToken({
        key,
        sub: alice.authUserId,
        sid: w.people.bob.sessionId,
      }),
    };
    for (const [name, t] of Object.entries(tokens)) {
      const r = await app.inject({
        method: 'GET',
        url: `/api/campaigns/${A()}`,
        headers: { authorization: `Bearer ${t}` },
      });
      expect(r.statusCode, name).toBe(401);
    }
    // Sanity: the honest token works.
    expect(ISSUER).toBeTruthy();
    expect(AUDIENCE).toBeTruthy();
    expect((await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}`)).statusCode).toBe(200);
  });

  it('a logged-out session (row deleted) is refused on the very next request', async () => {
    const token = await w.people.bob.token(); // minted while signed in
    await pool.query(`DELETE FROM session WHERE id = $1`, [w.people.bob.sessionId]);
    const r = await app.inject({
      method: 'GET',
      url: '/api/campaigns',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(r.statusCode).toBe(401);
  });

  it('an expired Better Auth session is refused even with an unexpired game token', async () => {
    await pool.query(`UPDATE session SET expires_at = now() - interval '1 second' WHERE id = $1`, [
      w.people.erin.sessionId,
    ]);
    expect((await w.as(app, 'erin', 'GET', '/api/campaigns')).statusCode).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Roles and membership
// ---------------------------------------------------------------------------

describe('different roles in two campaigns, no spillover', () => {
  it("Alice's owner powers in A do not apply to B (where she is a player)", async () => {
    const vB = await version(B());
    const tries: [Method, string, unknown?][] = [
      ['PATCH', `/api/campaigns/${B()}`, { name: 'Taken over' }],
      ['DELETE', `/api/campaigns/${B()}`],
      ['GET', `/api/campaigns/${B()}/invites`],
      ['POST', `/api/campaigns/${B()}/invites`, {}],
      ['PATCH', `/api/campaigns/${B()}/members/${w.people.erin.profileId}`, { role: 'spectator' }],
      ['DELETE', `/api/campaigns/${B()}/members/${w.people.erin.profileId}`],
    ];
    for (const [method, url, body] of tries) {
      const r = await w.as(app, 'alice', method, url, {
        ...(body !== undefined ? { body } : {}),
        headers: { 'if-match': `"${vB}"`, ...idem() },
      });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
    expect(await version(B())).toBe(vB);
    expect(await memberRow(B(), 'erin')).toMatchObject({ role: 'player', is_active: true });
    // …while in A the same person can do all of it.
    expect((await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/invites`)).statusCode).toBe(200);
  });

  it('Bob (owner of B, player in A) cannot rename or delete A', async () => {
    const v = await version(A());
    const patch = await w.as(app, 'bob', 'PATCH', `/api/campaigns/${A()}`, {
      body: { name: 'Mine now' },
      headers: { 'if-match': `"${v}"` },
    });
    const del = await w.as(app, 'bob', 'DELETE', `/api/campaigns/${A()}`);
    expect([patch.statusCode, del.statusCode]).toEqual([403, 403]);
    expect(await version(A())).toBe(v);
  });

  it('each identity sees the campaign as its own role; detail never says more', async () => {
    const roles: Partial<Record<IdentityName, string>> = {
      alice: 'dm',
      bob: 'player',
      carmen: 'co_dm',
      drew: 'spectator',
    };
    for (const [who, role] of Object.entries(roles) as [IdentityName, string][]) {
      const d = CampaignDetail.parse(
        ((await w.as(app, who, 'GET', `/api/campaigns/${A()}`)).json() as { data: unknown }).data,
      );
      expect(d.myRole, who).toBe(role);
      expect(d.canEdit, who).toBe(who === 'alice');
      expect(d.canInvite, who).toBe(who === 'alice');
    }
  });
});

describe('Carmen (co-DM) has no DM powers until granted; one grant enables nothing else', () => {
  const carmenTries = (): [Method, string, unknown?][] => [
    ['PATCH', `/api/campaigns/${A()}`, { name: 'Co-DM rename' }],
    ['DELETE', `/api/campaigns/${A()}`],
    ['GET', `/api/campaigns/${A()}/invites`],
    ['POST', `/api/campaigns/${A()}/invites`, {}],
    ['PATCH', `/api/campaigns/${A()}/members/${w.people.drew.profileId}`, { role: 'player' }],
  ];

  it('with no grants: every manager action is 403', async () => {
    for (const [method, url, body] of carmenTries()) {
      const r = await w.as(app, 'carmen', method, url, {
        ...(body !== undefined ? { body } : {}),
        headers: { 'if-match': `"${await version(A())}"`, ...idem() },
      });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
    const roster = MemberListResponse.parse(
      (await w.as(app, 'carmen', 'GET', `/api/campaigns/${A()}/members`)).json(),
    );
    expect(roster.data.every((m) => m.admin === null)).toBe(true); // no admin view without the grant
  });

  it('members.manage_limited lets her manage Drew — and still not invite, rename or delete', async () => {
    await w.grant('A', 'carmen', ['members.manage_limited']);
    const ok = await w.as(
      app,
      'carmen',
      'PATCH',
      `/api/campaigns/${A()}/members/${w.people.drew.profileId}`,
      {
        body: { role: 'player' },
        headers: { 'if-match': await memberVersion(A(), 'drew') },
      },
    );
    expect(ok.statusCode).toBe(200);
    for (const [method, url, body] of carmenTries().slice(0, 4)) {
      const r = await w.as(app, 'carmen', method, url, {
        ...(body !== undefined ? { body } : {}),
        headers: { 'if-match': `"${await version(A())}"`, ...idem() },
      });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
  });
});

describe('Drew (spectator) is read-only', () => {
  it('can read the campaign and roster; cannot change anything', async () => {
    expect((await w.as(app, 'drew', 'GET', `/api/campaigns/${A()}`)).statusCode).toBe(200);
    expect((await w.as(app, 'drew', 'GET', `/api/campaigns/${A()}/members`)).statusCode).toBe(200);
    const v = await version(A());
    for (const [method, url, body] of [
      ['PATCH', `/api/campaigns/${A()}`, { description: 'graffiti' }],
      ['POST', `/api/campaigns/${A()}/invites`, {}],
      ['PATCH', `/api/campaigns/${A()}/members/${w.people.bob.profileId}`, { role: 'spectator' }],
      ['DELETE', `/api/campaigns/${A()}/members/${w.people.bob.profileId}`, undefined],
    ] as [Method, string, unknown][]) {
      const r = await w.as(app, 'drew', method, url, {
        ...(body !== undefined ? { body } : {}),
        headers: { 'if-match': `"${v}"`, ...idem() },
      });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
    }
    expect(await version(A())).toBe(v);
    expect(await memberRow(A(), 'bob')).toMatchObject({ role: 'player', is_active: true });
  });
});

describe('API-008: owner protection and co-DM limits — denied AND audited', () => {
  it('nobody can remove, demote or deactivate the owner; co-DM cannot self-promote or grant co-DM powers', async () => {
    await w.grant('A', 'carmen', ['members.manage_limited']);
    const alice = w.people.alice.profileId;
    const attempts: [IdentityName, Method, string, unknown?][] = [
      ['carmen', 'PATCH', `/api/campaigns/${A()}/members/${alice}`, { role: 'player' }],
      ['carmen', 'DELETE', `/api/campaigns/${A()}/members/${alice}`],
      [
        'carmen',
        'PATCH',
        `/api/campaigns/${A()}/members/${w.people.carmen.profileId}`,
        { permissions: { schemaVersion: 1, grants: { 'scene.manage': true } } },
      ],
      [
        'carmen',
        'PATCH',
        `/api/campaigns/${A()}/members/${w.people.drew.profileId}`,
        { role: 'co_dm' },
      ],
      ['alice', 'PATCH', `/api/campaigns/${A()}/members/${alice}`, { role: 'player' }],
      ['alice', 'DELETE', `/api/campaigns/${A()}/members/${alice}`],
      ['bob', 'DELETE', `/api/campaigns/${A()}/members/${alice}`],
    ];
    for (const [who, method, url, body] of attempts) {
      const target = url.split('/').pop() as string;
      const owner = target === alice;
      const r = await w.as(app, who, method, url, {
        ...(body !== undefined ? { body } : {}),
        headers: {
          'if-match': `"${(await pool.query<{ v: string }>(`SELECT version::text AS v FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`, [A(), target])).rows[0]?.v}"`,
        },
      });
      expect(r.statusCode, `${who} ${method} ${owner ? 'owner' : target}`).toBe(403);
    }
    expect(await memberRow(A(), 'alice')).toMatchObject({ role: 'dm', is_active: true });
    expect(await memberRow(A(), 'carmen')).toMatchObject({ role: 'co_dm' });
    expect(await memberRow(A(), 'drew')).toMatchObject({ role: 'spectator' });
    // Every refusal is in the audit log as `denied`.
    expect((await deniedAudits(A(), 'carmen')).length).toBe(4);
    expect((await deniedAudits(A(), 'alice')).length).toBe(2);
    expect((await deniedAudits(A(), 'bob')).length).toBe(1);
  });
});

describe('API-005 / API-006: player and outsider attacks on campaigns they do not own', () => {
  it('Bob (player in A) PATCH/DELETE A → 403 and nothing changes (API-005)', async () => {
    const v = await version(A());
    expect(
      (
        await w.as(app, 'bob', 'PATCH', `/api/campaigns/${A()}`, {
          body: { status: 'archived' },
          headers: { 'if-match': `"${v}"` },
        })
      ).statusCode,
    ).toBe(403);
    expect((await w.as(app, 'bob', 'DELETE', `/api/campaigns/${A()}`)).statusCode).toBe(403);
    expect(await version(A())).toBe(v);
  });

  it('Erin guessing Campaign A ids gets exactly what a random id gets (API-006)', async () => {
    const ghost = randomUUID();
    const pairs: [string, string][] = [
      [`/api/campaigns/${A()}`, `/api/campaigns/${ghost}`],
      [`/api/campaigns/${A()}/members`, `/api/campaigns/${ghost}/members`],
      [`/api/campaigns/${A()}/invites`, `/api/campaigns/${ghost}/invites`],
    ];
    for (const [real, fake] of pairs) {
      const a = await w.as(app, 'erin', 'GET', real);
      const b = await w.as(app, 'erin', 'GET', fake);
      expect(a.statusCode, real).toBe(404);
      expect(err(a), real).toEqual(err(b));
      expect(a.body).not.toContain(w.people.alice.displayName);
    }
    const list = CampaignListResponse.parse(
      (await w.as(app, 'erin', 'GET', '/api/campaigns')).json(),
    );
    expect(list.data.map((c) => c.id)).toEqual([B()]);
  });

  it('ids from one campaign never work through another campaign’s URL', async () => {
    // Bob owns B and is in A: A's invite id under B's path is "not found", and A's
    // members cannot be managed through B.
    expect(
      (await w.as(app, 'bob', 'DELETE', `/api/campaigns/${B()}/invites/${w.campaigns.A.inviteId}`))
        .statusCode,
    ).toBe(404);
    const viaB = await w.as(
      app,
      'bob',
      'PATCH',
      `/api/campaigns/${B()}/members/${w.people.drew.profileId}`,
      {
        body: { role: 'player' },
        headers: { 'if-match': await memberVersion(A(), 'drew') },
      },
    );
    expect(viaB.statusCode).toBe(404);
    expect(await memberRow(A(), 'drew')).toMatchObject({ role: 'spectator' });
    const inv = await pool.query(`SELECT revoked_at FROM campaign_invites WHERE id = $1`, [
      w.campaigns.A.inviteId,
    ]);
    expect(inv.rows[0]?.revoked_at).toBeNull();
  });

  it('malformed ids are indistinguishable from forbidden ones', async () => {
    for (const url of [
      '/api/campaigns/not-a-uuid',
      `/api/campaigns/${A()}/members/12345`,
      `/api/campaigns/${A()}'--/invites`,
    ]) {
      const r = await w.as(app, 'erin', 'GET', url);
      expect(r.statusCode, url).toBe(404);
    }
  });
});

describe('API-009: logout and removal take effect immediately', () => {
  it('removed member: next request is 404 and the campaign leaves their list', async () => {
    expect(
      (
        await w.as(
          app,
          'alice',
          'DELETE',
          `/api/campaigns/${A()}/members/${w.people.drew.profileId}`,
        )
      ).statusCode,
    ).toBe(204);
    expect((await w.as(app, 'drew', 'GET', `/api/campaigns/${A()}`)).statusCode).toBe(404);
    expect((await w.as(app, 'drew', 'GET', `/api/campaigns/${A()}/members`)).statusCode).toBe(404);
    const list = CampaignListResponse.parse(
      (await w.as(app, 'drew', 'GET', '/api/campaigns')).json(),
    );
    expect(list.data).toEqual([]);
  });

  it('demoted co-DM loses the grant on the next request', async () => {
    await w.grant('A', 'carmen', ['members.manage_limited']);
    expect((await w.as(app, 'carmen', 'GET', `/api/campaigns/${A()}/members`)).statusCode).toBe(
      200,
    );
    const demote = await w.as(
      app,
      'alice',
      'PATCH',
      `/api/campaigns/${A()}/members/${w.people.carmen.profileId}`,
      {
        body: { role: 'player' },
        headers: { 'if-match': await memberVersion(A(), 'carmen') },
      },
    );
    expect(demote.statusCode).toBe(200);
    const after = await w.as(
      app,
      'carmen',
      'PATCH',
      `/api/campaigns/${A()}/members/${w.people.drew.profileId}`,
      {
        body: { role: 'player' },
        headers: { 'if-match': await memberVersion(A(), 'drew') },
      },
    );
    expect(after.statusCode).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

describe('API-007: invitation expiry, revocation, length and max-use concurrency', () => {
  it('revoked, expired and wrong-length codes are refused with one generic answer', async () => {
    const created = CreatedInvite.parse(
      (
        (
          await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/invites`, {
            body: {},
            headers: idem(),
          })
        ).json() as { data: unknown }
      ).data,
    );
    await pool.query(
      `UPDATE campaign_invites SET expires_at = now() - interval '1 second' WHERE id = $1`,
      [created.id],
    );
    expect(
      (
        await w.as(
          app,
          'alice',
          'DELETE',
          `/api/campaigns/${A()}/invites/${w.campaigns.A.inviteId}`,
        )
      ).statusCode,
    ).toBe(204);
    const bodies = new Set<string>();
    for (const code of [
      created.inviteCode,
      w.campaigns.A.inviteCode,
      'x'.repeat(42),
      'x'.repeat(44),
      '',
    ]) {
      const r = await w.as(app, 'erin', 'POST', '/api/invites/redeem', {
        body: { inviteCode: code },
        headers: idem(),
      });
      expect(r.statusCode).toBe(404);
      bodies.add(JSON.stringify(err(r)));
    }
    expect(bodies.size).toBe(1);
    expect(await memberRow(A(), 'erin')).toBeUndefined();
  });

  it('two people racing for a 1-use invite: exactly one joins', async () => {
    const one = CreatedInvite.parse(
      (
        (
          await w.as(app, 'bob', 'POST', `/api/campaigns/${B()}/invites`, {
            body: { maxUses: 1 },
            headers: idem(),
          })
        ).json() as { data: unknown }
      ).data,
    );
    const [c, d] = await Promise.all([
      w.as(app, 'carmen', 'POST', '/api/invites/redeem', {
        body: { inviteCode: one.inviteCode },
        headers: idem(),
      }),
      w.as(app, 'drew', 'POST', '/api/invites/redeem', {
        body: { inviteCode: one.inviteCode },
        headers: idem(),
      }),
    ]);
    expect([c.statusCode, d.statusCode].sort()).toEqual([200, 404]);
    const uses = await pool.query<{ u: number }>(
      `SELECT uses_count AS u FROM campaign_invites WHERE id = $1`,
      [one.id],
    );
    expect(uses.rows[0]?.u).toBe(1);
  });

  it('repeat redemption: no duplicate, no extra use, no role change (Bob already a player in A)', async () => {
    const coDmInvite = CreatedInvite.parse(
      (
        (
          await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/invites`, {
            body: { invitedRole: 'co_dm' },
            headers: idem(),
          })
        ).json() as { data: unknown }
      ).data,
    );
    for (let i = 0; i < 2; i++) {
      const r = await w.as(app, 'bob', 'POST', '/api/invites/redeem', {
        body: { inviteCode: coDmInvite.inviteCode },
        headers: idem(),
      });
      expect((r.json() as { data: { joined: boolean; myRole: string } }).data).toMatchObject({
        joined: false,
        myRole: 'player',
      });
    }
    expect(await memberRow(A(), 'bob')).toMatchObject({ role: 'player' });
    const uses = await pool.query<{ u: number }>(
      `SELECT uses_count AS u FROM campaign_invites WHERE id = $1`,
      [coDmInvite.id],
    );
    expect(uses.rows[0]?.u).toBe(0);
  });

  it('an invite never discloses campaign content before a successful join', async () => {
    const r = await w.as(app, 'erin', 'POST', '/api/invites/redeem', {
      body: { inviteCode: 'y'.repeat(43) },
      headers: idem(),
    });
    expect(r.body).not.toContain(w.campaigns.A.name);
    expect(r.body).not.toContain(A());
  });
});

// ---------------------------------------------------------------------------
// Input handling and retries
// ---------------------------------------------------------------------------

describe('API-026: invalid input is refused deterministically with no partial update', () => {
  it('unknown fields, bad types, oversized and malformed bodies', async () => {
    const v = await version(A());
    const url = `/api/campaigns/${A()}`;
    const cases: [string, BadRequest, number][] = [
      [
        'unknown field',
        { method: 'PATCH', url, payload: { name: 'ok', ownerProfileId: w.people.bob.profileId } },
        422,
      ],
      ['wrong type', { method: 'PATCH', url, payload: { name: 42 } }, 422],
      ['too long', { method: 'PATCH', url, payload: { name: 'x'.repeat(121) } }, 422],
      [
        'malformed JSON',
        {
          method: 'PATCH',
          url,
          payload: '{"name":',
          headers: { 'content-type': 'application/json' },
        },
        400,
      ],
      [
        'non-JSON type',
        {
          method: 'PATCH',
          url,
          payload: 'name=x',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
        },
        400,
      ],
      [
        'over 1 MiB',
        {
          method: 'PATCH',
          url,
          payload: JSON.stringify({ description: 'x'.repeat(1_100_000) }),
          headers: { 'content-type': 'application/json' },
        },
        413,
      ],
    ];
    for (const [name, req, status] of cases) {
      const token = await w.people.alice.token();
      const r = await app.inject({
        ...req,
        headers: { authorization: `Bearer ${token}`, 'if-match': `"${v}"`, ...(req.headers ?? {}) },
      });
      expect(r.statusCode, name).toBe(status);
      const e = err(r);
      expect(JSON.stringify(e), name).not.toMatch(/stack|at .*\.ts|SELECT|campaigns_/);
    }
    expect(await version(A())).toBe(v); // nothing was written
  });
});

describe('API-004 / API-027: retried creates make exactly one resource', () => {
  it('campaign create retried with the same key → one campaign, one owner membership, one state row', async () => {
    const key = randomUUID();
    const send = () =>
      w.as(app, 'erin', 'POST', '/api/campaigns', {
        body: { name: 'Retry' },
        headers: { 'idempotency-key': key },
      });
    const [r1, r2] = await Promise.all([send(), send()]);
    const ids = [r1, r2].map((r) => CampaignDetail.parse((r.json() as { data: unknown }).data).id);
    expect(new Set(ids).size).toBe(1);
    const n = await pool.query<{ campaigns: string; members: string; states: string }>(
      `SELECT (SELECT count(*) FROM campaigns WHERE owner_profile_id = $1)::text AS campaigns,
              (SELECT count(*) FROM campaign_members WHERE campaign_id = $2 AND role = 'dm')::text AS members,
              (SELECT count(*) FROM campaign_state WHERE campaign_id = $2)::text AS states`,
      [w.people.erin.profileId, ids[0]],
    );
    expect(n.rows[0]).toEqual({ campaigns: '1', members: '1', states: '1' });
  });

  it('invite create retried → one invite; the replay documents that the code is unavailable', async () => {
    const key = randomUUID();
    const first = CreatedInvite.parse(
      (
        (
          await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/invites`, {
            body: {},
            headers: { 'idempotency-key': key },
          })
        ).json() as { data: unknown }
      ).data,
    );
    const again = CreatedInvite.parse(
      (
        (
          await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/invites`, {
            body: {},
            headers: { 'idempotency-key': key },
          })
        ).json() as { data: unknown }
      ).data,
    );
    expect(again).toMatchObject({ id: first.id, codeUnavailable: true, inviteCode: null });
  });
});
