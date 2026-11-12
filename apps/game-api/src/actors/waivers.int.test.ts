/**
 * T2.12 — DM play waivers (API_CONTRACTS.md §8.0 C) against real PostgreSQL: owner-only,
 * only when the campaign allows it, scoped to a player (and optionally their character),
 * at most 30 days, revocable without deleting, audited.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { WaiverListResponse, WaiverResponse, noGrants } from '@vtt/shared';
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
const B = () => w.campaigns.B.id;
const pid = (who: IdentityName) => w.people[who].profileId;
const DAY = 86_400_000;
const inDays = (d: number) => new Date(Date.now() + d * DAY).toISOString();

const allow = (on = true) =>
  pool.query(
    `UPDATE campaigns SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{characters}',
       COALESCE(settings->'characters', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
    [A(), JSON.stringify({ allowTemporaryIncompleteOverride: on })],
  );
const pc = async (owner: IdentityName, status = 'draft') =>
  (
    await pool.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'PC', $3) RETURNING id`,
      [A(), pid(owner), status],
    )
  ).rows[0]?.id ?? '';
const issue = (who: IdentityName, body: unknown, campaignId = A()) =>
  w.as(app, who, 'POST', `/api/campaigns/${campaignId}/waivers`, { body });
const revoke = (who: IdentityName, id: string, campaignId = A()) =>
  w.as(app, who, 'DELETE', `/api/campaigns/${campaignId}/waivers/${id}`);
const list = async () =>
  WaiverListResponse.parse(
    (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/waivers`)).json(),
  ).data;
const audits = async (action: string, outcome: string) =>
  Number(
    (
      await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log WHERE campaign_id = $1 AND action = $2 AND outcome = $3`,
        [A(), action, outcome],
      )
    ).rows[0]?.n,
  );

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key);
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('waivers (T2.12)', () => {
  it('refused unless the campaign allows temporary incomplete characters', async () => {
    const r = await issue('alice', {
      profileId: pid('bob'),
      reason: 'First session',
      expiresAt: inDays(1),
    });
    expect(r.statusCode).toBe(409);
    expect(await list()).toEqual([]);
  });

  it('issue → listed as active → revoke marks it (never deletes) → a second revoke is a no-op; audited once each', async () => {
    await allow();
    const actorId = await pc('bob');
    const r = await issue('alice', {
      profileId: pid('bob'),
      actorId,
      reason: 'Finishing the sheet after the first session',
      expiresAt: inDays(7),
    });
    expect(r.statusCode).toBe(201);
    const wv = WaiverResponse.parse(r.json()).data;
    expect(wv).toMatchObject({
      profileId: pid('bob'),
      displayName: 'Bob',
      actorId,
      actorName: 'PC',
      active: true,
      revokedAt: null,
    });
    expect((await list()).map((x) => x.id)).toEqual([wv.id]);

    expect((await revoke('alice', wv.id)).statusCode).toBe(204);
    const after = await list();
    expect(after).toHaveLength(1); // kept for history
    expect(after[0]).toMatchObject({ active: false });
    expect(after[0]?.revokedAt).not.toBeNull();
    expect((await revoke('alice', wv.id)).statusCode).toBe(204);
    expect(await audits('waiver.create', 'success')).toBe(1);
    expect(await audits('waiver.revoke', 'success')).toBe(1);
    const row = (
      await pool.query<{ by: string }>(
        `SELECT revoked_by_profile_id AS by FROM character_waivers WHERE id = $1`,
        [wv.id],
      )
    ).rows[0];
    expect(row?.by).toBe(pid('alice'));
  });

  it('a waiver for the player in general (no character) is allowed', async () => {
    await allow();
    const r = await issue('alice', {
      profileId: pid('bob'),
      actorId: null,
      reason: 'Any of theirs',
      expiresAt: inDays(2),
    });
    expect(r.statusCode).toBe(201);
    expect(WaiverResponse.parse(r.json()).data.actorId).toBeNull();
  });

  it('validation: future, at most 30 days, a reason, an active player, their own playable character', async () => {
    await allow();
    const bobs = await pc('bob');
    const rejected = await pc('bob', 'rejected');
    const carmens = await pc('carmen');
    const ok = { profileId: pid('bob'), reason: 'ok', expiresAt: inDays(3) };
    for (const [label, body] of [
      ['past', { ...ok, expiresAt: inDays(-1) }],
      ['31 days', { ...ok, expiresAt: inDays(31) }],
      ['no reason', { ...ok, reason: '   ' }],
      ['long reason', { ...ok, reason: 'x'.repeat(501) }],
      ['not a date', { ...ok, expiresAt: 'tomorrow' }],
      ['co-DM', { ...ok, profileId: pid('carmen') }],
      ['spectator', { ...ok, profileId: pid('drew') }],
      ['outsider', { ...ok, profileId: pid('erin') }],
      ['the DM', { ...ok, profileId: pid('alice') }],
      ["someone else's PC", { ...ok, actorId: carmens }],
      ['rejected PC', { ...ok, actorId: rejected }],
      ['extra field', { ...ok, actorId: bobs, revokedAt: null }],
    ] as const) {
      expect((await issue('alice', body)).statusCode, label).toBe(422);
    }
    expect(await list()).toEqual([]);
  });

  it('owner only: a co-DM (even with every grant), a player and a spectator are refused and audited; outsiders 404', async () => {
    await allow();
    await pool.query(
      `UPDATE campaign_members SET permissions = $3 WHERE campaign_id = $1 AND profile_id = $2`,
      [
        A(),
        pid('carmen'),
        JSON.stringify({
          schemaVersion: 1,
          grants: Object.fromEntries(Object.keys(noGrants()).map((g) => [g, true])),
        }),
      ],
    );
    const body = { profileId: pid('bob'), reason: 'x', expiresAt: inDays(1) };
    for (const who of ['carmen', 'bob', 'drew'] as const) {
      expect((await issue(who, body)).statusCode, who).toBe(403);
      expect((await w.as(app, who, 'GET', `/api/campaigns/${A()}/waivers`)).statusCode, who).toBe(
        403,
      );
    }
    expect(await audits('waiver.create', 'denied')).toBe(3);
    expect((await issue('erin', body)).statusCode).toBe(404);

    // A waiver id from campaign A cannot be revoked through campaign B (bob owns B).
    const wv = WaiverResponse.parse((await issue('alice', body)).json()).data;
    expect((await revoke('bob', wv.id, B())).statusCode).toBe(404);
    expect((await revoke('bob', wv.id)).statusCode).toBe(403);
    expect((await list())[0]?.active).toBe(true);
  });

  it('expired waivers show as inactive; revoking one is a no-op; archived campaigns refuse new ones', async () => {
    await allow();
    const id =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO character_waivers (campaign_id, profile_id, reason, issued_by_profile_id, created_at, expires_at)
           VALUES ($1, $2, 'old', $3, now() - interval '2 days', now() - interval '1 day') RETURNING id`,
          [A(), pid('bob'), pid('alice')],
        )
      ).rows[0]?.id ?? '';
    expect((await list())[0]).toMatchObject({ id, active: false, revokedAt: null });
    expect((await revoke('alice', id)).statusCode).toBe(204);
    expect((await list())[0]?.revokedAt).toBeNull();
    expect((await revoke('alice', randomUUID())).statusCode).toBe(404);
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect(
      (await issue('alice', { profileId: pid('bob'), reason: 'x', expiresAt: inDays(1) }))
        .statusCode,
    ).toBe(409);
  });
});
