/**
 * T1.18 — the standard fixture world builds exactly the §13.1 memberships, is isolated
 * per run, is reachable through the real API, and cleans up after itself.
 */
import { runMigrations } from '@vtt/db/migrate';
import { CampaignListResponse, MemberListResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from './full-app.js';
import { createWorld, FIXTURE_CAMPAIGN_NAME, IDENTITY_NAMES, type World } from './world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let world: World;
let other: World;

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  // Two worlds built at the same time must not interfere.
  [world, other] = await Promise.all([createWorld(pool, key), createWorld(pool, key)]);
  app = await buildFullApp(env, pool, key);
});

afterAll(async () => {
  await app?.close();
  await world?.cleanup();
  await other?.cleanup();
  await pool.end();
});

describe('fixture world (T1.18)', () => {
  it('each identity sees exactly the §13.1 campaigns and roles through the real API', async () => {
    const expected = {
      alice: { [world.campaigns.A.id]: 'dm', [world.campaigns.B.id]: 'player' },
      bob: { [world.campaigns.A.id]: 'player', [world.campaigns.B.id]: 'dm' },
      carmen: { [world.campaigns.A.id]: 'co_dm' },
      drew: { [world.campaigns.A.id]: 'spectator' },
      erin: { [world.campaigns.B.id]: 'player' },
    };
    for (const who of IDENTITY_NAMES) {
      const res = await world.as(app, who, 'GET', '/api/campaigns');
      expect(res.statusCode, who).toBe(200);
      const list = CampaignListResponse.parse(res.json());
      expect(Object.fromEntries(list.data.map((c) => [c.id, c.myRole])), who).toEqual(
        expected[who],
      );
      // Look-alike names: only the id tells A and B apart.
      expect(list.data.every((c) => c.name === FIXTURE_CAMPAIGN_NAME)).toBe(true);
    }
  });

  it('Carmen starts with no grants; grant() changes only what it says', async () => {
    const roster = async () =>
      MemberListResponse.parse(
        (
          await world.as(app, 'alice', 'GET', `/api/campaigns/${world.campaigns.A.id}/members`)
        ).json(),
      );
    const carmen = () => roster().then((r) => r.data.find((m) => m.displayName === 'Carmen'));
    expect(Object.values((await carmen())?.admin?.permissions.grants ?? {}).some(Boolean)).toBe(
      false,
    );
    await world.grant('A', 'carmen', ['scene.manage']);
    const g = (await carmen())?.admin?.permissions.grants;
    expect(g?.['scene.manage']).toBe(true);
    expect(
      Object.entries(g ?? {})
        .filter(([, v]) => v)
        .map(([k]) => k),
    ).toEqual(['scene.manage']);
    await world.grant('A', 'carmen', []); // back to none
  });

  it('two worlds are disjoint: nobody in one can see the other', async () => {
    expect(other.campaigns.A.id).not.toBe(world.campaigns.A.id);
    const mine = new Set(Object.values(world.people).map((p) => p.profileId));
    expect(Object.values(other.people).some((p) => mine.has(p.profileId))).toBe(false);
    const res = await world.as(app, 'alice', 'GET', `/api/campaigns/${other.campaigns.A.id}`);
    expect(res.statusCode).toBe(404);
  });

  it('fixture invite codes work (and are distinct per campaign)', async () => {
    expect(world.campaigns.A.inviteCode).not.toBe(world.campaigns.B.inviteCode);
    const r = await world.as(app, 'erin', 'POST', '/api/invites/redeem', {
      body: { inviteCode: world.campaigns.A.inviteCode },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expect(r.statusCode).toBe(200);
    expect((r.json() as { data: { campaignId: string; joined: boolean } }).data).toMatchObject({
      campaignId: world.campaigns.A.id,
      joined: true,
    });
  });

  it('cleanup removes every row of that run and nothing else', async () => {
    const extra = await createWorld(pool, key);
    // Let one person create something through the API, so cleanup must find it too.
    await extra.as(app, 'drew', 'POST', '/api/campaigns', {
      body: { name: 'Made during a test' },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    const ids = Object.values(extra.people).map((p) => p.profileId);
    await extra.cleanup();
    for (const [table, col] of [
      ['profiles', 'id'],
      ['campaigns', 'owner_profile_id'],
      ['campaign_members', 'profile_id'],
      ['audit_log', 'actor_profile_id'],
      ['http_idempotency_keys', 'profile_id'],
    ] as const) {
      const n = await pool.query<{ n: string }>(
        `SELECT count(*) AS n FROM ${table} WHERE ${col} = ANY($1)`,
        [ids],
      );
      expect(Number(n.rows[0]?.n), table).toBe(0);
    }
    // The other worlds are untouched.
    expect(
      (await world.as(app, 'alice', 'GET', `/api/campaigns/${world.campaigns.A.id}`)).statusCode,
    ).toBe(200);
  });

  it('refuses to run against a non-test database', async () => {
    const fake = { query: async () => ({ rows: [{ db: 'vtt_dev' }] }) } as unknown as pg.Pool;
    await expect(createWorld(fake, key)).rejects.toThrow(/not a \*_test database/);
  });
});
