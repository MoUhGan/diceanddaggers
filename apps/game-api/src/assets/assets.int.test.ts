/**
 * T2.25 — private uploads and reads end to end: real API (fixture world), real local
 * PostgreSQL and the real private SeaweedFS test bucket. Bytes go straight to storage
 * through the presigned URL, exactly as a browser would send them.
 */
import { createHash, randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  AssetAccess,
  AssetListResponse,
  AssetSummary,
  ErrorResponse,
  UploadIntentResponse,
} from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createS3Client } from '../infra/storage.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { cleanupExpiredUploads } from './asset-service.js';
import { PrivateAssetStore } from './private-asset-store.js';

const env = loadEnv(process.env);
const key = newTestKey();
let pool: pg.Pool;
let app: FastifyInstance;
let store: PrivateAssetStore;
let w: World;
let s3: ReturnType<typeof createS3Client>;

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const pngOf = (w = 64, h = 48) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#224' } })
    .png()
    .toBuffer();
const data = <T>(r: LightMyRequestResponse) => (r.json() as { data: T }).data;
const err = (r: LightMyRequestResponse) => ErrorResponse.parse(r.json()).error;
const A = () => w.campaigns.A.id;

function intent(
  who: IdentityName,
  body: Record<string, unknown>,
  idem = randomUUID(),
  campaign = A(),
) {
  return w.as(app, who, 'POST', `/api/campaigns/${campaign}/assets/upload-intent`, {
    body,
    headers: { 'idempotency-key': idem },
  });
}
const mapBody = (b: Uint8Array, extra: Record<string, unknown> = {}) => ({
  kind: 'map',
  fileName: 'C:\\maps\\cave level 1.png',
  mimeType: 'image/png',
  byteSize: b.byteLength,
  sha256: sha(b),
  intendedUse: { type: 'sceneBackground' },
  ...extra,
});

async function put(url: string, bytes: Uint8Array, type = 'image/png') {
  const r = await fetch(url, { method: 'PUT', headers: { 'content-type': type }, body: bytes });
  expect(r.status).toBe(200);
}
const confirm = (who: IdentityName, uploadId: string, campaign = A()) =>
  w.as(app, who, 'POST', `/api/campaigns/${campaign}/assets/confirm`, { body: { uploadId } });

/** Full happy path: intent → PUT → confirm. */
async function upload(who: IdentityName = 'alice', bytes?: Uint8Array): Promise<AssetSummary> {
  const b = bytes ?? (await pngOf());
  const i = await intent(who, mapBody(b));
  expect(i.statusCode).toBe(201);
  const { uploadId, uploadUrl } = UploadIntentResponse.parse(data(i));
  await put(uploadUrl, b);
  const c = await confirm(who, uploadId);
  expect(c.statusCode).toBe(201);
  return AssetSummary.parse(data(c));
}

const intentRow = (id: string) =>
  pool
    .query<{ status: string; object_key: string; confirmed_asset_id: string | null }>(
      `SELECT status, object_key, confirmed_asset_id FROM asset_upload_intents WHERE id = $1`,
      [id],
    )
    .then((r) => r.rows[0]);

async function activeBackground(assetId: string | null) {
  if (!assetId) {
    await pool.query(`UPDATE campaign_state SET active_scene_id = NULL WHERE campaign_id = $1`, [
      A(),
    ]);
    return;
  }
  const scene = await pool.query<{ id: string }>(
    `INSERT INTO scenes (campaign_id, name, background_asset_id, width_px, height_px) VALUES ($1, 'Map', $2, 64, 48) RETURNING id`,
    [A(), assetId],
  );
  await pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    scene.rows[0]?.id,
  ]);
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  s3 = createS3Client(env.storage);
  store = new PrivateAssetStore(s3, env.storage.bucket);
  app = await buildFullApp(env, pool, key);
});

beforeEach(async () => {
  if (w) await cleanupWorld(w);
  w = await createWorld(pool, key, { requireCharacters: false }); // maps, not the PC gate
});

async function cleanupWorld(world: World) {
  const ids = [world.campaigns.A.id, world.campaigns.B.id];
  const keys = await pool.query<{ k: string }>(
    `SELECT object_key AS k FROM assets WHERE campaign_id = ANY($1)
     UNION SELECT object_key FROM asset_upload_intents WHERE campaign_id = ANY($1)`,
    [ids],
  );
  for (const { k } of keys.rows) await store.deleteObject(k).catch(() => undefined);
  await pool.query(`UPDATE campaign_state SET active_scene_id = NULL WHERE campaign_id = ANY($1)`, [
    ids,
  ]);
  await pool.query(`DELETE FROM scenes WHERE campaign_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM asset_upload_intents WHERE campaign_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM assets WHERE campaign_id = ANY($1)`, [ids]);
  await world.cleanup();
}

afterAll(async () => {
  if (w) await cleanupWorld(w);
  await app?.close();
  s3?.destroy();
  await pool.end();
});

describe('upload → confirm (T2.25)', () => {
  it('the owner uploads a real image: one asset with verified facts; the file name is sanitized; retries are safe', async () => {
    const b = await pngOf(64, 48);
    const i = await intent('alice', mapBody(b));
    expect(i.statusCode).toBe(201);
    expect(i.headers['cache-control']).toBe('no-store');
    const { uploadId, uploadUrl, method, headers } = UploadIntentResponse.parse(data(i));
    expect(method).toBe('PUT');
    expect(headers).toEqual({ 'Content-Type': 'image/png' });
    await put(uploadUrl, b);

    const c = await confirm('alice', uploadId);
    expect(c.statusCode).toBe(201);
    const asset = AssetSummary.parse(data(c));
    expect(asset).toMatchObject({
      kind: 'map',
      mimeType: 'image/png',
      byteSize: b.byteLength,
      width: 64,
      height: 48,
      displayName: 'cave level 1.png',
    });
    expect(c.body).not.toContain('campaigns/'); // no object key
    expect(c.body).not.toContain(env.storage.bucket);
    expect(await intentRow(uploadId)).toMatchObject({
      status: 'confirmed',
      confirmed_asset_id: asset.id,
    });

    const again = await confirm('alice', uploadId);
    expect(again.statusCode).toBe(200);
    expect(AssetSummary.parse(data(again)).id).toBe(asset.id);
    const n = await pool.query(`SELECT count(*)::int AS n FROM assets WHERE campaign_id = $1`, [
      A(),
    ]);
    expect(n.rows[0]?.n).toBe(1);
    // The presigned URL was never stored anywhere.
    const leak = await pool.query(
      `SELECT count(*)::int AS n FROM asset_upload_intents t WHERE t::text LIKE '%X-Amz-Signature%'`,
    );
    expect(leak.rows[0]?.n).toBe(0);
  });

  it('same idempotency key + same file → the same upload with a fresh URL; different file → 422', async () => {
    const b = await pngOf();
    const idem = randomUUID();
    const one = UploadIntentResponse.parse(data(await intent('alice', mapBody(b), idem)));
    const two = UploadIntentResponse.parse(data(await intent('alice', mapBody(b), idem)));
    expect(two.uploadId).toBe(one.uploadId);
    const other = await intent(
      'alice',
      mapBody(b, { byteSize: b.byteLength + 1, sha256: undefined }),
      idem,
    );
    expect(other.statusCode).toBe(422);
    expect(err(other).code).toBe('IDEMPOTENCY_KEY_REUSED');
    await put(two.uploadUrl, b);
    expect((await confirm('alice', one.uploadId)).statusCode).toBe(201);
    expect((await intent('alice', mapBody(b), idem)).statusCode).toBe(409); // already completed
  });

  it('a disguised file is rejected, deleted from storage, and never becomes an asset', async () => {
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    const i = UploadIntentResponse.parse(
      data(
        await intent('alice', { ...mapBody(html), sha256: undefined, byteSize: html.byteLength }),
      ),
    );
    await put(i.uploadUrl, html);
    const c = await confirm('alice', i.uploadId);
    expect(c.statusCode).toBe(422);
    expect(err(c)).toMatchObject({
      code: 'UPLOAD_REJECTED',
      message: 'The file is not a PNG, JPEG or WebP image.',
    });
    const row = await intentRow(i.uploadId);
    expect(row?.status).toBe('failed');
    expect((await store.headObject(row?.object_key ?? '')).exists).toBe(false);
    expect(
      (await pool.query(`SELECT count(*)::int AS n FROM assets WHERE campaign_id = $1`, [A()]))
        .rows[0]?.n,
    ).toBe(0);
    expect((await confirm('alice', i.uploadId)).statusCode).toBe(409); // cannot be retried into success
  });

  it('size/checksum mismatch, missing upload and expiry are all refused', async () => {
    const b = await pngOf();
    const bigger = await pngOf(80, 80);
    const wrong = UploadIntentResponse.parse(
      data(await intent('alice', mapBody(b, { sha256: undefined }))),
    );
    await put(wrong.uploadUrl, bigger); // different bytes than declared
    expect((await confirm('alice', wrong.uploadId)).statusCode).toBe(422);

    const notYet = UploadIntentResponse.parse(data(await intent('alice', mapBody(b))));
    const nothing = await confirm('alice', notYet.uploadId);
    expect(nothing.statusCode).toBe(409);
    expect(err(nothing).message).toBe('The file has not been uploaded yet.');

    const late = UploadIntentResponse.parse(data(await intent('alice', mapBody(b))));
    await put(late.uploadUrl, b);
    await pool.query(
      `UPDATE asset_upload_intents SET expires_at = now() - interval '1 second' WHERE id = $1`,
      [late.uploadId],
    );
    const expired = await confirm('alice', late.uploadId);
    expect(expired.statusCode).toBe(409);
    expect((await intentRow(late.uploadId))?.status).toBe('expired');
  });

  it('input rules: kind must match use, size caps, image types only, key required', async () => {
    const b = await pngOf();
    for (const [body, field] of [
      [mapBody(b, { kind: 'token' }), 'intendedUse'],
      [mapBody(b, { byteSize: 26 * 1024 * 1024, sha256: undefined }), 'byteSize'],
      [mapBody(b, { mimeType: 'image/svg+xml' }), 'mimeType'],
      [mapBody(b, { objectKey: 'campaigns/x' }), 'objectKey'],
      [mapBody(b, { intendedUse: { type: 'handout' } }), 'intendedUse.type'],
    ] as const) {
      const r = await intent('alice', body as Record<string, unknown>);
      expect(r.statusCode, field).toBe(422);
      expect(
        err(r).details.map((d) => (d as { field: string }).field),
        field,
      ).toContain(field);
    }
    const noKey = await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/assets/upload-intent`, {
      body: mapBody(b),
    });
    expect(noKey.statusCode).toBe(400);
  });
});

describe('who may upload (T2.25)', () => {
  it('owner and co-DM with scene.manage may; players, grant-less co-DMs and outsiders may not', async () => {
    const b = await pngOf();
    expect((await intent('bob', mapBody(b))).statusCode).toBe(403);
    expect((await intent('drew', mapBody(b))).statusCode).toBe(403);
    expect((await intent('carmen', mapBody(b))).statusCode).toBe(403);
    expect((await intent('erin', mapBody(b))).statusCode).toBe(404);
    const denied = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE campaign_id = $1 AND action = 'asset.upload' AND outcome = 'denied'`,
      [A()],
    );
    expect(denied.rows[0]?.n).toBe(3);
    await w.grant('A', 'carmen', ['scene.manage']);
    expect((await upload('carmen')).kind).toBe('map');
  });

  it('only the person who started an upload can confirm it', async () => {
    await w.grant('A', 'carmen', ['scene.manage']);
    const b = await pngOf();
    const i = UploadIntentResponse.parse(data(await intent('alice', mapBody(b))));
    await put(i.uploadUrl, b);
    expect((await confirm('carmen', i.uploadId)).statusCode).toBe(404);
    expect((await confirm('alice', i.uploadId, w.campaigns.B.id)).statusCode).toBe(404); // not her upload in B (members may confirm only their own uploads)
    expect((await confirm('alice', i.uploadId)).statusCode).toBe(201);
  });

  it('archived campaigns accept no uploads', async () => {
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    const r = await intent('alice', mapBody(await pngOf()));
    expect(r.statusCode).toBe(409);
  });
});

describe('quotas (T2.25)', () => {
  it('at most 10 uploads in progress per person', async () => {
    const b = await pngOf();
    for (let i = 0; i < 10; i++) expect((await intent('alice', mapBody(b))).statusCode).toBe(201);
    const r = await intent('alice', mapBody(b));
    expect(r.statusCode).toBe(409);
    expect(err(r).code).toBe('QUOTA_EXCEEDED');
  });

  it('campaign storage is capped at 1 GiB', async () => {
    await pool.query(
      `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type, byte_size)
       VALUES ($1, $2, 'map', 'b', $3, 'image/png', $4)`,
      [
        A(),
        w.people.alice.profileId,
        `campaigns/${A()}/map/${randomUUID()}/${randomUUID()}.png`,
        1024 * 1024 * 1024 - 10,
      ],
    );
    const r = await intent('alice', mapBody(await pngOf()));
    expect(r.statusCode).toBe(409);
    expect(err(r).message).toContain('storage limit');
  });
});

describe('reads: linked-resource rule (T2.25)', () => {
  it('the owner can read; the URL really serves the bytes and expires quickly', async () => {
    const b = await pngOf();
    const asset = await upload('alice', b);
    const r = await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/assets/${asset.id}/access`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('private, no-store');
    const acc = AssetAccess.parse(data(r));
    const secondsLeft = (new Date(acc.expiresAt).getTime() - Date.now()) / 1000;
    expect(secondsLeft).toBeGreaterThan(50);
    expect(secondsLeft).toBeLessThanOrEqual(60);
    const got = await fetch(acc.url);
    expect(Buffer.from(await got.arrayBuffer()).equals(b)).toBe(true);
  });

  it('players and spectators can read ONLY the active scene background; outsiders never', async () => {
    const asset = await upload();
    const read = (who: IdentityName) =>
      w.as(app, who, 'GET', `/api/campaigns/${A()}/assets/${asset.id}/access`);
    for (const who of ['bob', 'drew', 'carmen'] as const)
      expect((await read(who)).statusCode, who).toBe(404);
    const ghost = await w.as(
      app,
      'bob',
      'GET',
      `/api/campaigns/${A()}/assets/${randomUUID()}/access`,
    );
    expect(err(await read('bob'))).toEqual(err(ghost)); // invisible = nonexistent

    await activeBackground(asset.id);
    for (const who of ['bob', 'drew', 'carmen'] as const)
      expect((await read(who)).statusCode, who).toBe(200);
    expect((await read('erin')).statusCode).toBe(404); // not a member
    const listBob = AssetListResponse.parse(
      (await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/assets`)).json(),
    );
    expect(listBob.data.map((a) => a.id)).toEqual([asset.id]);

    await activeBackground(null); // scene no longer active
    expect((await read('bob')).statusCode).toBe(404);
    const listAfter = AssetListResponse.parse(
      (await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/assets`)).json(),
    );
    expect(listAfter.data).toEqual([]);
  });

  it('an asset id from another campaign is not reachable through this campaign', async () => {
    const asset = await upload();
    expect(
      (
        await w.as(
          app,
          'bob',
          'GET',
          `/api/campaigns/${w.campaigns.B.id}/assets/${asset.id}/access`,
        )
      ).statusCode,
    ).toBe(404);
  });
});

describe('delete and cleanup (T2.25)', () => {
  it('an image used by a scene cannot be deleted; an unused one is soft-deleted and stops being readable', async () => {
    const used = await upload();
    await activeBackground(used.id);
    const blocked = await w.as(app, 'alice', 'DELETE', `/api/campaigns/${A()}/assets/${used.id}`);
    expect(blocked.statusCode).toBe(409);
    expect(err(blocked).code).toBe('ASSET_IN_USE');
    const free = await upload();
    expect(
      (await w.as(app, 'bob', 'DELETE', `/api/campaigns/${A()}/assets/${free.id}`)).statusCode,
    ).toBe(403);
    expect(
      (await w.as(app, 'alice', 'DELETE', `/api/campaigns/${A()}/assets/${free.id}`)).statusCode,
    ).toBe(204);
    expect(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/assets/${free.id}/access`))
        .statusCode,
    ).toBe(404);
    const row = await pool.query(`SELECT deleted_at FROM assets WHERE id = $1`, [free.id]);
    expect(row.rows[0]?.deleted_at).not.toBeNull(); // logical delete only
  });

  it('cleanup reports abandoned uploads first, and removes them only when asked', async () => {
    const b = await pngOf();
    const i = UploadIntentResponse.parse(data(await intent('alice', mapBody(b))));
    await put(i.uploadUrl, b); // uploaded but never confirmed
    await pool.query(
      `UPDATE asset_upload_intents SET expires_at = now() - interval '1 hour' WHERE id = $1`,
      [i.uploadId],
    );
    const key = (await intentRow(i.uploadId))?.object_key ?? '';

    const report = await cleanupExpiredUploads(pool, store, { apply: false });
    expect(report.found).toBeGreaterThanOrEqual(1);
    expect(report.removed).toBe(0);
    expect((await store.headObject(key)).exists).toBe(true); // nothing touched

    const applied = await cleanupExpiredUploads(pool, store, { apply: true });
    expect(applied.removed).toBeGreaterThanOrEqual(1);
    expect((await store.headObject(key)).exists).toBe(false);
    expect((await intentRow(i.uploadId))?.status).toBe('expired');
  });
});
