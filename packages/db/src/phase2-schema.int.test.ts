/**
 * T2.24 — Phase 2 part 1 schema on the real local test database: assets, upload
 * intents, scenes, layers, simple scene objects, game_sessions and the new
 * campaign_state pointers. Each rule is proven by violating it and checking the exact
 * SQLSTATE. Everything runs in one rolled-back transaction: nothing persists.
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

async function one<T>(sql: string, params: unknown[]): Promise<T> {
  const r = await c.query(sql, params);
  return r.rows[0] as T;
}

async function newProfile(): Promise<string> {
  const id = `t2_${randomUUID()}`;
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
  return id;
}

const key = (campaignId: string, kind = 'map', ext = 'png') =>
  `campaigns/${campaignId}/${kind}/${randomUUID()}/${randomUUID()}.${ext}`;

async function newAsset(campaignId: string, by: string, kind = 'map'): Promise<string> {
  return (
    await one<{ id: string }>(
      `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type, byte_size)
       VALUES ($1, $2, $3, 'vtt-local-test', $4, 'image/png', 1024) RETURNING id`,
      [campaignId, by, kind, key(campaignId, kind)],
    )
  ).id;
}

async function newScene(campaignId: string, background: string | null = null): Promise<string> {
  return (
    await one<{ id: string }>(
      `INSERT INTO scenes (campaign_id, name, background_asset_id, width_px, height_px)
       VALUES ($1, 'Cave', $2, 2000, 1500) RETURNING id`,
      [campaignId, background],
    )
  ).id;
}

async function newLayer(
  campaignId: string,
  sceneId: string,
  layerKey = 'objects',
  vis = 'party',
): Promise<string> {
  return (
    await one<{ id: string }>(
      `INSERT INTO scene_layers (campaign_id, scene_id, layer_key, default_visibility) VALUES ($1, $2, $3, $4) RETURNING id`,
      [campaignId, sceneId, layerKey, vis],
    )
  ).id;
}

let owner = '';
let A = '';
let B = '';

beforeAll(async () => {
  await runMigrations({ databaseUrl });
  c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  await c.query('BEGIN');
  owner = await newProfile();
  A = await newCampaign(owner);
  B = await newCampaign(owner);
});
afterAll(async () => {
  await c.query('ROLLBACK');
  await c.end();
});

describe('assets (T2.24)', () => {
  it('accepts a valid private asset and enforces kind, MIME, size, checksum and dimensions', async () => {
    expect(await newAsset(A, owner)).toMatch(/^[0-9a-f-]{36}$/);
    const ins = (kind: string, mime: string, size: number, sha: string | null, w: number | null) =>
      state(
        `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type, byte_size, checksum_sha256, image_width)
         VALUES ($1, $2, $3, 'b', $4, $5, $6, $7, $8)`,
        [A, owner, kind, key(A), mime, size, sha, w],
      );
    expect(await ins('map', 'image/png', 10, 'a'.repeat(64), 800)).toBe('OK');
    expect(await ins('video', 'image/png', 10, null, null)).toBe(CHECK);
    expect(await ins('map', 'image/svg+xml', 10, null, null)).toBe(CHECK); // active content refused
    expect(await ins('map', 'text/html', 10, null, null)).toBe(CHECK);
    expect(await ins('map', 'image/png', 0, null, null)).toBe(CHECK);
    expect(await ins('map', 'image/png', 10, 'XYZ', null)).toBe(CHECK);
    expect(await ins('map', 'image/png', 10, null, 0)).toBe(CHECK);
  });

  it('an object key must live under the asset’s OWN campaign, and keys are unique', async () => {
    const insert = (campaignId: string, objectKey: string) =>
      state(
        `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type, byte_size)
         VALUES ($1, $2, 'map', 'b', $3, 'image/png', 1)`,
        [campaignId, owner, objectKey],
      );
    expect(await insert(A, key(B))).toBe(CHECK); // B's prefix on an A asset
    expect(await insert(A, `../campaigns/${A}/map/x.png`)).toBe(CHECK);
    const k = key(A);
    expect(await insert(A, k)).toBe('OK');
    expect(await insert(A, k)).toBe(UNIQUE);
  });

  it('assets cannot be hard-deleted while a scene uses them (RESTRICT)', async () => {
    const asset = await newAsset(A, owner);
    await newScene(A, asset);
    expect(await state(`DELETE FROM assets WHERE id = $1`, [asset])).toBe(FK);
  });
});

describe('asset_upload_intents (T2.24, ADR-043)', () => {
  const intent = (
    campaignId: string,
    o: Partial<{
      status: string;
      asset: string | null;
      key: string;
      use: string;
      idem: string;
    }> = {},
  ) =>
    state(
      `INSERT INTO asset_upload_intents
         (campaign_id, created_by_profile_id, intended_use, kind, object_key, declared_mime_type, declared_byte_size,
          status, idempotency_key, expires_at, confirmed_asset_id)
       VALUES ($1, $2, $3::jsonb, 'map', $4, 'image/png', 2048, $5, $6, now() + interval '10 minutes', $7)`,
      [
        campaignId,
        owner,
        o.use ?? '{"type":"sceneBackground"}',
        o.key ?? key(campaignId),
        o.status ?? 'pending',
        o.idem ?? randomUUID(),
        o.asset ?? null,
      ],
    );

  it('pending intents need no asset; confirmed ones must point at one — of the same campaign', async () => {
    expect(await intent(A)).toBe('OK');
    expect(await intent(A, { status: 'confirmed' })).toBe(CHECK); // confirmed without asset
    expect(await intent(A, { asset: await newAsset(A, owner) })).toBe(CHECK); // pending with asset
    expect(await intent(A, { status: 'confirmed', asset: await newAsset(A, owner) })).toBe('OK');
    expect(await intent(A, { status: 'confirmed', asset: await newAsset(B, owner) })).toBe(FK); // other campaign
  });

  it('one intent per idempotency key per person; key prefix and intended-use shape are enforced', async () => {
    const idem = randomUUID();
    expect(await intent(A, { idem })).toBe('OK');
    expect(await intent(A, { idem })).toBe(UNIQUE);
    expect(await intent(A, { key: key(B) })).toBe(CHECK);
    expect(await intent(A, { use: '"sceneBackground"' })).toBe(CHECK);
    expect(await intent(A, { status: 'stolen' })).toBe(CHECK);
  });
});

describe('scenes and layers (T2.24)', () => {
  it('a scene’s background must be an asset of the SAME campaign', async () => {
    expect(await newScene(A, await newAsset(A, owner))).toBeTruthy();
    const foreign = await newAsset(B, owner);
    expect(
      await state(
        `INSERT INTO scenes (campaign_id, name, background_asset_id, width_px, height_px) VALUES ($1, 'X', $2, 10, 10)`,
        [A, foreign],
      ),
    ).toBe(FK);
  });

  it('grid rules: hex orientation exactly when hex; positive sizes; name and label lengths', async () => {
    const ins = (cols: string, vals: unknown[]) =>
      state(
        `INSERT INTO scenes (campaign_id, name, width_px, height_px${cols}) VALUES ($1, 'S', 100, 100${vals.map((_, i) => `, $${i + 2}`).join('')})`,
        [A, ...vals],
      );
    expect(await ins(', grid_type, hex_orientation', ['hex', 'pointy'])).toBe('OK');
    expect(await ins(', grid_type', ['hex'])).toBe(CHECK);
    expect(await ins(', grid_type, hex_orientation', ['square', 'flat'])).toBe(CHECK);
    expect(await ins(', grid_type', ['triangle'])).toBe(CHECK);
    expect(await ins(', grid_cell_px', [0])).toBe(CHECK);
    expect(await ins(', grid_units_per_cell', [-5])).toBe(CHECK);
    expect(await ins(', grid_unit_label', [''])).toBe(CHECK);
    expect(
      await state(
        `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, '', 10, 10)`,
        [A],
      ),
    ).toBe(CHECK);
    expect(
      await state(
        `INSERT INTO scenes (campaign_id, name, width_px, height_px) VALUES ($1, 'S', 0, 10)`,
        [A],
      ),
    ).toBe(CHECK);
  });

  it('defaults: square, 50 px cells, 5 ft, version 0, not archived', async () => {
    const id = await newScene(A);
    const s = await one<Record<string, unknown>>(
      `SELECT grid_type, grid_cell_px, grid_units_per_cell, grid_unit_label, version, is_archived, hex_orientation FROM scenes WHERE id = $1`,
      [id],
    );
    expect(s).toEqual({
      grid_type: 'square',
      grid_cell_px: '50.0000',
      grid_units_per_cell: '5.0000',
      grid_unit_label: 'ft',
      version: '0',
      is_archived: false,
      hex_orientation: null,
    });
  });

  it('layers: belong to their scene’s campaign, unique per scene, the gm layer is always DM-only', async () => {
    const scene = await newScene(A);
    expect(await newLayer(A, scene, 'background')).toBeTruthy();
    expect(
      await state(
        `INSERT INTO scene_layers (campaign_id, scene_id, layer_key) VALUES ($1, $2, 'background')`,
        [A, scene],
      ),
    ).toBe(UNIQUE);
    expect(
      await state(
        `INSERT INTO scene_layers (campaign_id, scene_id, layer_key) VALUES ($1, $2, 'tokens')`,
        [B, scene],
      ),
    ).toBe(FK);
    expect(
      await state(
        `INSERT INTO scene_layers (campaign_id, scene_id, layer_key, default_visibility) VALUES ($1, $2, 'gm', 'party')`,
        [A, scene],
      ),
    ).toBe(CHECK);
    expect(await newLayer(A, scene, 'gm', 'dm')).toBeTruthy();
    expect(
      await state(
        `INSERT INTO scene_layers (campaign_id, scene_id, layer_key) VALUES ($1, $2, 'Bad Key')`,
        [A, scene],
      ),
    ).toBe(CHECK);
    expect(await state(`DELETE FROM scenes WHERE id = $1`, [scene])).toBe(FK); // archive, never cascade
  });
});

describe('scene_objects (T2.24, ADR-044)', () => {
  it('an object’s scene, layer and image must all belong together', async () => {
    const scene = await newScene(A);
    const otherScene = await newScene(A);
    const layer = await newLayer(A, scene);
    const otherLayer = await newLayer(A, otherScene);
    const assetA = await newAsset(A, owner, 'prop');
    const assetB = await newAsset(B, owner, 'prop');
    const ins = (
      campaignId: string,
      layerId: string,
      assetId: string | null,
      kind = 'prop',
      transform = '{"x":1,"y":1}',
    ) =>
      state(
        `INSERT INTO scene_objects (campaign_id, scene_id, layer_id, asset_id, kind, transform) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [campaignId, scene, layerId, assetId, kind, transform],
      );
    expect(await ins(A, layer, assetA)).toBe('OK');
    expect(await ins(A, otherLayer, null)).toBe(FK); // layer of a different scene
    expect(await ins(A, layer, assetB)).toBe(FK); // image from another campaign
    expect(await ins(B, layer, null)).toBe(FK); // scene not in campaign B
    expect(await ins(A, layer, null, 'portal')).toBe(CHECK);
    expect(await ins(A, layer, null, 'pin', '[1,2]')).toBe(CHECK);
  });
});

describe('game_sessions and campaign_state pointers (T2.24, ADR-045)', () => {
  it('session numbers are unique per campaign; status is constrained', async () => {
    const ins = (campaignId: string, n: number | null, status = 'planned') =>
      state(
        `INSERT INTO game_sessions (campaign_id, session_number, title, status, created_by_profile_id) VALUES ($1, $2, 'Session', $3, $4)`,
        [campaignId, n, status, owner],
      );
    expect(await ins(A, 1)).toBe('OK');
    expect(await ins(A, 1)).toBe(UNIQUE);
    expect(await ins(B, 1)).toBe('OK');
    expect(await ins(A, null)).toBe('OK');
    expect(await ins(A, null)).toBe('OK');
    expect(await ins(A, 0)).toBe(CHECK);
    expect(await ins(A, 2, 'paused')).toBe(CHECK);
  });

  it('the active scene and session must belong to the same campaign', async () => {
    const sceneA = await newScene(A);
    const sceneB = await newScene(B);
    expect(
      await state(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
        A,
        sceneA,
      ]),
    ).toBe('OK');
    expect(
      await state(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
        A,
        sceneB,
      ]),
    ).toBe(FK);
    const sessionB = (
      await one<{ id: string }>(
        `INSERT INTO game_sessions (campaign_id, title, created_by_profile_id) VALUES ($1, 'S', $2) RETURNING id`,
        [B, owner],
      )
    ).id;
    expect(
      await state(`UPDATE campaign_state SET active_game_session_id = $2 WHERE campaign_id = $1`, [
        A,
        sessionB,
      ]),
    ).toBe(FK);
    expect(await state(`DELETE FROM scenes WHERE id = $1`, [sceneA])).toBe(FK); // active scene protected
  });
});
