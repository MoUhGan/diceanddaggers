/**
 * Stored invite codes (owner decision 2026-11-17): the DM can see an OPEN invite's code in
 * the list again. Codes are AES-256-GCM sealed per campaign; the database never holds them
 * in clear, and closed invites show no code.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { CreatedInvite, InviteListResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type World } from '../test-support/world.js';
import { openInviteCode, sealInviteCode } from './invite-store.js';

const env = { ...loadEnv(process.env), inviteCodeKey: randomBytes(32) };
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
const A = () => w.campaigns.A.id;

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

describe('stored invite codes', () => {
  it('the DM sees an open invite’s code again; it works; closed invites hide it', async () => {
    const made = await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/invites`, {
      body: { invitedRole: 'player', expiresInHours: 24, maxUses: 1 },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(made.statusCode).toBe(201);
    const inv = CreatedInvite.parse((made.json() as { data: unknown }).data);
    const list = async () =>
      InviteListResponse.parse(
        (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/invites`)).json(),
      ).data.find((x) => x.id === inv.id);

    expect(await list()).toMatchObject({
      inviteCode: inv.inviteCode,
      inviteUrl: `${env.webOrigin}/join#${inv.inviteCode}`,
    });
    // Never stored in clear.
    const stored = await pool.query<{ code_ciphertext: string; token_hash: string }>(
      `SELECT code_ciphertext, token_hash FROM campaign_invites WHERE id = $1`,
      [inv.id],
    );
    expect(stored.rows[0]?.code_ciphertext).toMatch(/^v1\./);
    expect(JSON.stringify(stored.rows)).not.toContain(inv.inviteCode);

    // The listed code joins the campaign; once used up, the list hides it.
    const joined = await w.as(app, 'erin', 'POST', '/api/invites/redeem', {
      body: { inviteCode: inv.inviteCode },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(joined.statusCode).toBe(200);
    expect(await list()).toMatchObject({ status: 'used_up', inviteCode: null, inviteUrl: null });

    // Sealed codes only open with the right key AND the right campaign.
    const sealed = sealInviteCode(env.inviteCodeKey, A(), 'abc');
    expect(openInviteCode(env.inviteCodeKey, A(), sealed)).toBe('abc');
    expect(openInviteCode(env.inviteCodeKey, w.campaigns.B.id, sealed)).toBeNull();
    expect(openInviteCode(randomBytes(32), A(), sealed)).toBeNull();
  });
});
