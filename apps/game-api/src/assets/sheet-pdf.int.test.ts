/**
 * A player's existing character sheet as a PDF, against real PostgreSQL + private storage:
 * the owner uploads it; only full-sheet viewers can open it; it never shows up in the
 * general asset list/reads; a disguised file is refused; nobody attaches to someone else's.
 */
import { createHash, randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import {
  AssetAccess,
  AssetListResponse,
  CharacterResponse,
  UploadIntentResponse,
} from '@vtt/shared';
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
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const PDF = Buffer.from(
  '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n',
  'latin1',
);

async function uploadPdf(who: IdentityName, actorId: string, bytes: Uint8Array = PDF) {
  const i = await w.as(app, who, 'POST', `/api/campaigns/${A()}/assets/upload-intent`, {
    body: {
      kind: 'handout',
      fileName: 'My Sheet.pdf',
      mimeType: 'application/pdf',
      byteSize: bytes.byteLength,
      sha256: sha(bytes),
      intendedUse: { type: 'characterSheet', actorId },
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  if (i.statusCode !== 201) return { step: 'intent', status: i.statusCode };
  const it = UploadIntentResponse.parse((i.json() as { data: unknown }).data);
  const put = await fetch(it.uploadUrl, { method: 'PUT', headers: it.headers, body: bytes });
  expect(put.status).toBe(200);
  const c = await w.as(app, who, 'POST', `/api/campaigns/${A()}/assets/confirm`, {
    body: { uploadId: it.uploadId },
  });
  return {
    step: 'confirm',
    status: c.statusCode,
    assetId: (c.json() as { data?: { id: string } }).data?.id,
  };
}
const open = (who: IdentityName, actorId: string) =>
  w.as(app, who, 'GET', `/api/campaigns/${A()}/actors/${actorId}/sheet-pdf`);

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

describe('character sheet PDF', () => {
  it('owner uploads; only full-sheet viewers can open it; others cannot even see it exists', async () => {
    const pc =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status)
         VALUES ($1, $2, 'pc', 'Wren', 'draft') RETURNING id`,
          [A(), w.people.bob.profileId],
        )
      ).rows[0]?.id ?? '';

    // A disguised file (HTML named .pdf) is refused and nothing is attached.
    const fake = Buffer.from('<html><script>alert(1)</script></html>', 'latin1');
    expect(await uploadPdf('bob', pc, fake)).toMatchObject({ step: 'confirm', status: 422 });

    const up = await uploadPdf('bob', pc);
    expect(up).toMatchObject({ step: 'confirm', status: 201 });

    // The sheet shows it to the owner and the DM.
    const sheet = CharacterResponse.parse(
      (await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/actors/${pc}`)).json(),
    ).data;
    expect(sheet.view === 'full' && sheet.sheet.sheetPdf).toMatchObject({
      fileName: 'My Sheet.pdf',
    });

    // Owner and DM get a working short-lived link to the exact bytes.
    for (const who of ['bob', 'alice'] as const) {
      const r = await open(who, pc);
      expect(r.statusCode, who).toBe(200);
      const link = AssetAccess.parse((r.json() as { data: unknown }).data).url;
      expect(Buffer.from(await (await fetch(link)).arrayBuffer()).equals(PDF)).toBe(true);
    }
    // A co-DM without character grants, a spectator and an outsider: not found.
    for (const who of ['carmen', 'drew', 'erin'] as const) {
      expect((await open(who, pc)).statusCode, who).toBe(404);
    }
    // Not reachable through the general asset routes, even for the DM.
    expect(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/assets/${up.assetId}/access`))
        .statusCode,
    ).toBe(404);
    const list = AssetListResponse.parse(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/assets`)).json(),
    );
    expect(list.data.some((a) => a.id === up.assetId)).toBe(false);

    // Nobody attaches a PDF to someone else's character; a player still cannot upload maps.
    const dmPc =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Pre-gen', 'draft') RETURNING id`,
          [A(), w.people.alice.profileId],
        )
      ).rows[0]?.id ?? '';
    expect(await uploadPdf('bob', dmPc)).toMatchObject({ step: 'intent', status: 404 });
    expect(await uploadPdf('drew', pc)).toMatchObject({ step: 'intent', status: 404 });
    const map = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/assets/upload-intent`, {
      body: {
        kind: 'map',
        fileName: 'x.png',
        mimeType: 'image/png',
        byteSize: 10,
        intendedUse: { type: 'sceneBackground' },
      },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(map.statusCode).toBe(403);

    // Removing it: the link stops working.
    expect(
      (await w.as(app, 'drew', 'DELETE', `/api/campaigns/${A()}/actors/${pc}/sheet-pdf`))
        .statusCode,
    ).toBe(404);
    expect(
      (await w.as(app, 'bob', 'DELETE', `/api/campaigns/${A()}/actors/${pc}/sheet-pdf`)).statusCode,
    ).toBe(204);
    expect((await open('bob', pc)).statusCode).toBe(404);
  });
});
