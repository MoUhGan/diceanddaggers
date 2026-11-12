/**
 * T2.26 — scene REST against real PostgreSQL through the full API (fixture world).
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { ErrorResponse, Scene, SceneListResponse } from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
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
const data = <T>(r: LightMyRequestResponse) => (r.json() as { data: T }).data;
const scene = (r: LightMyRequestResponse) => Scene.parse(data(r));
const err = (r: LightMyRequestResponse) => ErrorResponse.parse(r.json()).error;
const fields = (r: LightMyRequestResponse) =>
  err(r).details.map((d) => (d as { field: string }).field);

const create = (
  who: IdentityName,
  body: Record<string, unknown>,
  idem = randomUUID(),
  campaign = A(),
) =>
  w.as(app, who, 'POST', `/api/campaigns/${campaign}/scenes`, {
    body,
    headers: { 'idempotency-key': idem },
  });
const basic = (name = 'Cave') => ({ name, dimensions: { widthPixels: 1000, heightPixels: 800 } });

async function mapAsset(
  campaignId: string,
  opts: { kind?: string; w?: number; h?: number; deleted?: boolean } = {},
) {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO assets (campaign_id, uploaded_by_profile_id, kind, bucket, object_key, mime_type, byte_size, image_width, image_height, deleted_at)
     VALUES ($1, $2, $3, 'b', $4, 'image/png', 100, $5, $6, $7) RETURNING id`,
    [
      campaignId,
      w.people.alice.profileId,
      opts.kind ?? 'map',
      `campaigns/${campaignId}/map/${randomUUID()}/${randomUUID()}.png`,
      opts.w ?? 2048,
      opts.h ?? 1536,
      opts.deleted ? new Date() : null,
    ],
  );
  return r.rows[0]?.id ?? '';
}
const activate = (campaignId: string, sceneId: string | null) =>
  pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    campaignId,
    sceneId,
  ]);
const list = (who: IdentityName, q = '') =>
  w
    .as(app, who, 'GET', `/api/campaigns/${A()}/scenes${q}`)
    .then((r) => SceneListResponse.parse(r.json()).data);

async function cleanupWorld(world: World) {
  const ids = [world.campaigns.A.id, world.campaigns.B.id];
  await pool.query(`UPDATE campaign_state SET active_scene_id = NULL WHERE campaign_id = ANY($1)`, [
    ids,
  ]);
  await pool.query(`DELETE FROM scene_layers WHERE campaign_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM scenes WHERE campaign_id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM assets WHERE campaign_id = ANY($1)`, [ids]);
  await world.cleanup();
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key);
});
beforeEach(async () => {
  if (w) await cleanupWorld(w);
  w = await createWorld(pool, key, { requireCharacters: false }); // maps, not the PC gate
});
afterAll(async () => {
  if (w) await cleanupWorld(w);
  await app?.close();
  await pool.end();
});

describe('create (T2.26)', () => {
  it('a scene with a background takes the image size, the campaign unit, and four default layers', async () => {
    const bg = await mapAsset(A(), { w: 2048, h: 1536 });
    const r = await create('alice', {
      name: 'Goblin Hideout',
      backgroundAssetId: bg,
      grid: { cellPixels: 64 },
    });
    expect(r.statusCode).toBe(201);
    const s = scene(r);
    expect(r.headers.location).toBe(`/api/campaigns/${A()}/scenes/${s.id}`);
    expect(r.headers.etag).toBe(`"${s.version}"`);
    expect(s).toMatchObject({
      name: 'Goblin Hideout',
      backgroundAssetId: bg,
      dimensions: { widthPixels: 2048, heightPixels: 1536 },
      grid: {
        type: 'square',
        hexOrientation: null,
        cellPixels: 64,
        originX: 0,
        originY: 0,
        unitsPerCell: 5,
        unitLabel: 'ft',
      },
      isArchived: false,
      isActive: false,
      version: 0,
    });
    expect(s.layers.map((l) => [l.key, l.defaultVisibility, l.isLocked])).toEqual([
      ['background', 'party', true],
      ['objects', 'party', false],
      ['tokens', 'party', false],
      ['gm', 'dm', false],
    ]);
  });

  it('the distance unit follows the campaign setting', async () => {
    await pool.query(
      `UPDATE campaigns SET settings = jsonb_set(settings, '{gridDistanceUnit}', '"m"') WHERE id = $1`,
      [A()],
    );
    expect(scene(await create('alice', basic())).grid.unitLabel).toBe('m');
  });

  it('a retried create makes one scene; a different body with the same key is refused', async () => {
    const idem = randomUUID();
    const [one, two] = await Promise.all([
      create('alice', basic('Twice'), idem),
      create('alice', basic('Twice'), idem),
    ]);
    expect(scene(one).id).toBe(scene(two).id);
    const n = await pool.query(`SELECT count(*)::int AS n FROM scenes WHERE campaign_id = $1`, [
      A(),
    ]);
    expect(n.rows[0]?.n).toBe(1);
    const reused = await create('alice', basic('Other'), idem);
    expect(reused.statusCode).toBe(422);
    expect(err(reused).code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('validation: size required without image, hex refused for now, background must be this campaign’s map', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ name: 'No size' }, 'dimensions'],
      [{ ...basic(), grid: { type: 'hex', hexOrientation: 'pointy' } }, 'grid.type'],
      [{ ...basic(), grid: { cellPixels: 2 } }, 'grid.cellPixels'],
      [
        { ...basic(), dimensions: { widthPixels: 99999, heightPixels: 10 } },
        'dimensions.widthPixels',
      ],
      [{ ...basic(), backgroundAssetId: await mapAsset(B()) }, 'backgroundAssetId'],
      [
        { ...basic(), backgroundAssetId: await mapAsset(A(), { kind: 'token' }) },
        'backgroundAssetId',
      ],
      [
        { ...basic(), backgroundAssetId: await mapAsset(A(), { deleted: true }) },
        'backgroundAssetId',
      ],
      [{ ...basic(), campaignId: B() }, 'campaignId'],
      [{ ...basic(), name: '   ' }, 'name'],
    ];
    for (const [body, field] of cases) {
      const r = await create('alice', body);
      expect(r.statusCode, field).toBe(422);
      expect(fields(r), field).toContain(field);
    }
    expect(
      (await pool.query(`SELECT count(*)::int AS n FROM scenes WHERE campaign_id = $1`, [A()]))
        .rows[0]?.n,
    ).toBe(0);
    // A rejected create does not burn its idempotency key.
    const idem = randomUUID();
    expect((await create('alice', { name: 'No size' }, idem)).statusCode).toBe(422);
    expect((await create('alice', basic(), idem)).statusCode).toBe(201);
  });

  it('who may create: owner and co-DM with scene.manage; not players, plain co-DMs or outsiders', async () => {
    expect((await create('bob', basic())).statusCode).toBe(403);
    expect((await create('drew', basic())).statusCode).toBe(403);
    expect((await create('carmen', basic())).statusCode).toBe(403);
    expect((await create('erin', basic())).statusCode).toBe(404);
    await w.grant('A', 'carmen', ['scene.manage']);
    expect((await create('carmen', basic())).statusCode).toBe(201);
    const denied = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE campaign_id = $1 AND action = 'scene.create' AND outcome = 'denied'`,
      [A()],
    );
    expect(denied.rows[0]?.n).toBe(3);
  });

  it('archived campaigns accept no new scenes', async () => {
    await pool.query(`UPDATE campaigns SET status = 'archived' WHERE id = $1`, [A()]);
    expect((await create('alice', basic())).statusCode).toBe(409);
  });
});

describe('who sees which scene (T2.26)', () => {
  it('managers see every scene with the gm layer; players and spectators see only the active scene, without it', async () => {
    const one = scene(await create('alice', basic('Prepared Lair')));
    const two = scene(await create('alice', basic('Tavern')));
    expect((await list('alice')).map((s) => s.name).sort()).toEqual(['Prepared Lair', 'Tavern']);
    for (const who of ['bob', 'drew', 'carmen'] as const) expect(await list(who), who).toEqual([]);

    await activate(A(), two.id);
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      const seen = await list(who);
      expect(
        seen.map((s) => s.name),
        who,
      ).toEqual(['Tavern']);
      expect(
        seen[0]?.layers.map((l) => l.key),
        who,
      ).toEqual(['background', 'objects', 'tokens']); // no gm
      expect(seen[0]?.isActive).toBe(true);
    }
    const hidden = await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/scenes/${one.id}`);
    const ghost = await w.as(app, 'bob', 'GET', `/api/campaigns/${A()}/scenes/${randomUUID()}`);
    expect(hidden.statusCode).toBe(404);
    expect(err(hidden)).toEqual(err(ghost)); // a prepared map is indistinguishable from none
    expect(hidden.body).not.toContain('Prepared Lair');
    expect((await w.as(app, 'erin', 'GET', `/api/campaigns/${A()}/scenes`)).statusCode).toBe(404);
  });

  it('a scene id from another campaign is not reachable through this campaign', async () => {
    const other = scene(await create('bob', basic('B scene'), randomUUID(), B()));
    expect(
      (await w.as(app, 'alice', 'GET', `/api/campaigns/${A()}/scenes/${other.id}`)).statusCode,
    ).toBe(404);
    expect(
      (await w.as(app, 'alice', 'DELETE', `/api/campaigns/${A()}/scenes/${other.id}`)).statusCode,
    ).toBe(404);
  });
});

describe('edit and archive (T2.26)', () => {
  it('PATCH needs If-Match; grid fields merge; version and ETag advance; stale is refused', async () => {
    const s = scene(
      await create('alice', { ...basic(), grid: { cellPixels: 70, unitsPerCell: 10 } }),
    );
    const url = `/api/campaigns/${A()}/scenes/${s.id}`;
    expect((await w.as(app, 'alice', 'PATCH', url, { body: { name: 'X' } })).statusCode).toBe(428);
    const r = await w.as(app, 'alice', 'PATCH', url, {
      body: { name: 'Cave II', grid: { originX: 12 } },
      headers: { 'if-match': '"0"' },
    });
    expect(r.statusCode).toBe(200);
    expect(scene(r)).toMatchObject({
      name: 'Cave II',
      version: 1,
      grid: { cellPixels: 70, unitsPerCell: 10, originX: 12 },
    });
    expect(r.headers.etag).toBe('"1"');
    expect(
      (
        await w.as(app, 'alice', 'PATCH', url, {
          body: { name: 'Y' },
          headers: { 'if-match': '"0"' },
        })
      ).statusCode,
    ).toBe(412);
    expect(
      (
        await w.as(app, 'bob', 'PATCH', url, {
          body: { name: 'Y' },
          headers: { 'if-match': '"1"' },
        })
      ).statusCode,
    ).toBe(403);
    const badBg = await w.as(app, 'alice', 'PATCH', url, {
      body: { backgroundAssetId: await mapAsset(B()) },
      headers: { 'if-match': '"1"' },
    });
    expect(badBg.statusCode).toBe(422);
    const good = await mapAsset(A());
    expect(
      scene(
        await w.as(app, 'alice', 'PATCH', url, {
          body: { backgroundAssetId: good },
          headers: { 'if-match': '"1"' },
        }),
      ).backgroundAssetId,
    ).toBe(good);
  });

  it('the active scene cannot be archived; others archive, hide, stay read-only and can be restored', async () => {
    const active = scene(await create('alice', basic('Active')));
    const old = scene(await create('alice', basic('Old')));
    await activate(A(), active.id);
    const blocked = await w.as(app, 'alice', 'DELETE', `/api/campaigns/${A()}/scenes/${active.id}`);
    expect(blocked.statusCode).toBe(409);
    expect(err(blocked).message).toBe('Switch to another scene before archiving this one.');

    expect(
      (await w.as(app, 'bob', 'DELETE', `/api/campaigns/${A()}/scenes/${old.id}`)).statusCode,
    ).toBe(403);
    expect(
      (await w.as(app, 'alice', 'DELETE', `/api/campaigns/${A()}/scenes/${old.id}`)).statusCode,
    ).toBe(204);
    expect(
      (await w.as(app, 'alice', 'DELETE', `/api/campaigns/${A()}/scenes/${old.id}`)).statusCode,
    ).toBe(204); // idempotent
    expect((await list('alice')).map((s) => s.name)).toEqual(['Active']);
    expect((await list('alice', '?includeArchived=true')).map((s) => s.name).sort()).toEqual([
      'Active',
      'Old',
    ]);
    expect((await list('bob', '?includeArchived=true')).map((s) => s.name)).toEqual(['Active']); // ignored for players

    const url = `/api/campaigns/${A()}/scenes/${old.id}`;
    const v = scene(await w.as(app, 'alice', 'GET', url)).version;
    expect(
      (
        await w.as(app, 'alice', 'PATCH', url, {
          body: { name: 'Edit' },
          headers: { 'if-match': `"${v}"` },
        })
      ).statusCode,
    ).toBe(409);
    const restored = await w.as(app, 'alice', 'PATCH', url, {
      body: { archived: false },
      headers: { 'if-match': `"${v}"` },
    });
    expect(scene(restored).isArchived).toBe(false);
    // Rows were never deleted: layers are still attached.
    expect(scene(restored).layers).toHaveLength(4);
  });
});
