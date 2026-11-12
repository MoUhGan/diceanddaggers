/**
 * T2.13 — `GET …/character-readiness` against real PostgreSQL: the shared eligibility rule
 * (§8.0 F) end to end, and who sees what (managers every row; others their own row plus
 * only "who is ready").
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CharacterReadinessResponse, noGrants, type CharacterReadiness } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;
const pid = (who: IdentityName) => w.people[who].profileId;

const readiness = async (who: IdentityName): Promise<CharacterReadiness> => {
  const r = await w.as(app, who, 'GET', `/api/campaigns/${A()}/character-readiness`);
  expect(r.statusCode, who).toBe(200);
  return CharacterReadinessResponse.parse(r.json()).data;
};
const rowOf = async (who: IdentityName, of: IdentityName) => {
  const d = await readiness(who);
  if (d.view !== 'manager') throw new Error('expected manager view');
  const row = d.players.find((p) => p.profileId === pid(of));
  if (!row) throw new Error(`no row for ${of}`);
  return row;
};
const setCharacters = (settings: Record<string, boolean>) =>
  pool.query(
    `UPDATE campaigns SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{characters}',
       COALESCE(settings->'characters', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
    [A(), JSON.stringify(settings)],
  );
const pc = async (owner: IdentityName, name: string, status = 'draft') =>
  (
    await pool.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', $3, $4) RETURNING id`,
      [A(), pid(owner), name, status],
    )
  ).rows[0]?.id ?? '';
const choose = (who: IdentityName, actorId: string) =>
  pool.query(
    `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
    [A(), pid(who), actorId],
  );
const setStatus = (id: string, status: string) =>
  pool.query(`UPDATE actors SET creation_status = $2 WHERE id = $1`, [id, status]);
const waiver = async (who: IdentityName, actorId: string | null, extra = '') =>
  (
    await pool.query<{ id: string }>(
      `INSERT INTO character_waivers (campaign_id, profile_id, actor_id, reason, issued_by_profile_id, expires_at${extra ? ', created_at' : ''})
       VALUES ($1, $2, $3, 'test', $4, ${extra || "now() + interval '1 day'"}) RETURNING id`,
      [A(), pid(who), actorId, pid('alice')],
    )
  ).rows[0]?.id ?? '';

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
  // A second player in campaign A, so a party exists.
  await pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'player', $3)`,
    [A(), pid('erin'), JSON.stringify({ schemaVersion: 1, grants: noGrants() })],
  );
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('character readiness (T2.13)', () => {
  it('the DM sees each player step by step: no character → not chosen → needs ready → eligible', async () => {
    const d = await readiness('alice');
    expect(d).toMatchObject({
      view: 'manager',
      completenessProfile: 'tabletop-basic-v1',
      requiredBeforePlay: true,
      approvalRequired: false,
    });
    if (d.view !== 'manager') return;
    expect(d.players.map((p) => p.displayName)).toEqual(['Bob', 'Erin']); // players only
    expect((await rowOf('alice', 'bob')).blocker).toBe('no_character');
    const wren = await pc('bob', 'Wren');
    expect((await rowOf('alice', 'bob')).blocker).toBe('not_selected');
    await choose('bob', wren);
    expect(await rowOf('alice', 'bob')).toMatchObject({
      blocker: 'needs_ready',
      eligible: false,
      selectedActor: { id: wren, name: 'Wren', status: 'draft' },
    });
    await setStatus(wren, 'ready');
    expect(await rowOf('alice', 'bob')).toMatchObject({ eligible: true, blocker: null });
  });

  it('approval on: ready waits for the DM; approved plays; rejected never does', async () => {
    await setCharacters({ approvalRequired: true });
    const wren = await pc('bob', 'Wren', 'ready');
    await choose('bob', wren);
    expect((await rowOf('alice', 'bob')).blocker).toBe('needs_approval');
    await setStatus(wren, 'pending_review');
    expect((await rowOf('alice', 'bob')).blocker).toBe('needs_approval');
    await setStatus(wren, 'approved');
    expect((await rowOf('alice', 'bob')).eligible).toBe(true);
    await setStatus(wren, 'rejected');
    expect((await rowOf('alice', 'bob')).blocker).toBe('unplayable');
  });

  it('waivers: an active one covering the chosen character lets it play; revoked, expired or for another character do not', async () => {
    const wren = await pc('bob', 'Wren');
    const other = await pc('bob', 'Other');
    await choose('bob', wren);
    const forOther = await waiver('bob', other);
    expect((await rowOf('alice', 'bob')).eligible).toBe(false);
    await pool.query(`DELETE FROM character_waivers WHERE id = $1`, [forOther]);
    await waiver('bob', null, "now() - interval '1 hour', now() - interval '2 hours'"); // expired
    expect((await rowOf('alice', 'bob')).eligible).toBe(false);
    const id = await waiver('bob', wren);
    expect(await rowOf('alice', 'bob')).toMatchObject({
      eligible: true,
      viaWaiver: true,
      waiver: { id, actorId: wren },
    });
    // The player learns it is via a waiver, but not its details.
    const mine = await readiness('bob');
    expect(mine.view === 'member' && mine.me).toMatchObject({
      eligible: true,
      viaWaiver: true,
      waiver: null,
    });
    await pool.query(
      `UPDATE character_waivers SET revoked_at = now(), revoked_by_profile_id = $2 WHERE id = $1`,
      [id, pid('alice')],
    );
    expect((await rowOf('alice', 'bob')).eligible).toBe(false);
    // A waiver never rescues a rejected character.
    await waiver('bob', wren);
    await setStatus(wren, 'rejected');
    expect((await rowOf('alice', 'bob')).blocker).toBe('unplayable');
  });

  it('a player sees their own row and only name + ready for others — never their characters', async () => {
    const secret = `Secret-${randomUUID().slice(0, 6)}`;
    const erins = await pc('erin', secret, 'ready');
    await choose('erin', erins);
    const d = await readiness('bob');
    expect(d.view).toBe('member');
    if (d.view !== 'member') return;
    expect(d.me).toMatchObject({ profileId: pid('bob'), blocker: 'no_character' });
    expect(d.party).toEqual([{ displayName: 'Erin', eligible: true }]);
    const raw = (await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/character-readiness`)).body;
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain(erins);
  });

  it('spectators and plain co-DMs get the member view; the review or manage grant gives the roster', async () => {
    for (const who of ['drew', 'carmen'] as const) {
      const d = await readiness(who);
      expect(d.view, who).toBe('member');
      if (d.view === 'member') {
        expect(d.me).toBeNull();
        expect(d.party.map((p) => p.displayName)).toEqual(['Bob', 'Erin']);
      }
    }
    for (const grant of ['characters.review', 'actor.manage_all']) {
      await pool.query(
        `UPDATE campaign_members SET permissions = $3 WHERE campaign_id = $1 AND profile_id = $2`,
        [
          A(),
          pid('carmen'),
          JSON.stringify({ schemaVersion: 1, grants: { ...noGrants(), [grant]: true } }),
        ],
      );
      expect((await readiness('carmen')).view, grant).toBe('manager');
    }
  });

  it('characters not required: everyone may play; removed members are not listed; outsiders 404', async () => {
    await setCharacters({ requiredBeforePlay: false });
    const d = await readiness('alice');
    expect(d.view === 'manager' && d.players.every((p) => p.eligible)).toBe(true);
    await pool.query(
      `UPDATE campaign_members SET is_active = false WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), pid('erin')],
    );
    const after = await readiness('alice');
    expect(after.view === 'manager' && after.players.map((p) => p.displayName)).toEqual(['Bob']);
    expect(
      (await w.as(app, 'erin', 'GET', `/api/campaigns/${A()}/character-readiness`)).statusCode,
    ).toBe(404);
  });
});
