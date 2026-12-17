/**
 * T1.11 — `GET /api/campaigns` against real PostgreSQL (test database, synthetic rows)
 * through the real token verifier and session lookup.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CampaignListResponse, ErrorResponse, type CampaignSummary } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { encodeCursor } from './campaign-routes.js';
import { createCampaignStore } from './campaign-store.js';

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;

type Person = { id: string; sid: string; profile: string };
const person = (n: string): Person => ({
  id: `cl-${n}-${run}`,
  sid: `cl-s-${n}-${run}`,
  profile: '',
});
const alice = person('alice'); // owner DM of A, B (and deleted D)
const bob = person('bob'); // player in A
const carmen = person('carmen'); // INACTIVE player in B
const drew = person('drew'); // co-DM in B
const erin = person('erin'); // spectator in A
const frank = person('frank'); // no memberships
const everyone = [alice, bob, carmen, drew, erin, frank];
const campaigns: Record<string, string> = {};

async function seedPerson(p: Person) {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $1, $2, true)`,
    [p.id, `${p.id}@example.test`],
  );
  const r = await pool.query<{ id: string }>(
    `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $1) RETURNING id`,
    [p.id],
  );
  p.profile = r.rows[0]?.id ?? '';
  await pool.query(
    `INSERT INTO session (id, user_id, token, expires_at, updated_at)
     VALUES ($1, $2, $3, now() + interval '1 hour', now())`,
    [p.sid, p.id, `tok-${p.sid}`],
  );
}

async function campaign(name: string, owner: Person, status = 'active', ageMinutes = 0) {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO campaigns (owner_profile_id, name, description, status, updated_at)
     VALUES ($1, $2, $3, $4, now() - make_interval(mins => $5)) RETURNING id`,
    [owner.profile, name, `About ${name}`, status, ageMinutes],
  );
  const id = r.rows[0]?.id ?? '';
  await member(id, owner, 'dm');
  return id;
}

async function member(campaignId: string, p: Person, role: string, active = true) {
  await pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, is_active) VALUES ($1, $2, $3, $4)`,
    [campaignId, p.profile, role, active],
  );
}

const headers = async (p: Person) => ({
  authorization: `Bearer ${await signTestToken({ key, sub: p.id, sid: p.sid })}`,
});

async function list(p: Person, query = '') {
  const res = await app.inject({
    method: 'GET',
    url: `/api/campaigns${query}`,
    headers: await headers(p),
  });
  return res;
}
const names = (rows: CampaignSummary[]) => rows.map((c) => c.name);

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  for (const p of everyone) await seedPerson(p);
  campaigns.A = await campaign(`A-${run}`, alice, 'draft', 10);
  campaigns.B = await campaign(`B-${run}`, alice, 'active', 5);
  campaigns.D = await campaign(`D-${run}`, alice, 'active', 1);
  await pool.query(`UPDATE campaigns SET deleted_at = now() WHERE id = $1`, [campaigns.D]);
  await member(campaigns.A, bob, 'player');
  await member(campaigns.A, erin, 'spectator');
  await member(campaigns.B, carmen, 'player', false);
  await member(campaigns.B, drew, 'co_dm');
  app = await buildApp({
    env,
    logger: false,
    verifier: createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    accessDb: pool,
    campaignStore: createCampaignStore(pool),
  });
});

afterAll(async () => {
  await app?.close();
  const profiles = everyone.map((p) => p.profile);
  const ids = everyone.map((p) => p.id);
  await pool.query(
    `DELETE FROM campaign_members WHERE campaign_id IN (SELECT id FROM campaigns WHERE owner_profile_id = ANY($1))`,
    [profiles],
  );
  await pool.query(`DELETE FROM campaigns WHERE owner_profile_id = ANY($1)`, [profiles]);
  await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [ids]);
  await pool.end();
});

describe('GET /api/campaigns on PostgreSQL (T1.11)', () => {
  it('owner sees own campaigns newest first, never soft-deleted ones', async () => {
    const res = await list(alice);
    expect(res.statusCode).toBe(200);
    const body = CampaignListResponse.parse(res.json());
    expect(names(body.data)).toEqual([`B-${run}`, `A-${run}`]);
    expect(body.data[0]).toMatchObject({
      myRole: 'dm',
      isOwner: true,
      canEdit: true,
      status: 'active',
    });
    expect(body.page).toEqual({ limit: 25, nextCursor: null });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('each member sees only their active memberships, with their own role', async () => {
    const cases: [Person, string[], Partial<CampaignSummary>][] = [
      [bob, [`A-${run}`], { myRole: 'player', isOwner: false, canEdit: false }],
      [erin, [`A-${run}`], { myRole: 'spectator', canEdit: false }],
      [drew, [`B-${run}`], { myRole: 'co_dm', isOwner: false, canEdit: false }],
      [carmen, [], {}], // inactive membership grants nothing
      [frank, [], {}],
    ];
    for (const [p, expected, shape] of cases) {
      const body = CampaignListResponse.parse((await list(p)).json());
      expect(names(body.data), p.id).toEqual(expected);
      if (expected.length) expect(body.data[0]).toMatchObject(shape);
    }
  });

  it('status filter narrows within the caller’s own campaigns', async () => {
    const drafts = CampaignListResponse.parse((await list(alice, '?status=draft')).json());
    expect(names(drafts.data)).toEqual([`A-${run}`]);
    const bobActive = CampaignListResponse.parse((await list(bob, '?status=active')).json());
    expect(bobActive.data).toEqual([]);
  });

  it('pages through with an opaque cursor, no duplicates or gaps', async () => {
    const extra: string[] = [];
    for (let i = 0; i < 5; i++)
      extra.push(await campaign(`P${i}-${run}`, frank, 'active', 100 + i));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const q: string = `?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const body = CampaignListResponse.parse((await list(frank, q)).json());
      seen.push(...names(body.data));
      cursor = body.page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(seen).toEqual([0, 1, 2, 3, 4].map((i) => `P${i}-${run}`));
    expect(pages).toBe(3);
  });

  it('a forged cursor cannot reveal anything outside the caller’s memberships', async () => {
    // Position "before everything": would list every campaign if the filter were skipped.
    const forged = encodeCursor({
      updatedMicros: '99999999999999999',
      id: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
    });
    const body = CampaignListResponse.parse((await list(bob, `?cursor=${forged}`)).json());
    expect(names(body.data)).toEqual([`A-${run}`]);
  });

  it('rejects role/owner overrides and malformed parameters with a generic 400', async () => {
    for (const q of [
      '?role=dm',
      `?profileId=${alice.profile}`,
      '?status=deleted',
      '?limit=0',
      '?limit=101',
      '?cursor=not-a-cursor',
      `?cursor=${Buffer.from('["1","x"]').toString('base64url')}`,
    ]) {
      const res = await list(bob, q);
      expect(res.statusCode, q).toBe(400);
      expect(ErrorResponse.parse(res.json()).error.message).toBe('The request was not valid.');
    }
  });

  it('requires a valid token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/campaigns' });
    expect(res.statusCode).toBe(401);
  });
});
