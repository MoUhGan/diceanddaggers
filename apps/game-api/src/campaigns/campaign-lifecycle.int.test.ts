/**
 * T1.12 — campaign lifecycle REST against real PostgreSQL (test database, synthetic
 * rows) through the real token verifier and session lookup.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  CampaignDetail,
  CampaignListResponse,
  DEFAULT_CAMPAIGN_SETTINGS,
  ErrorResponse,
} from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey, signTestToken } from '../security/test-tokens.js';
import { createCampaignStore } from './campaign-store.js';

const env = loadEnv(process.env);
const key = newTestKey();
const run = randomUUID().slice(0, 8);
let pool: pg.Pool;
let app: FastifyInstance;

type Person = { id: string; sid: string; profile: string };
const person = (n: string): Person => ({
  id: `lc-${n}-${run}`,
  sid: `lc-s-${n}-${run}`,
  profile: '',
});
const owner = person('owner');
const player = person('player');
const outsider = person('outsider');
const lapsed = person('lapsed'); // inactive member
const everyone = [owner, player, outsider, lapsed];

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

const create = (p: Person, body: unknown, idem: string = randomUUID()) =>
  call(p, 'POST', '/api/campaigns', { body, headers: { 'idempotency-key': idem } });
const detail = (res: LightMyRequestResponse) =>
  CampaignDetail.parse((res.json() as { data: unknown }).data);
const errorCode = (res: LightMyRequestResponse) => ErrorResponse.parse(res.json()).error.code;
const count = async (sql: string, args: unknown[]) =>
  Number((await pool.query<{ n: string }>(sql, args)).rows[0]?.n ?? 0);

async function newCampaign(name = `C ${randomUUID().slice(0, 6)}`) {
  const res = await create(owner, { name });
  expect(res.statusCode).toBe(201);
  return detail(res);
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
  });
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

describe('POST /api/campaigns (T1.12)', () => {
  it('creates campaign + owner DM membership + campaign_state + audit atomically', async () => {
    const res = await create(owner, {
      name: '  The Worst   Heroes ',
      description: 'Line one  \r\nLine two',
      settings: { gridDistanceUnit: 'm', characters: { approvalRequired: true } },
    });
    expect(res.statusCode).toBe(201);
    const c = detail(res);
    expect(res.headers.location).toBe(`/api/campaigns/${c.id}`);
    expect(res.headers.etag).toBe(`"${c.version}"`);
    expect(c).toMatchObject({
      name: 'The Worst Heroes',
      description: 'Line one\nLine two',
      status: 'draft',
      rulesetId: null,
      myRole: 'dm',
      isOwner: true,
      canEdit: true,
      archivedAt: null,
    });
    expect(c.settings).toEqual({
      schemaVersion: 1,
      gridDistanceUnit: 'm',
      characters: { ...DEFAULT_CAMPAIGN_SETTINGS.characters, approvalRequired: true },
      knockdownRule: 'none',
      offhandAttacks: true,
    });
    expect(
      await count(
        `SELECT count(*) AS n FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2 AND role = 'dm' AND is_active`,
        [c.id, owner.profile],
      ),
    ).toBe(1);
    expect(
      await count(`SELECT count(*) AS n FROM campaign_state WHERE campaign_id = $1`, [c.id]),
    ).toBe(1);
    const a = await pool.query<{ action: string; metadata: unknown }>(
      `SELECT action, metadata FROM audit_log WHERE campaign_id = $1`,
      [c.id],
    );
    expect(a.rows).toEqual([{ action: 'campaign.create', metadata: {} }]);
  });

  it('accepts a known ruleset and refuses an unknown one', async () => {
    const ruleset = (
      await pool.query<{ id: string }>(`SELECT id FROM rulesets WHERE slug = 'manual-core'`)
    ).rows[0]?.id;
    expect(ruleset).toBeTruthy();
    expect(detail(await create(owner, { name: 'Ruled', rulesetId: ruleset })).rulesetId).toBe(
      ruleset,
    );
    const bad = await create(owner, { name: 'Unruled', rulesetId: randomUUID() });
    expect(bad.statusCode).toBe(422);
    expect(ErrorResponse.parse(bad.json()).error.details).toEqual([
      { field: 'rulesetId', message: 'Unknown ruleset.' },
    ]);
  });

  it('requires a UUID Idempotency-Key and rejects invalid bodies without writing', async () => {
    const before = await count(`SELECT count(*) AS n FROM campaigns WHERE owner_profile_id = $1`, [
      owner.profile,
    ]);
    const noKey = await call(owner, 'POST', '/api/campaigns', { body: { name: 'X' } });
    expect(noKey.statusCode).toBe(400);
    expect((await create(owner, { name: 'X' }, 'not-a-uuid')).statusCode).toBe(400);
    for (const body of [
      {},
      { name: '   ' },
      { name: 'x'.repeat(121) },
      { name: 'X', ownerProfileId: outsider.profile },
      { name: 'X', status: 'active' },
      { name: 'X', settings: { rulesEngine: {} } },
      { name: 'X', settings: { characters: { godMode: true } } },
      { name: 'X', settings: { gridDistanceUnit: 'parsecs' } },
    ]) {
      const res = await create(owner, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
    }
    expect(
      await count(`SELECT count(*) AS n FROM campaigns WHERE owner_profile_id = $1`, [
        owner.profile,
      ]),
    ).toBe(before);
  });

  it('replays a retried create, refuses key reuse with a different body', async () => {
    const idem = randomUUID();
    const first = await create(owner, { name: 'Retry Me' }, idem);
    const second = await create(owner, { name: 'Retry Me' }, idem);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(detail(second).id).toBe(detail(first).id);
    expect(second.headers.location).toBe(first.headers.location);

    const reused = await create(owner, { name: 'Something Else' }, idem);
    expect(reused.statusCode).toBe(422);
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    // The same key from ANOTHER user is a separate scope.
    expect((await create(player, { name: 'Retry Me' }, idem)).statusCode).toBe(201);
  });

  it('10 concurrent duplicates create exactly one campaign', async () => {
    const idem = randomUUID();
    const name = `Burst ${run}`;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => create(owner, { name }, idem)),
    );
    expect(results.map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    expect(new Set(results.map((r) => detail(r).id)).size).toBe(1);
    expect(await count(`SELECT count(*) AS n FROM campaigns WHERE name = $1`, [name])).toBe(1);
  });
});

describe('GET /api/campaigns/:id (T1.12)', () => {
  it('owner and active members see it; outsiders, lapsed members and bad ids get 404', async () => {
    const c = await newCampaign();
    await pool.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role, is_active)
       VALUES ($1, $2, 'player', true), ($1, $3, 'player', false)`,
      [c.id, player.profile, lapsed.profile],
    );
    const asPlayer = await call(player, 'GET', `/api/campaigns/${c.id}`);
    expect(asPlayer.statusCode).toBe(200);
    expect(detail(asPlayer)).toMatchObject({ myRole: 'player', isOwner: false, canEdit: false });
    for (const p of [outsider, lapsed]) {
      const res = await call(p, 'GET', `/api/campaigns/${c.id}`);
      expect(res.statusCode).toBe(404);
      expect(errorCode(res)).toBe('NOT_FOUND');
    }
    expect((await call(owner, 'GET', `/api/campaigns/${randomUUID()}`)).statusCode).toBe(404);
    expect((await call(owner, 'GET', `/api/campaigns/not-a-uuid`)).statusCode).toBe(404);
    // Outsider's 404 is indistinguishable from a campaign that does not exist.
    const ghost = await call(outsider, 'GET', `/api/campaigns/${randomUUID()}`);
    const real = await call(outsider, 'GET', `/api/campaigns/${c.id}`);
    expect(ErrorResponse.parse(real.json()).error).toEqual(ErrorResponse.parse(ghost.json()).error);
  });
});

describe('PATCH /api/campaigns/:id (T1.12)', () => {
  it('owner edits with If-Match; version and ETag advance; settings merge', async () => {
    const c = await newCampaign();
    const res = await call(owner, 'PATCH', `/api/campaigns/${c.id}`, {
      body: { name: 'Renamed', settings: { characters: { approvalRequired: true } } },
      headers: { 'if-match': `"${c.version}"` },
    });
    expect(res.statusCode).toBe(200);
    const d = detail(res);
    expect(d.name).toBe('Renamed');
    expect(d.version).toBe(c.version + 1);
    expect(res.headers.etag).toBe(`"${d.version}"`);
    expect(d.settings.characters.approvalRequired).toBe(true);
    expect(d.settings.characters.requiredBeforePlay).toBe(true); // untouched
    const audit = await pool.query<{ action: string; metadata: { fields: string[] } }>(
      `SELECT action, metadata FROM audit_log WHERE campaign_id = $1 AND action = 'campaign.update'`,
      [c.id],
    );
    expect(audit.rows[0]?.metadata).toEqual({ fields: ['name', 'settings'] }); // names, not values
  });

  it('missing If-Match: 428 for the owner, but 404/403 first for others', async () => {
    const c = await newCampaign();
    await pool.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'player')`,
      [c.id, player.profile],
    );
    const body = { body: { name: 'No precondition' } };
    expect((await call(owner, 'PATCH', `/api/campaigns/${c.id}`, body)).statusCode).toBe(428);
    expect((await call(player, 'PATCH', `/api/campaigns/${c.id}`, body)).statusCode).toBe(403);
    expect((await call(outsider, 'PATCH', `/api/campaigns/${c.id}`, body)).statusCode).toBe(404);
  });

  it('non-owners are refused (403 member, 404 outsider) and nothing changes', async () => {
    const c = await newCampaign('Untouchable');
    await pool.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'co_dm')`,
      [c.id, player.profile],
    );
    const ifMatch = { 'if-match': `"${c.version}"` };
    const coDm = await call(player, 'PATCH', `/api/campaigns/${c.id}`, {
      body: { name: 'Hijacked' },
      headers: ifMatch,
    });
    expect(coDm.statusCode).toBe(403);
    const out = await call(outsider, 'PATCH', `/api/campaigns/${c.id}`, {
      body: { name: 'Hijacked' },
      headers: ifMatch,
    });
    expect(out.statusCode).toBe(404);
    expect(detail(await call(owner, 'GET', `/api/campaigns/${c.id}`)).name).toBe('Untouchable');
    expect(
      await count(
        `SELECT count(*) AS n FROM audit_log WHERE campaign_id = $1 AND outcome = 'denied' AND actor_profile_id = $2`,
        [c.id, player.profile],
      ),
    ).toBe(1);
  });

  it('stale or malformed If-Match → 412; concurrent edits: exactly one wins', async () => {
    const c = await newCampaign();
    for (const v of ['"999"', 'W/"0"', 'garbage']) {
      const res = await call(owner, 'PATCH', `/api/campaigns/${c.id}`, {
        body: { name: 'Stale' },
        headers: { 'if-match': v },
      });
      expect(res.statusCode, v).toBe(412);
    }
    const results = await Promise.all(
      ['A', 'B', 'C', 'D', 'E'].map((n) =>
        call(owner, 'PATCH', `/api/campaigns/${c.id}`, {
          body: { name: `Race ${n}` },
          headers: { 'if-match': `"${c.version}"` },
        }),
      ),
    );
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 412)).toHaveLength(4);
  });

  it('status lifecycle: draft→active→archived (read-only)→active; invalid moves → 409', async () => {
    let c = await newCampaign();
    const patch = async (body: unknown) => {
      const res = await call(owner, 'PATCH', `/api/campaigns/${c.id}`, {
        body,
        headers: { 'if-match': `"${c.version}"` },
      });
      if (res.statusCode === 200) c = detail(res);
      return res;
    };
    expect((await patch({ status: 'archived' })).statusCode).toBe(409); // draft cannot archive
    expect((await patch({ status: 'active' })).statusCode).toBe(200);
    expect((await patch({ status: 'draft' })).statusCode).toBe(409); // no way back to draft
    expect(
      (await patch({ rulesetId: null === c.rulesetId ? randomUUID() : null })).statusCode,
    ).toBe(409);
    const archived = await patch({ status: 'archived' });
    expect(archived.statusCode).toBe(200);
    expect(c.archivedAt).not.toBeNull();
    const frozen = await patch({ name: 'Edit while archived' });
    expect(frozen.statusCode).toBe(409);
    expect(ErrorResponse.parse(frozen.json()).error.message).toBe(
      'Unarchive the campaign before changing it.',
    );
    expect((await patch({ status: 'active' })).statusCode).toBe(200);
    expect(c).toMatchObject({ status: 'active', archivedAt: null });
    const actions = (
      await pool.query<{ action: string }>(
        `SELECT action FROM audit_log WHERE campaign_id = $1 ORDER BY occurred_at, id`,
        [c.id],
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual([
      'campaign.create',
      'campaign.activate',
      'campaign.archive',
      'campaign.unarchive',
    ]);
  });

  it('rejects identity/unknown fields and empty bodies with 422', async () => {
    const c = await newCampaign();
    for (const body of [
      {},
      { ownerProfileId: outsider.profile },
      { version: 7 },
      { deletedAt: null },
      { name: '' },
    ]) {
      const res = await call(owner, 'PATCH', `/api/campaigns/${c.id}`, {
        body,
        headers: { 'if-match': `"${c.version}"` },
      });
      expect(res.statusCode, JSON.stringify(body)).toBe(422);
    }
  });
});

describe('DELETE and restore (T1.12)', () => {
  it('owner soft-deletes; it vanishes for everyone; owner restores within the window', async () => {
    const c = await newCampaign('Doomed');
    await pool.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'player')`,
      [c.id, player.profile],
    );
    expect((await call(player, 'DELETE', `/api/campaigns/${c.id}`)).statusCode).toBe(403);
    expect((await call(outsider, 'DELETE', `/api/campaigns/${c.id}`)).statusCode).toBe(404);
    expect(
      (await call(owner, 'DELETE', `/api/campaigns/${c.id}`, { headers: { 'if-match': '"999"' } }))
        .statusCode,
    ).toBe(412);

    const del = await call(owner, 'DELETE', `/api/campaigns/${c.id}`);
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
    // Rows are kept (soft delete), but no longer visible.
    expect(
      await count(`SELECT count(*) AS n FROM campaigns WHERE id = $1 AND deleted_at IS NOT NULL`, [
        c.id,
      ]),
    ).toBe(1);
    expect(
      await count(`SELECT count(*) AS n FROM campaign_members WHERE campaign_id = $1`, [c.id]),
    ).toBe(2);
    for (const p of [owner, player]) {
      expect((await call(p, 'GET', `/api/campaigns/${c.id}`)).statusCode).toBe(404);
      const list = CampaignListResponse.parse((await call(p, 'GET', '/api/campaigns')).json());
      expect(list.data.map((x) => x.id)).not.toContain(c.id);
    }
    expect((await call(owner, 'DELETE', `/api/campaigns/${c.id}`)).statusCode).toBe(404);

    const trash = CampaignListResponse.parse(
      (await call(owner, 'GET', '/api/campaigns?view=deleted')).json(),
    );
    expect(trash.data.find((x) => x.id === c.id)?.deletedAt).toBeTruthy();
    const playerTrash = CampaignListResponse.parse(
      (await call(player, 'GET', '/api/campaigns?view=deleted')).json(),
    );
    expect(playerTrash.data.map((x) => x.id)).not.toContain(c.id);

    expect((await call(player, 'POST', `/api/campaigns/${c.id}/restore`)).statusCode).toBe(404);
    const restored = await call(owner, 'POST', `/api/campaigns/${c.id}/restore`);
    expect(restored.statusCode).toBe(200);
    expect(detail(restored)).toMatchObject({ id: c.id, name: 'Doomed' });
    expect((await call(player, 'GET', `/api/campaigns/${c.id}`)).statusCode).toBe(200); // membership intact
    const again = await call(owner, 'POST', `/api/campaigns/${c.id}/restore`);
    expect(again.statusCode).toBe(409);
  });

  it('after the 30-day window the campaign cannot be restored and leaves the trash list', async () => {
    const c = await newCampaign('Long gone');
    expect((await call(owner, 'DELETE', `/api/campaigns/${c.id}`)).statusCode).toBe(204);
    await pool.query(`UPDATE campaigns SET deleted_at = now() - interval '31 days' WHERE id = $1`, [
      c.id,
    ]);
    const res = await call(owner, 'POST', `/api/campaigns/${c.id}/restore`);
    expect(res.statusCode).toBe(409);
    expect(ErrorResponse.parse(res.json()).error.message).toBe(
      'The restore window for this campaign has passed.',
    );
    const trash = CampaignListResponse.parse(
      (await call(owner, 'GET', '/api/campaigns?view=deleted')).json(),
    );
    expect(trash.data.map((x) => x.id)).not.toContain(c.id);
  });
});
