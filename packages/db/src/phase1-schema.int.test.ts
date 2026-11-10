/**
 * T1.01 — Phase 1 schema constraints on the real local test database. Each test proves
 * a rule by violating it and checking the exact SQLSTATE PostgreSQL returns.
 */
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from './migrate.js';

const databaseUrl = process.env.DATABASE_URL ?? '';
let c: pg.Client;

const hash = () => createHash('sha256').update(randomUUID()).digest('hex');

async function state(sql: string, params: unknown[] = []): Promise<string> {
  try {
    await c.query('SAVEPOINT s');
    await c.query(sql, params);
    await c.query('RELEASE SAVEPOINT s');
    return 'OK';
  } catch (e) {
    await c.query('ROLLBACK TO SAVEPOINT s');
    return (e as { code?: string }).code ?? 'ERR';
  }
}

async function newProfile(): Promise<string> {
  const id = `t1_${randomUUID()}`;
  await c.query(`INSERT INTO "user" (id, name, email) VALUES ($1, 'T', $2)`, [
    id,
    `${id}@example.test`,
  ]);
  const r = await c.query<{ id: string }>(
    `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, 'T') RETURNING id`,
    [id],
  );
  return r.rows[0]?.id ?? '';
}

async function newCampaign(owner: string): Promise<string> {
  const r = await c.query<{ id: string }>(
    `INSERT INTO campaigns (owner_profile_id, name) VALUES ($1, 'Test Campaign') RETURNING id`,
    [owner],
  );
  return r.rows[0]?.id ?? '';
}

beforeAll(async () => {
  await runMigrations({ databaseUrl });
  c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  // Everything below runs in one transaction that is rolled back: nothing persists.
  await c.query('BEGIN');
});
afterAll(async () => {
  await c.query('ROLLBACK');
  await c.end();
});

describe('campaigns (T1.01)', () => {
  it('defaults to draft, version 0, empty settings; enforces name and status', async () => {
    const owner = await newProfile();
    const id = await newCampaign(owner);
    const r = await c.query(
      `SELECT status, version, settings, ruleset_id FROM campaigns WHERE id = $1`,
      [id],
    );
    expect(r.rows[0]).toEqual({ status: 'draft', version: '0', settings: {}, ruleset_id: null });
    expect(
      await state(`INSERT INTO campaigns (owner_profile_id, name) VALUES ($1, '')`, [owner]),
    ).toBe('23514');
    expect(await state(`UPDATE campaigns SET status = 'deleted' WHERE id = $1`, [id])).toBe(
      '23514',
    );
    expect(
      await state(`INSERT INTO campaigns (owner_profile_id, name) VALUES ($1, 'X')`, [
        randomUUID(),
      ]),
    ).toBe('23503');
  });

  it('owners and campaigns with members cannot be hard-deleted (RESTRICT)', async () => {
    const owner = await newProfile();
    const id = await newCampaign(owner);
    await c.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
      [id, owner],
    );
    expect(await state(`DELETE FROM campaigns WHERE id = $1`, [id])).toBe('23503');
    expect(await state(`DELETE FROM profiles WHERE id = $1`, [owner])).toBe('23503');
  });
});

describe('campaign_members (T1.01)', () => {
  it('allows exactly one owner DM per campaign, any number of co-DMs and players', async () => {
    const owner = await newProfile();
    const other = await newProfile();
    const third = await newProfile();
    const id = await newCampaign(owner);
    await c.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
      [id, owner],
    );
    expect(
      await state(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
        [id, other],
      ),
    ).toBe('23505');
    expect(
      await state(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'co_dm')`,
        [id, other],
      ),
    ).toBe('OK');
    expect(
      await state(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'player')`,
        [id, third],
      ),
    ).toBe('OK');
  });

  it('rejects unknown roles and duplicate memberships', async () => {
    const owner = await newProfile();
    const id = await newCampaign(owner);
    expect(
      await state(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'admin')`,
        [id, owner],
      ),
    ).toBe('23514');
    await c.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
      [id, owner],
    );
    expect(
      await state(
        `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'player')`,
        [id, owner],
      ),
    ).toBe('23505');
  });
});

describe('campaign_invites (T1.01)', () => {
  it('stores only a hex SHA-256, bounds uses and roles, and keeps hashes unique', async () => {
    const owner = await newProfile();
    const id = await newCampaign(owner);
    const insert = (h: string, role = 'player', max = 1, used = 0) =>
      state(
        `INSERT INTO campaign_invites (campaign_id, created_by_profile_id, token_hash, invited_role, expires_at, max_uses, uses_count)
         VALUES ($1, $2, $3, $4, now() + interval '7 days', $5, $6)`,
        [id, owner, h, role, max, used],
      );
    const h = hash();
    expect(await insert(h)).toBe('OK');
    expect(await insert(h)).toBe('23505'); // duplicate hash
    expect(await insert('plain-invite-code')).toBe('23514'); // not a hash
    expect(await insert(hash(), 'dm')).toBe('23514'); // owner role cannot be invited
    expect(await insert(hash(), 'player', 3, 4)).toBe('23514'); // uses > max
    expect(await insert(hash(), 'player', 0)).toBe('23514'); // max_uses >= 1
  });
});

describe('campaign_state (T1.01)', () => {
  it('one state row per campaign, starting at version 0', async () => {
    const owner = await newProfile();
    const id = await newCampaign(owner);
    await c.query(`INSERT INTO campaign_state (campaign_id) VALUES ($1)`, [id]);
    expect(
      (await c.query(`SELECT state_version FROM campaign_state WHERE campaign_id = $1`, [id]))
        .rows[0],
    ).toEqual({ state_version: '0' });
    expect(await state(`INSERT INTO campaign_state (campaign_id) VALUES ($1)`, [id])).toBe('23505');
    expect(
      await state(`UPDATE campaign_state SET state_version = -1 WHERE campaign_id = $1`, [id]),
    ).toBe('23514');
  });
});

describe('http_idempotency_keys (T1.01, ADR-034)', () => {
  it('is unique per profile + route + key, with a 24 h default expiry', async () => {
    const p = await newProfile();
    const key = randomUUID();
    const insert = (route: string, status = 'in_progress', h = hash()) =>
      state(
        `INSERT INTO http_idempotency_keys (profile_id, route_key, idempotency_key, request_hash, status) VALUES ($1, $2, $3, $4, $5)`,
        [p, route, key, h, status],
      );
    expect(await insert('POST /api/campaigns')).toBe('OK');
    expect(await insert('POST /api/campaigns')).toBe('23505');
    expect(await insert('POST /api/invites/redeem')).toBe('OK'); // same key, different route
    expect(await insert('POST /x', 'done')).toBe('23514');
    expect(await insert('POST /y', 'in_progress', 'not-a-hash')).toBe('23514');
    const r = await c.query<{ hours: number }>(
      `SELECT round(extract(epoch FROM expires_at - created_at) / 3600)::int AS hours
       FROM http_idempotency_keys WHERE profile_id = $1 LIMIT 1`,
      [p],
    );
    expect(r.rows[0]?.hours).toBe(24);
  });
});

describe('audit_log (T1.01, ADR-036)', () => {
  it('accepts well-formed events (actor optional) and rejects malformed ones', async () => {
    const p = await newProfile();
    const insert = (action: string, outcome: string, actor: string | null = p) =>
      state(`INSERT INTO audit_log (actor_profile_id, action, outcome) VALUES ($1, $2, $3)`, [
        actor,
        action,
        outcome,
      ]);
    expect(await insert('invite.create', 'success')).toBe('OK');
    expect(await insert('auth.sign_in', 'denied', null)).toBe('OK');
    expect(await insert('invite.create', 'maybe')).toBe('23514');
    expect(await insert('Invite Create', 'success')).toBe('23514');
    expect(await insert('nodot', 'success')).toBe('23514');
  });
});
