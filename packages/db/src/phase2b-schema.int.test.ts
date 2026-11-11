/**
 * T2.29 — Phase 2 part 2 schema on the real local test database: actors (with
 * server-only readiness), character reviews and waivers, selected PC, tokens, game
 * events, command receipts and snapshots. Each rule is proven by violating it and
 * checking the exact SQLSTATE. One rolled-back transaction: nothing persists.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from './migrate';

const databaseUrl = process.env.DATABASE_URL ?? '';
let c: pg.Client;
const CHECK = '23514';
const FK = '23503';
const UNIQUE = '23505';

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
const one = async <T>(sql: string, params: unknown[]): Promise<T> =>
  (await c.query(sql, params)).rows[0] as T;

async function newProfile(): Promise<string> {
  const id = `t2b_${randomUUID()}`;
  await c.query(`INSERT INTO "user" (id, name, email) VALUES ($1, 'T', $2)`, [
    id,
    `${id}@example.test`,
  ]);
  return (
    await one<{ id: string }>(
      `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, 'T') RETURNING id`,
      [id],
    )
  ).id;
}
async function newCampaign(owner: string): Promise<string> {
  const id = (
    await one<{ id: string }>(
      `INSERT INTO campaigns (owner_profile_id, name) VALUES ($1, 'C') RETURNING id`,
      [owner],
    )
  ).id;
  await c.query(`INSERT INTO campaign_state (campaign_id) VALUES ($1)`, [id]);
  await c.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'dm')`,
    [id, owner],
  );
  return id;
}
const pc = async (campaignId: string, owner: string, status = 'draft') =>
  (
    await one<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Hero', $3) RETURNING id`,
      [campaignId, owner, status],
    )
  ).id;
async function sceneWithLayers(campaignId: string) {
  const scene = (
    await one<{ id: string }>(
      `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, 'S', 500, 500) RETURNING id`,
      [campaignId],
    )
  ).id;
  const layer = (
    await one<{ id: string }>(
      `INSERT INTO scene_layers (campaign_id, scene_id, layer_key) VALUES ($1, $2, 'tokens') RETURNING id`,
      [campaignId, scene],
    )
  ).id;
  return { scene, layer };
}

let owner = '';
let player = '';
let A = '';
let B = '';

beforeAll(async () => {
  await runMigrations({ databaseUrl });
  c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  await c.query('BEGIN');
  owner = await newProfile();
  player = await newProfile();
  A = await newCampaign(owner);
  B = await newCampaign(owner);
  await c.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role) VALUES ($1, $2, 'player')`,
    [A, player],
  );
});
afterAll(async () => {
  await c.query('ROLLBACK');
  await c.end();
});

describe('actors and server-only readiness (T2.29, ADR-042)', () => {
  it('a PC needs an owner and a lifecycle status; NPCs/monsters have none', async () => {
    expect(await pc(A, player)).toBeTruthy();
    const ins = (kind: string, ownerId: string | null, status: string | null) =>
      state(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, $3, 'X', $4)`,
        [A, ownerId, kind, status],
      );
    expect(await ins('pc', null, 'draft')).toBe(CHECK); // ownerless PC
    expect(await ins('pc', player, null)).toBe(CHECK); // PC without status
    expect(await ins('npc', null, 'draft')).toBe(CHECK); // NPC with a lifecycle
    expect(await ins('monster', null, null)).toBe('OK');
    for (const s of [
      'draft',
      'ready',
      'pending_review',
      'approved',
      'changes_requested',
      'rejected',
      'retired',
    ]) {
      expect(await ins('pc', player, s), s).toBe('OK');
    }
    expect(await ins('pc', player, 'submitted')).toBe(CHECK); // old name, not in ADR-041
    expect(await ins('pc', player, 'god_mode')).toBe(CHECK);
  });

  it('kind, visibility, name, level, HP and profile format are constrained', async () => {
    const ins = (col: string, val: unknown) =>
      state(`INSERT INTO actors (campaign_id, kind, name, ${col}) VALUES ($1, 'npc', 'X', $2)`, [
        A,
        val,
      ]);
    expect(await ins('visibility', 'public')).toBe(CHECK);
    expect(await ins('level', 0)).toBe(CHECK);
    expect(await ins('level', 31)).toBe(CHECK);
    expect(await ins('hp_max', 0)).toBe(CHECK);
    expect(await ins('temp_hp', -1)).toBe(CHECK);
    expect(await ins('experience_points', -5)).toBe(CHECK);
    expect(await ins('creation_profile', 'Bad Profile!')).toBe(CHECK);
    expect(await ins('sheet_data', '[]')).toBe(CHECK);
    expect(
      await state(`INSERT INTO actors (campaign_id, kind, name) VALUES ($1, 'dragon', 'X')`, [A]),
    ).toBe(CHECK);
    expect(
      await state(`INSERT INTO actors (campaign_id, kind, name) VALUES ($1, 'npc', '')`, [A]),
    ).toBe(CHECK);
  });

  it('portrait and parent must belong to the same campaign', async () => {
    const assetB = (
      await one<{ id: string }>(
        `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type, byte_size)
       VALUES ($1, $2, 'portrait', 'b', $3, 'image/png', 1) RETURNING id`,
        [B, owner, `campaigns/${B}/portrait/${randomUUID()}/${randomUUID()}.png`],
      )
    ).id;
    expect(
      await state(
        `INSERT INTO actors (campaign_id, kind, name, portrait_asset_id) VALUES ($1, 'npc', 'X', $2)`,
        [A, assetB],
      ),
    ).toBe(FK);
    const parentB = (
      await one<{ id: string }>(
        `INSERT INTO actors (campaign_id, kind, name) VALUES ($1, 'npc', 'P') RETURNING id`,
        [B],
      )
    ).id;
    expect(
      await state(
        `INSERT INTO actors (campaign_id, kind, name, parent_actor_id) VALUES ($1, 'companion', 'Pet', $2)`,
        [A, parentB],
      ),
    ).toBe(FK);
    const self = randomUUID();
    expect(
      await state(
        `INSERT INTO actors (id, campaign_id, kind, name, parent_actor_id) VALUES ($1, $2, 'npc', 'X', $1)`,
        [self, A],
      ),
    ).not.toBe('OK');
  });
});

describe('reviews, waivers and the selected PC (T2.29, ADR-042)', () => {
  it('reviews point at an actor of the same campaign, with a constrained decision', async () => {
    const hero = await pc(A, player, 'pending_review');
    const ins = (campaignId: string, decision: string) =>
      state(
        `INSERT INTO character_reviews (campaign_id, actor_id, actor_revision, decision, reviewer_profile_id) VALUES ($1, $2, 0, $3, $4)`,
        [campaignId, hero, decision, owner],
      );
    expect(await ins(A, 'approve')).toBe('OK');
    expect(await ins(A, 'request_changes')).toBe('OK');
    expect(await ins(A, 'maybe')).toBe(CHECK);
    expect(await ins(B, 'approve')).toBe(FK); // actor not in B
  });

  it('waivers only for members of the campaign; expiry after creation; revocation is attributed', async () => {
    const outsider = await newProfile();
    const ins = (profileId: string, extra = '', vals: unknown[] = []) =>
      state(
        `INSERT INTO character_waivers (campaign_id, profile_id, reason, issued_by_profile_id, expires_at${extra})
         VALUES ($1, $2, 'First session', $3, now() + interval '1 day'${vals.map((_, i) => `, $${i + 4}`).join('')})`,
        [A, profileId, owner, ...vals],
      );
    expect(await ins(player)).toBe('OK');
    expect(await ins(outsider)).toBe(FK); // not a member of A
    expect(await ins(player, ', revoked_at', [new Date()])).toBe(CHECK); // revoked by nobody
    expect(await ins(player, ', revoked_at, revoked_by_profile_id', [new Date(), owner])).toBe(
      'OK',
    );
    expect(
      await state(
        `INSERT INTO character_waivers (campaign_id, profile_id, reason, issued_by_profile_id, expires_at) VALUES ($1, $2, 'x', $3, now() - interval '1 hour')`,
        [A, player, owner],
      ),
    ).toBe(CHECK);
  });

  it('a member can only select an actor of the same campaign', async () => {
    const heroA = await pc(A, player, 'ready');
    const heroB = await pc(B, owner, 'ready');
    const sel = (actorId: string) =>
      state(
        `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
        [A, player, actorId],
      );
    expect(await sel(heroA)).toBe('OK');
    expect(await sel(heroB)).toBe(FK);
    expect(await state(`DELETE FROM actors WHERE id = $1`, [heroA])).toBe(FK); // selected: protected
  });
});

describe('tokens (T2.29)', () => {
  it('scene, layer, actor and image must all belong together', async () => {
    const { scene, layer } = await sceneWithLayers(A);
    const other = await sceneWithLayers(A);
    const actorB = (
      await one<{ id: string }>(
        `INSERT INTO actors (campaign_id, kind, name) VALUES ($1, 'npc', 'B') RETURNING id`,
        [B],
      )
    ).id;
    const ins = (
      campaignId: string,
      sceneId: string,
      layerId: string,
      actorId: string | null = null,
    ) =>
      state(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id) VALUES ($1, $2, $3, $4)`,
        [campaignId, sceneId, layerId, actorId],
      );
    expect(await ins(A, scene, layer)).toBe('OK');
    expect(await ins(A, scene, other.layer)).toBe(FK); // layer of another scene
    expect(await ins(B, scene, layer)).toBe(FK); // scene not in B
    expect(await ins(A, scene, layer, actorB)).toBe(FK); // actor from B
  });

  it('sizes match the grid engine; rotation, visibility, label and markers are constrained', async () => {
    const { scene, layer } = await sceneWithLayers(A);
    const ins = (col: string, val: unknown) =>
      state(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, ${col}) VALUES ($1, $2, $3, $4)`,
        [A, scene, layer, val],
      );
    for (const size of [0.5, 1, 2, 3, 4])
      expect(await ins('width_cells', size), String(size)).toBe('OK');
    expect(await ins('width_cells', 1.5)).toBe(CHECK);
    expect(await ins('height_cells', 5)).toBe(CHECK);
    expect(await ins('rotation_degrees', 360)).toBe(CHECK);
    expect(await ins('rotation_degrees', -1)).toBe(CHECK);
    expect(await ins('visibility', 'everyone')).toBe(CHECK);
    expect(await ins('label', 'x'.repeat(121))).toBe(CHECK);
    expect(await ins('status_markers', '{}')).toBe(CHECK);
    const t = await one<{ position_x: string; position_y: string }>(
      `INSERT INTO tokens (campaign_id, scene_id, layer_id) VALUES ($1, $2, $3) RETURNING position_x::text, position_y::text`,
      [A, scene, layer],
    );
    expect(t).toEqual({ position_x: '0.5000', position_y: '0.5000' }); // a legal 1×1 centre by default
  });
});

describe('events, receipts and snapshots (T2.29, §6.4)', () => {
  it('one event per state version per campaign; type, audience and payload are constrained', async () => {
    const ins = (
      campaignId: string,
      v: number,
      type = 'token.moved',
      audience = 'party',
      payload = '{}',
    ) =>
      state(
        `INSERT INTO game_events (campaign_id, state_version, event_type, audience, payload) VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [campaignId, v, type, audience, payload],
      );
    expect(await ins(A, 1)).toBe('OK');
    expect(await ins(A, 1)).toBe(UNIQUE);
    expect(await ins(B, 1)).toBe('OK');
    expect(await ins(A, 0)).toBe(CHECK);
    expect(await ins(A, 2, 'Moved')).toBe(CHECK);
    expect(await ins(A, 3, 'token.moved', 'world')).toBe(CHECK);
    expect(await ins(A, 4, 'token.moved', 'party', '[1]')).toBe(CHECK);
    const sceneB = (await sceneWithLayers(B)).scene;
    expect(
      await state(
        `INSERT INTO game_events (campaign_id, state_version, event_type, scene_id) VALUES ($1, 9, 'scene.activated', $2)`,
        [A, sceneB],
      ),
    ).toBe(FK);
  });

  it('one receipt per person per command id; applied ⇔ committed version', async () => {
    const cmd = randomUUID();
    const ins = (status: string, v: number | null, profile = player) =>
      state(
        `INSERT INTO command_receipts (campaign_id, submitted_by_profile_id, command_id, command_type, result_status, committed_state_version) VALUES ($1, $2, $3, 'token.move', $4, $5)`,
        [A, profile, cmd, status, v],
      );
    expect(await ins('applied', 5)).toBe('OK');
    expect(await ins('applied', 6)).toBe(UNIQUE); // retried command id
    expect(await ins('applied', 6, owner)).toBe('OK'); // same id, different person: separate scope
    const fresh = randomUUID();
    const other = (status: string, v: number | null) =>
      state(
        `INSERT INTO command_receipts (campaign_id, submitted_by_profile_id, command_id, command_type, result_status, committed_state_version) VALUES ($1, $2, $3, 'token.move', $4, $5)`,
        [A, player, fresh, status, v],
      );
    expect(await other('applied', null)).toBe(CHECK);
    expect(await other('rejected', 7)).toBe(CHECK);
    expect(await other('rejected', null)).toBe('OK');
  });

  it('one snapshot per state version; data must be an object', async () => {
    const ins = (v: number, data = '{}') =>
      state(
        `INSERT INTO game_snapshots (campaign_id, state_version, snapshot_schema_version, snapshot_data) VALUES ($1, $2, 1, $3::jsonb)`,
        [A, v, data],
      );
    expect(await ins(10)).toBe('OK');
    expect(await ins(10)).toBe(UNIQUE);
    expect(await ins(11, '"x"')).toBe(CHECK);
  });
});
