/**
 * T1.13 — campaign membership REST against real PostgreSQL (test database, synthetic
 * rows) through the real token verifier and session lookup.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  GRANT_NAMES,
  CampaignDetail,
  CampaignListResponse,
  ErrorResponse,
  MemberListResponse,
  MemberSummary,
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
import { createMemberStore } from './member-store.js';

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;

type Person = { id: string; sid: string; profile: string; name: string };
const person = (n: string): Person => ({
  id: `mb-${n}-${run}`,
  sid: `mb-s-${n}-${run}`,
  profile: '',
  name: n,
});
const owner = person('Owner');
const manager = person('Manager'); // co-DM with members.manage_limited
const coDm = person('CoDm'); // co-DM without grants
const p1 = person('PlayerOne');
const p2 = person('PlayerTwo');
const spec = person('Spectator');
const lapsed = person('Lapsed'); // inactive player
const outsider = person('Outsider'); // owns campaign B
const everyone = [owner, manager, coDm, p1, p2, spec, lapsed, outsider];

let A = ''; // campaign under test (recreated per test)
let B = ''; // outsider's campaign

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
    `INSERT INTO session (id, user_id, token, expires_at, updated_at)
     VALUES ($1, $2, $3, now() + interval '1 hour', now())`,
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

async function createCampaign(p: Person, name: string): Promise<string> {
  const res = await call(p, 'POST', '/api/campaigns', {
    body: { name },
    headers: { 'idempotency-key': randomUUID() },
  });
  expect(res.statusCode).toBe(201);
  return CampaignDetail.parse((res.json() as { data: unknown }).data).id;
}

async function addMember(
  campaignId: string,
  p: Person,
  role: string,
  opts: { active?: boolean; grants?: string[] } = {},
) {
  const permissions = {
    schemaVersion: 1,
    grants: { ...noGrants(), ...Object.fromEntries((opts.grants ?? []).map((g) => [g, true])) },
  };
  await pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, is_active, permissions)
     VALUES ($1, $2, $3, $4, $5)`,
    [campaignId, p.profile, role, opts.active ?? true, JSON.stringify(permissions)],
  );
}

const memberUrl = (c: string, p: Person) => `/api/campaigns/${c}/members/${p.profile}`;
const errorOf = (r: LightMyRequestResponse) => ErrorResponse.parse(r.json()).error;
const memberOf = (r: LightMyRequestResponse) =>
  MemberSummary.parse((r.json() as { data: unknown }).data);

async function versionOf(c: string, p: Person): Promise<number> {
  const r = await pool.query<{ v: string }>(
    `SELECT version::text AS v FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
    [c, p.profile],
  );
  return Number(r.rows[0]?.v);
}

async function patchAs(actor: Person, target: Person, body: unknown, version?: number) {
  const v = version ?? (await versionOf(A, target));
  return call(actor, 'PATCH', memberUrl(A, target), { body, headers: { 'if-match': `"${v}"` } });
}

async function dbMember(c: string, p: Person) {
  const r = await pool.query<{
    role: string;
    is_active: boolean;
    permissions: { grants: Record<string, boolean> };
  }>(
    `SELECT role, is_active, permissions FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2`,
    [c, p.profile],
  );
  return r.rows[0];
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  for (const p of everyone) await seedPerson(p);
  app = await buildApp({
    env,
    logger: false,
    verifier: createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    accessDb: pool,
    campaignStore: createCampaignStore(pool),
    memberStore: createMemberStore(pool),
  });
  B = await createCampaign(outsider, `B-${run}`);
  await addMember(B, p2, 'player');
});

beforeEach(async () => {
  A = await createCampaign(owner, `A-${run}-${randomUUID().slice(0, 4)}`);
  await addMember(A, manager, 'co_dm', { grants: ['members.manage_limited'] });
  await addMember(A, coDm, 'co_dm');
  await addMember(A, p1, 'player');
  await addMember(A, p2, 'player');
  await addMember(A, spec, 'spectator');
  await addMember(A, lapsed, 'player', { active: false });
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
  await pool.query(`DELETE FROM campaign_state WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM campaign_members WHERE campaign_id IN (${owned})`, [profiles]);
  await pool.query(`DELETE FROM http_idempotency_keys WHERE profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM campaigns WHERE owner_profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [ids]);
  await pool.end();
});

describe('GET /members (T1.13)', () => {
  it('a player sees active members with name and role only — no emails, grants or inactive members', async () => {
    const res = await call(p1, 'GET', `/api/campaigns/${A}/members`);
    expect(res.statusCode).toBe(200);
    const list = MemberListResponse.parse(res.json());
    expect(list.data.map((m) => m.displayName)).toEqual([
      'Owner',
      'CoDm',
      'Manager',
      'PlayerOne',
      'PlayerTwo',
      'Spectator',
    ]);
    expect(list.data.every((m) => m.admin === null && m.canManage === false)).toBe(true);
    expect(list.data.find((m) => m.isSelf)?.displayName).toBe('PlayerOne');
    expect(list.data[0]).toMatchObject({ role: 'dm', isOwner: true });
    expect(res.body).not.toContain('@example.test');
    expect(res.body).not.toContain('Lapsed');
  });

  it('owner and member manager also see inactive members and admin fields', async () => {
    for (const viewer of [owner, manager]) {
      const list = MemberListResponse.parse(
        (await call(viewer, 'GET', `/api/campaigns/${A}/members`)).json(),
      );
      const lapsedEntry = list.data.find((m) => m.displayName === 'Lapsed');
      expect(lapsedEntry?.admin?.isActive).toBe(false);
      expect(
        list.data.find((m) => m.displayName === 'Manager')?.admin?.permissions.grants[
          'members.manage_limited'
        ],
      ).toBe(true);
    }
    const asManager = MemberListResponse.parse(
      (await call(manager, 'GET', `/api/campaigns/${A}/members`)).json(),
    );
    expect(asManager.data.find((m) => m.displayName === 'PlayerOne')?.canManage).toBe(true);
    expect(asManager.data.find((m) => m.displayName === 'CoDm')?.canManage).toBe(false);
    expect(asManager.data.find((m) => m.displayName === 'Owner')?.canManage).toBe(false);
  });

  it('outsiders and inactive members get 404', async () => {
    for (const p of [outsider, lapsed]) {
      expect((await call(p, 'GET', `/api/campaigns/${A}/members`)).statusCode).toBe(404);
    }
  });
});

describe('PATCH /members/:profileId (T1.13)', () => {
  it('owner promotes a player to co-DM with grants; stored normalized; audited; ETag advances', async () => {
    const before = await versionOf(A, p2);
    const res = await patchAs(owner, p2, {
      role: 'co_dm',
      permissions: { schemaVersion: 1, grants: { 'scene.manage': true } },
    });
    expect(res.statusCode).toBe(200);
    const m = memberOf(res);
    expect(m).toMatchObject({ role: 'co_dm', canManage: true });
    expect(m.admin?.permissions.grants['scene.manage']).toBe(true);
    expect(res.headers.etag).toBe(`"${before + 1}"`);
    const row = await dbMember(A, p2);
    expect(row?.role).toBe('co_dm');
    expect(Object.keys(row?.permissions.grants ?? {})).toHaveLength(GRANT_NAMES.length); // full, allowlisted document
    const audit = await pool.query<{ action: string; metadata: unknown }>(
      `SELECT action, metadata FROM audit_log WHERE campaign_id = $1 AND action LIKE 'member.%'`,
      [A],
    );
    expect(audit.rows).toEqual([
      {
        action: 'member.role_change',
        metadata: { fromRole: 'player', toRole: 'co_dm', grants: ['scene.manage'] },
      },
    ]);
  });

  it('the owner membership cannot be changed or removed by anyone, including the owner', async () => {
    expect((await patchAs(owner, owner, { role: 'player' })).statusCode).toBe(403);
    expect((await patchAs(manager, owner, { isActive: false })).statusCode).toBe(403);
    const leave = await call(owner, 'DELETE', memberUrl(A, owner));
    expect(leave.statusCode).toBe(403);
    expect(errorOf(leave).message).toBe('The campaign owner cannot leave their own campaign.');
    expect((await call(manager, 'DELETE', memberUrl(A, owner))).statusCode).toBe(403);
    expect(await dbMember(A, owner)).toMatchObject({ role: 'dm', is_active: true });
  });

  it('limited co-DM manages players/spectators only; cannot escalate anyone, including themselves', async () => {
    expect((await patchAs(manager, p1, { role: 'spectator' })).statusCode).toBe(200);
    const cases: [Person, unknown][] = [
      [spec, { role: 'co_dm' }],
      [coDm, { role: 'player' }],
      [coDm, { isActive: false }],
      [manager, { permissions: { schemaVersion: 1, grants: { 'scene.manage': true } } }],
      [spec, { permissions: { schemaVersion: 1, grants: { 'members.manage_limited': true } } }],
    ];
    for (const [target, body] of cases) {
      const res = await patchAs(manager, target, body);
      expect([403, 422], `${target.name} ${JSON.stringify(body)}`).toContain(res.statusCode);
    }
    expect(await dbMember(A, spec)).toMatchObject({ role: 'spectator' });
    expect(await dbMember(A, coDm)).toMatchObject({ role: 'co_dm', is_active: true });
    expect((await dbMember(A, manager))?.permissions.grants['scene.manage']).toBe(false);
  });

  it('players and grant-less co-DMs cannot manage anyone', async () => {
    expect((await patchAs(p1, p2, { role: 'spectator' })).statusCode).toBe(403);
    expect((await patchAs(coDm, p1, { role: 'spectator' })).statusCode).toBe(403);
    expect((await patchAs(spec, p1, { isActive: false })).statusCode).toBe(403);
    expect(
      Number(
        (
          await pool.query<{ n: string }>(
            `SELECT count(*) AS n FROM audit_log WHERE campaign_id = $1 AND outcome = 'denied'`,
            [A],
          )
        ).rows[0]?.n,
      ),
    ).toBe(3);
  });

  it('validation: owner role, unknown or misapplied grants and identity fields → 422', async () => {
    for (const body of [
      { role: 'dm' },
      { permissions: { schemaVersion: 1, grants: { '*': true } } },
      { permissions: { schemaVersion: 2, grants: {} } },
      { permissions: { schemaVersion: 1, grants: { 'scene.manage': true } } }, // p1 is a player
      { profileId: owner.profile },
      {},
    ]) {
      const res = await patchAs(owner, p1, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
    }
    expect(await dbMember(A, p1)).toMatchObject({ role: 'player' });
  });

  it('If-Match: missing → 428, stale → 412, five concurrent edits → exactly one wins', async () => {
    const noIfMatch = await call(owner, 'PATCH', memberUrl(A, p1), { body: { role: 'spectator' } });
    expect(noIfMatch.statusCode).toBe(428);
    expect((await patchAs(owner, p1, { role: 'spectator' }, 999)).statusCode).toBe(412);
    const v = await versionOf(A, p1);
    const results = await Promise.all(
      ['spectator', 'co_dm', 'spectator', 'co_dm', 'spectator'].map((role) =>
        patchAs(owner, p1, { role }, v),
      ),
    );
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 412)).toHaveLength(4);
  });

  it('cross-campaign ids are 404: no reaching members of other campaigns', async () => {
    // p2 is a member of B, not managed by A's owner.
    const v = await versionOf(B, p2);
    const res = await call(owner, 'PATCH', memberUrl(B, p2), {
      body: { role: 'spectator' },
      headers: { 'if-match': `"${v}"` },
    });
    expect(res.statusCode).toBe(404);
    expect(
      (
        await call(owner, 'PATCH', memberUrl(A, outsider), {
          body: { role: 'player' },
          headers: { 'if-match': '"0"' },
        })
      ).statusCode,
    ).toBe(404);
    expect((await call(owner, 'DELETE', memberUrl(B, p2))).statusCode).toBe(404);
    expect(await dbMember(B, p2)).toMatchObject({ role: 'player', is_active: true });
  });

  it('removing a co-DM grant takes effect on the very next request', async () => {
    expect((await patchAs(manager, p1, { role: 'spectator' })).statusCode).toBe(200);
    expect(
      (
        await patchAs(owner, manager, {
          permissions: { schemaVersion: 1, grants: { 'members.manage_limited': false } },
        })
      ).statusCode,
    ).toBe(200);
    expect((await patchAs(manager, p1, { role: 'player' })).statusCode).toBe(403);
  });
});

describe('DELETE /members/:profileId — deactivate and leave (T1.13)', () => {
  it('owner deactivates a member: access ends; row kept; reactivation restores access', async () => {
    expect((await call(owner, 'DELETE', memberUrl(A, spec))).statusCode).toBe(204);
    expect(await dbMember(A, spec)).toMatchObject({ is_active: false }); // not deleted
    expect((await call(spec, 'GET', `/api/campaigns/${A}`)).statusCode).toBe(404);
    expect((await call(spec, 'GET', `/api/campaigns/${A}/members`)).statusCode).toBe(404);
    const dash = CampaignListResponse.parse((await call(spec, 'GET', '/api/campaigns')).json());
    expect(dash.data.map((c) => c.id)).not.toContain(A);
    expect((await call(owner, 'DELETE', memberUrl(A, spec))).statusCode).toBe(204); // idempotent

    expect((await patchAs(owner, spec, { isActive: true })).statusCode).toBe(200);
    expect((await call(spec, 'GET', `/api/campaigns/${A}`)).statusCode).toBe(200);
  });

  it('a player can leave, and cannot re-activate themselves afterwards', async () => {
    expect((await call(p1, 'DELETE', memberUrl(A, p1))).statusCode).toBe(204);
    expect((await call(p1, 'GET', `/api/campaigns/${A}`)).statusCode).toBe(404);
    const back = await call(p1, 'PATCH', memberUrl(A, p1), {
      body: { isActive: true },
      headers: { 'if-match': '"1"' },
    });
    expect(back.statusCode).toBe(404);
    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE campaign_id = $1 AND action = 'member.leave'`,
      [A],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('members cannot remove each other; limited co-DM can remove a spectator but not a co-DM', async () => {
    expect((await call(p1, 'DELETE', memberUrl(A, p2))).statusCode).toBe(403);
    expect((await call(manager, 'DELETE', memberUrl(A, coDm))).statusCode).toBe(403);
    expect((await call(manager, 'DELETE', memberUrl(A, spec))).statusCode).toBe(204);
  });

  it('archived campaign: member management is frozen, but leaving still works', async () => {
    const got = await call(owner, 'GET', `/api/campaigns/${A}`);
    let v = CampaignDetail.parse((got.json() as { data: unknown }).data).version;
    for (const status of ['active', 'archived']) {
      const r = await call(owner, 'PATCH', `/api/campaigns/${A}`, {
        body: { status },
        headers: { 'if-match': `"${v}"` },
      });
      expect(r.statusCode).toBe(200);
      v = CampaignDetail.parse((r.json() as { data: unknown }).data).version;
    }
    expect((await patchAs(owner, p1, { role: 'spectator' })).statusCode).toBe(409);
    expect((await call(owner, 'DELETE', memberUrl(A, p2))).statusCode).toBe(409);
    expect((await call(p2, 'DELETE', memberUrl(A, p2))).statusCode).toBe(204);
  });
});
