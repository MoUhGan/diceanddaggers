/**
 * T2.35 — layers and scene objects, end to end over real Socket.IO and PostgreSQL:
 * the DM-only `gm` layer and hidden records never reach players or spectators (TEST_PLAN
 * T2-07) through REST snapshots, socket joins, live events or reconnects; objects follow the
 * same appear/change/disappear rules as tokens; locked layers refuse every write.
 */
import { randomUUID } from 'node:crypto';
import {
  MemberSnapshot,
  SceneObjectEvent,
  SnapshotAck,
  SnapshotResponse,
  type ManagerSnapshot,
} from '@vtt/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  command,
  inbox,
  join,
  liveClients,
  must,
  quiet,
  startLiveHarness,
  until,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createCanaries, type Canaries } from '../test-support/secret-canary.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let canary: Canaries;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;

let cave = '';
let bobsToken = '';
const pin = (label: string, x = 1.5, y = 1.5) => ({
  kind: 'pin',
  properties: { label, color: '#e0b040' },
  x,
  y,
});
const createObject = (
  s: Socket,
  o: { kind: string; properties: object; x: number; y: number },
  opts: { layer?: string; visibility?: string; width?: number } = {},
) =>
  command(s, A(), 'object.create', {
    sceneId: cave,
    ...(opts.layer ? { layer: opts.layer } : {}),
    ...(opts.visibility ? { visibility: opts.visibility } : {}),
    transform: { x: o.x, y: o.y, width: opts.width ?? 1, height: opts.width ?? 1 },
    object: { kind: o.kind, properties: o.properties },
  });
const objectId = async (label: string) =>
  must(
    (
      await h.pool.query<{ id: string }>(
        `SELECT id FROM scene_objects WHERE campaign_id = $1 AND properties->>'label' = $2`,
        [A(), label],
      )
    ).rows[0],
  ).id;

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false }); // maps, not the PC gate
  canary = createCanaries();
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  cave = (r.json() as { data: { id: string } }).data.id;
  const pc = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Sir Clumsy', 'draft') RETURNING id`,
        [A(), w.people.bob.profileId],
      )
    ).rows[0],
  ).id;
  bobsToken = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
         SELECT $1, $2, id, $3, 'Sir Clumsy', 2.5, 3.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
        [A(), cave, pc],
      )
    ).rows[0],
  ).id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    cave,
  ]);
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

async function table() {
  const alice = await clients.connect('alice');
  const bob = await clients.connect('bob');
  const drew = await clients.connect('drew');
  const carmen = await clients.connect('carmen');
  for (const s of [alice, bob, drew, carmen]) await join(s, A());
  return {
    alice,
    bob,
    drew,
    carmen,
    got: { alice: inbox(alice), bob: inbox(bob), drew: inbox(drew), carmen: inbox(carmen) },
  };
}
const MEMBERS = ['bob', 'drew', 'carmen'] as const;

describe('DM-only layer and hidden records never reach members (T2.35, T2-07)', () => {
  it('canary sweep: live events, REST snapshot, socket join and a reconnect', async () => {
    const t = await table();
    // Secrets of every kind, created live through the real commands.
    expect(await createObject(t.alice, pin('Old well'))).toMatchObject({ ok: true });
    const dmPin = canary.text('dm-only pin');
    expect(await createObject(t.alice, pin(dmPin, 2.5), { visibility: 'dm' })).toMatchObject({
      ok: true,
    });
    const gmArea = canary.text('gm-layer area');
    expect(
      await createObject(
        t.alice,
        { kind: 'shape', properties: { label: gmArea, color: '#000000' }, x: 4, y: 4 },
        { layer: 'gm', width: 2 },
      ),
    ).toMatchObject({ ok: true });
    const gmNote = canary.text('gm text note');
    expect(
      await createObject(
        t.alice,
        { kind: 'text', properties: { text: gmNote }, x: 6.5, y: 1.5 },
        { layer: 'gm' },
      ),
    ).toMatchObject({ ok: true });
    const gmToken = canary.text('gm-layer token');
    expect(
      await command(t.alice, A(), 'token.create', {
        sceneId: cave,
        label: gmToken,
        position: { x: 7.5, y: 6.5 },
        layer: 'gm',
      }),
    ).toMatchObject({ ok: true });
    canary.id('dm pin id', await objectId(dmPin));
    canary.id('gm area id', await objectId(gmArea));
    const gmLayer = must(
      (
        await h.pool.query<{ id: string }>(
          `SELECT id FROM scene_layers WHERE scene_id = $1 AND layer_key = 'gm'`,
          [cave],
        )
      ).rows[0],
    ).id;
    canary.id('gm layer id', gmLayer);

    await until(() => t.got.alice.length === 5 && t.got.bob.length === 1);
    await quiet();
    canary.assertPresent(t.got.alice, 'DM live events', [
      'dm-only pin',
      'gm-layer area',
      'gm text note',
      'gm-layer token',
    ]);
    for (const who of MEMBERS) {
      expect(
        t.got[who].map((e) => e.name),
        who,
      ).toEqual(['object.created']); // the well only
      canary.assertAbsent(t.got[who], `${who} live events`);
    }

    // REST snapshot and a fresh socket join (a reconnect) for every member role.
    for (const who of MEMBERS) {
      const rest = await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/snapshot`);
      canary.assertAbsent(rest.body, `${who} REST snapshot`);
      const snap = MemberSnapshot.parse(SnapshotResponse.parse(rest.json()).data);
      expect(snap.objects.map((o) => o.properties)).toEqual([
        { label: 'Old well', color: '#e0b040' },
      ]);
      const again = await clients.connect(who);
      const ack = SnapshotAck.parse(await join(again, A()));
      canary.assertAbsent(ack, `${who} reconnect join`);
    }
    const dm = await w.as(h.app, 'alice', 'GET', `/api/campaigns/${A()}/snapshot`);
    canary.assertPresent(dm.body, 'DM REST snapshot');
    expect((SnapshotResponse.parse(dm.json()).data as ManagerSnapshot).objects).toHaveLength(4);
  });

  it('moving an object onto the gm layer removes it for members; moving it back reveals it', async () => {
    const t = await table();
    await createObject(t.alice, pin('Signpost'));
    await until(() => t.got.bob.length === 1);
    const id = await objectId('Signpost');
    const secret = canary.text('renamed while hidden');
    expect(
      await command(t.alice, A(), 'object.update', { objectId: id, changes: { layer: 'gm' } }, '0'),
    ).toMatchObject({ ok: true });
    expect(
      await command(
        t.alice,
        A(),
        'object.update',
        { objectId: id, changes: { properties: { label: secret, color: '#e0b040' } } },
        '1',
      ),
    ).toMatchObject({ ok: true });
    await until(() => t.got.bob.length === 2);
    await quiet();
    expect(t.got.bob.map((e) => e.name)).toEqual(['object.created', 'object.deleted']);
    canary.assertAbsent(t.got.bob, 'bob while hidden');
    expect(
      await command(
        t.alice,
        A(),
        'object.update',
        { objectId: id, changes: { layer: 'objects' } },
        '2',
      ),
    ).toMatchObject({ ok: true });
    await until(() => t.got.bob.length === 3);
    expect(must(t.got.bob[2]).name).toBe('object.created');
    expect(SceneObjectEvent.parse(must(t.got.bob[2]).data).object.properties).toEqual({
      label: secret,
      color: '#e0b040',
    });
  });
});

describe('object commands (T2.35)', () => {
  it('members cannot place, change or remove objects (FORBIDDEN, audited)', async () => {
    const t = await table();
    await createObject(t.alice, pin('Well'));
    const id = await objectId('Well');
    for (const who of MEMBERS) {
      const s = t[who];
      expect(await createObject(s, pin('x')), who).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
      expect(
        await command(
          s,
          A(),
          'object.update',
          { objectId: id, changes: { visibility: 'dm' } },
          '0',
        ),
        who,
      ).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
      expect(await command(s, A(), 'object.delete', { objectId: id }), who).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    const n = await h.pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_log WHERE campaign_id = $1 AND action LIKE 'object.%' AND outcome = 'denied'`,
      [A()],
    );
    expect(must(n.rows[0]).n).toBe('9');
  });

  it('refuses off-map placement, foreign kinds/fields, stale versions; deletes hidden objects silently', async () => {
    const t = await table();
    expect(await createObject(t.alice, pin('edge', 9.9, 1.5))).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(await createObject(t.alice, pin('big', 5, 4), { width: 9 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(
      await createObject(t.alice, { kind: 'prop', properties: {}, x: 1.5, y: 1.5 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
    expect(
      await createObject(t.alice, {
        kind: 'pin',
        properties: { label: 'x', onclick: 'x' },
        x: 1.5,
        y: 1.5,
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
    await createObject(t.alice, pin('Well'));
    const id = await objectId('Well');
    expect(
      await command(
        t.alice,
        A(),
        'object.update',
        { objectId: id, changes: { properties: { text: 'pins have labels' } } },
        '0',
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    expect(
      await command(
        t.alice,
        A(),
        'object.update',
        { objectId: id, changes: { visibility: 'dm' } },
        '5',
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'STALE_VERSION' },
    });
    expect(
      await command(
        t.alice,
        A(),
        'object.update',
        { objectId: id, changes: { visibility: 'dm' } },
        '0',
      ),
    ).toMatchObject({ ok: true });
    await until(() => t.got.bob.length === 2); // created, then gone for Bob
    expect(await command(t.alice, A(), 'object.delete', { objectId: id })).toMatchObject({
      ok: true,
    });
    await quiet();
    expect(t.got.bob).toHaveLength(2); // the hidden delete leaves no trace
    expect(await command(t.alice, A(), 'object.delete', { objectId: id })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });
});

describe('layer locks (T2.35)', () => {
  const lock = (s: Socket, layer: string, isLocked: boolean) =>
    command(s, A(), 'layer.update', { sceneId: cave, layer, isLocked });
  const moveBob = (s: Socket, v: string, x = 3.5) =>
    command(s, A(), 'token.move', { tokenId: bobsToken, position: { x, y: 3.5 } }, v);

  it('a locked tokens layer refuses moves for everyone, the DM included; unlocking restores them', async () => {
    const t = await table();
    expect(await lock(t.alice, 'tokens', true)).toMatchObject({ ok: true });
    await until(() => t.got.bob.some((e) => e.name === 'layer.updated'));
    expect(await moveBob(t.bob, '0')).toMatchObject({ ok: false, error: { code: 'READ_ONLY' } });
    expect(await moveBob(t.alice, '0')).toMatchObject({ ok: false, error: { code: 'READ_ONLY' } });
    expect(
      await command(t.alice, A(), 'token.create', { sceneId: cave, position: { x: 1.5, y: 1.5 } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' },
    });
    expect(await lock(t.alice, 'tokens', false)).toMatchObject({ ok: true });
    expect(await moveBob(t.bob, '0')).toMatchObject({ ok: true });
    const snap = MemberSnapshot.parse(
      SnapshotResponse.parse(
        (await w.as(h.app, 'bob', 'GET', `/api/campaigns/${A()}/snapshot`)).json(),
      ).data,
    );
    expect(snap.scene?.layers.find((l) => l.key === 'tokens')?.isLocked).toBe(false);
  });

  it('locking the gm layer is invisible to members; it blocks object writes there and moves into it', async () => {
    const t = await table();
    await createObject(t.alice, pin('Well'));
    const well = await objectId('Well');
    await until(() => t.got.bob.length === 1);
    expect(await lock(t.alice, 'gm', true)).toMatchObject({ ok: true });
    await until(() => t.got.alice.some((e) => e.name === 'layer.updated'));
    await quiet();
    for (const who of MEMBERS)
      expect(
        t.got[who].some((e) => e.name === 'layer.updated'),
        who,
      ).toBe(false);
    expect(await createObject(t.alice, pin('secret'), { layer: 'gm' })).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' },
    });
    expect(
      await command(
        t.alice,
        A(),
        'object.update',
        { objectId: well, changes: { layer: 'gm' } },
        '0',
      ),
    ).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' },
    });
    expect(await lock(t.alice, 'objects', true)).toMatchObject({ ok: true });
    expect(await command(t.alice, A(), 'object.delete', { objectId: well })).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' },
    });
  });

  it('a hidden token on a locked layer still answers NOT_FOUND to a player (no existence leak)', async () => {
    const t = await table();
    await command(t.alice, A(), 'token.create', {
      sceneId: cave,
      label: 'Lurker',
      position: { x: 6.5, y: 6.5 },
      visibility: 'dm',
    });
    const lurker = must(
      (
        await h.pool.query<{ id: string }>(
          `SELECT id FROM tokens WHERE campaign_id = $1 AND label = 'Lurker'`,
          [A()],
        )
      ).rows[0],
    ).id;
    await lock(t.alice, 'tokens', true);
    const hidden = await command(
      t.bob,
      A(),
      'token.move',
      { tokenId: lurker, position: { x: 1.5, y: 1.5 } },
      '0',
    );
    const random = await command(
      t.bob,
      A(),
      'token.move',
      { tokenId: randomUUID(), position: { x: 1.5, y: 1.5 } },
      '0',
    );
    expect(hidden).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect({ ...hidden, commandId: 'x' }).toEqual({ ...random, commandId: 'x' });
  });

  it('players and spectators cannot lock layers', async () => {
    const t = await table();
    for (const who of ['bob', 'drew', 'carmen'] as IdentityName[]) {
      expect(await lock(t[who as 'bob'], 'tokens', true), who).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    expect(
      await ask(t.bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: cave }),
    ).toMatchObject({ ok: true });
  });
});

describe('drawings on the map (owner request 2026-12-19)', () => {
  const line = (points: [number, number][], box = { x: 2, y: 2, width: 2, height: 2 }) => ({
    sceneId: cave,
    transform: box,
    object: { kind: 'drawing', properties: { color: '#ef5350', width: 0.2, points } },
  });

  it('the DM draws a line every player sees; members cannot draw or rub it out', async () => {
    const t = await table();
    expect(
      await command(
        t.alice,
        A(),
        'object.create',
        line([
          [1.2, 1.2],
          [2.5, 2.8],
        ]),
      ),
    ).toMatchObject({ ok: true });
    const id = must(
      (
        await h.pool.query<{ id: string }>(
          `SELECT id FROM scene_objects WHERE campaign_id = $1 AND kind = 'drawing'`,
          [A()],
        )
      ).rows[0],
    ).id;
    for (const who of MEMBERS) {
      const snap = MemberSnapshot.parse(
        SnapshotResponse.parse(
          (await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/snapshot`)).json(),
        ).data,
      );
      expect(
        snap.objects.map((o) => o.kind),
        who,
      ).toEqual(['drawing']);
      expect(
        await command(
          t[who],
          A(),
          'object.create',
          line([
            [1.2, 1.2],
            [2.5, 2.8],
          ]),
        ),
        who,
      ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await command(t[who], A(), 'object.delete', { objectId: id }), who).toMatchObject({
        ok: false,
      });
    }
    expect(await command(t.alice, A(), 'object.delete', { objectId: id })).toMatchObject({
      ok: true,
    });
  });

  it('refuses a line with points outside its own box (so none can leave the map)', async () => {
    const t = await table();
    // The box is on the map, but one point is far off it.
    expect(
      await command(
        t.alice,
        A(),
        'object.create',
        line([
          [1.2, 1.2],
          [40, 40],
        ]),
      ),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    // A single point is not a line: refused before it reaches the database.
    expect(await command(t.alice, A(), 'object.create', line([[1.2, 1.2]]))).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });
});
