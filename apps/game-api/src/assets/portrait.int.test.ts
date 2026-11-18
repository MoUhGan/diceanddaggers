/**
 * A player character's own picture (owner request 2026-11-18), against real PostgreSQL +
 * private storage: the owner (or the DM) uploads it; it becomes the character's portrait;
 * every campaign member may view it; outsiders cannot; nobody sets someone else's.
 */
import { createHash, randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { AssetAccess, CharacterResponse, UploadIntentResponse } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import sharp from 'sharp';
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
let png: Buffer;
const A = () => w.campaigns.A.id;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function uploadPortrait(who: IdentityName, actorId: string) {
  const i = await w.as(app, who, 'POST', `/api/campaigns/${A()}/assets/upload-intent`, {
    body: {
      kind: 'portrait',
      fileName: 'me.png',
      mimeType: 'image/png',
      byteSize: png.byteLength,
      sha256: sha(png),
      intendedUse: { type: 'characterPortrait', actorId },
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  if (i.statusCode !== 201) return { step: 'intent', status: i.statusCode };
  const it = UploadIntentResponse.parse((i.json() as { data: unknown }).data);
  const put = await fetch(it.uploadUrl, { method: 'PUT', headers: it.headers, body: png });
  expect(put.status).toBe(200);
  const c = await w.as(app, who, 'POST', `/api/campaigns/${A()}/assets/confirm`, {
    body: { uploadId: it.uploadId },
  });
  return { step: 'confirm', status: c.statusCode };
}
const sheetOf = async (who: IdentityName, id: string) => {
  const d = CharacterResponse.parse(
    (await w.as(app, who, 'GET', `/api/campaigns/${A()}/actors/${id}`)).json(),
  ).data;
  return d.view === 'full' ? d.sheet.portraitAssetId : d.summary.portraitAssetId;
};

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
  png = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 120, g: 60, b: 30 } },
  })
    .png()
    .toBuffer();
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

describe('character portrait', () => {
  it('owner uploads; members see it; others cannot set or read it', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Wren' },
      headers: { 'idempotency-key': randomUUID() },
    });
    const pc = (CharacterResponse.parse(made.json()).data as { sheet: { id: string } }).sheet.id;
    // Not someone else's character; not a spectator; not an outsider.
    expect(await uploadPortrait('carmen', pc)).toMatchObject({ step: 'intent', status: 404 });
    expect(await uploadPortrait('drew', pc)).toMatchObject({ step: 'intent', status: 404 });
    expect(await uploadPortrait('erin', pc)).toMatchObject({ step: 'intent', status: 404 });

    expect(await uploadPortrait('bob', pc)).toMatchObject({ step: 'confirm', status: 201 });
    const assetId = await sheetOf('bob', pc);
    expect(assetId).toBeTruthy();
    // Another member sees it on the summary and may open it; an outsider may not.
    expect(await sheetOf('drew', pc)).toBe(assetId);
    const read = await w.as(app, 'drew', 'GET', `/api/campaigns/${A()}/assets/${assetId}/access`);
    expect(read.statusCode).toBe(200);
    expect(AssetAccess.parse((read.json() as { data: unknown }).data).url).toContain('http');
    expect(
      (await w.as(app, 'erin', 'GET', `/api/campaigns/${A()}/assets/${assetId}/access`)).statusCode,
    ).toBe(404);
    // A new picture replaces (and retires) the old one; the DM may set it too.
    expect(await uploadPortrait('alice', pc)).toMatchObject({ step: 'confirm', status: 201 });
    const next = await sheetOf('bob', pc);
    expect(next).not.toBe(assetId);
    const old = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM assets WHERE id = $1',
      [assetId],
    );
    expect(old.rows[0]?.deleted_at).not.toBeNull();
  });
});
