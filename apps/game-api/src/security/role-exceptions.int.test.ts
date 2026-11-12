/**
 * T2.16 — safe exceptions to the play gate, over real sockets + PostgreSQL with the gate ON.
 *
 * - The DM, a co-DM and a spectator play without any character…
 * - …but their own role limits still hold (a plain co-DM cannot create tokens or switch
 *   scenes; a spectator cannot act at all).
 * - A player let in by a DM waiver is a PLAYER: member views only, no DM-only data
 *   (canary-checked), no other player's or NPC tokens, no DM powers.
 */
import { randomUUID } from 'node:crypto';
import { CharacterReadinessResponse, SnapshotAck, noGrants } from '@vtt/shared';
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
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createCanaries } from '../test-support/secret-canary.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
const pid = (who: IdentityName) => w.people[who].profileId;
let cave = '';
let bobsToken = '';
let erinsToken = '';
let npcToken = '';
let canary = createCanaries('ROLE');

const insert = async (sql: string, args: unknown[]) =>
  must((await h.pool.query<{ id: string }>(sql, args)).rows[0]).id;
const pcFor = (who: IdentityName, status: string) =>
  insert(
    `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', $3, $4) RETURNING id`,
    [A(), pid(who), `${who} PC`, status],
  );
const tokenFor = (actorId: string | null, label: string, visibility = 'party') =>
  insert(
    `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y, visibility)
     SELECT $1, $2, id, $3, $4, 1.5, 1.5, $5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
    [A(), cave, actorId, label, visibility],
  );

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key); // the gate ON
  canary = createCanaries('ROLE');
  // Erin joins campaign A as a second player, with a ready, chosen character.
  await h.pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'player', $3)`,
    [A(), pid('erin'), JSON.stringify({ schemaVersion: 1, grants: noGrants() })],
  );
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 600, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  cave = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    cave,
  ]);
  // Bob plays an unfinished (draft) character, let in only by a DM waiver.
  const bobsPc = await pcFor('bob', 'draft');
  const erinsPc = await pcFor('erin', 'ready');
  for (const [who, id] of [
    ['bob', bobsPc],
    ['erin', erinsPc],
  ] as const) {
    await h.pool.query(
      `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), pid(who), id],
    );
  }
  await h.pool.query(
    `INSERT INTO character_waivers (campaign_id, profile_id, reason, issued_by_profile_id, expires_at)
     VALUES ($1, $2, 'first session', $3, now() + interval '1 day')`,
    [A(), pid('bob'), pid('alice')],
  );
  bobsToken = await tokenFor(bobsPc, 'Bob token');
  erinsToken = await tokenFor(erinsPc, 'Erin token');
  npcToken = await tokenFor(null, 'Innkeeper');
  canary.id('hidden token id', await tokenFor(null, canary.text('hidden ambush'), 'dm'));
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('role exceptions to the play gate (T2.16)', () => {
  it('the DM, a co-DM and a spectator play without any character', async () => {
    const own = await h.pool.query(
      `SELECT 1 FROM actors WHERE campaign_id = $1 AND owner_profile_id = ANY($2)`,
      [A(), [pid('alice'), pid('carmen'), pid('drew')]],
    );
    expect(own.rowCount).toBe(0);
    for (const who of ['alice', 'carmen', 'drew'] as const) {
      expect(
        (await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/snapshot`)).statusCode,
        who,
      ).toBe(200);
      const ack = SnapshotAck.parse(
        await ask(await clients.connect(who), 'campaign.join', {
          protocolVersion: 1,
          campaignId: A(),
        }),
      );
      expect(ack.ok, who).toBe(true);
    }
  });

  it('…but their own role limits still apply', async () => {
    const carmen = await clients.connect('carmen'); // co-DM without grants
    await join(carmen, A());
    for (const [type, payload] of [
      ['token.create', { sceneId: cave, label: 'x', position: { x: 2.5, y: 2.5 } }],
      ['scene.activate', { sceneId: null }],
    ] as const) {
      expect(await command(carmen, A(), type, payload), type).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    const drew = await clients.connect('drew'); // spectator
    await join(drew, A());
    expect(
      await command(
        drew,
        A(),
        'token.move',
        { tokenId: npcToken, position: { x: 2.5, y: 1.5 } },
        '0',
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const create = await w.as(h.app, 'drew', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Spectator PC' },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(create.statusCode).toBe(403);
  });

  it('a waiver admits a player as a player: own token only, no DM powers', async () => {
    const bob = await clients.connect('bob');
    await join(bob, A());
    expect(
      await command(
        bob,
        A(),
        'token.move',
        { tokenId: bobsToken, position: { x: 2.5, y: 1.5 } },
        '0',
      ),
    ).toMatchObject({ ok: true });
    for (const [label, type, payload, v] of [
      [
        'another player’s token',
        'token.move',
        { tokenId: erinsToken, position: { x: 3.5, y: 1.5 } },
        '0',
      ],
      ['an NPC token', 'token.move', { tokenId: npcToken, position: { x: 3.5, y: 2.5 } }, '0'],
      [
        'create a token',
        'token.create',
        { sceneId: cave, label: 'y', position: { x: 4.5, y: 2.5 } },
        undefined,
      ],
      ['switch the scene', 'scene.activate', { sceneId: null }, undefined],
      [
        'lock a layer',
        'layer.update',
        { sceneId: cave, layer: 'objects', isLocked: true },
        undefined,
      ],
    ] as const) {
      const ack = await command(bob, A(), type, payload, v);
      expect(ack.ok, label).toBe(false);
    }
    // No DM-only routes either.
    for (const [method, path, body] of [
      ['GET', '/waivers', undefined],
      [
        'POST',
        '/waivers',
        {
          profileId: pid('bob'),
          reason: 'me',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    ] as const) {
      const r = await w.as(
        h.app,
        'bob',
        method,
        `/api/campaigns/${A()}${path}`,
        body ? { body } : {},
      );
      expect(r.statusCode, `${method} ${path}`).toBe(403);
    }
    const readiness = CharacterReadinessResponse.parse(
      (await w.as(h.app, 'bob', 'GET', `/api/campaigns/${A()}/character-readiness`)).json(),
    ).data;
    expect(readiness.view).toBe('member');
    expect(readiness.view === 'member' && readiness.me).toMatchObject({
      eligible: true,
      viaWaiver: true,
    });
  });

  it('a waiver never reveals DM-only content: join, REST snapshot and live events stay clean', async () => {
    const bob = await clients.connect('bob');
    const got = inbox(bob);
    const ack = SnapshotAck.parse(
      await ask(bob, 'campaign.join', { protocolVersion: 1, campaignId: A() }),
    );
    expect(ack.ok && ack.snapshot.view).toBe('member');
    canary.assertAbsent(ack, 'waiver player join');
    const rest = await w.as(h.app, 'bob', 'GET', `/api/campaigns/${A()}/snapshot`);
    canary.assertAbsent(rest.body, 'waiver player REST snapshot');

    // The DM adds more secrets live; the waiver player must not receive them.
    const alice = await clients.connect('alice');
    await join(alice, A());
    const live = canary.text('live hidden token');
    expect(
      await command(alice, A(), 'token.create', {
        sceneId: cave,
        label: live,
        position: { x: 5.5, y: 3.5 },
        visibility: 'dm',
      }),
    ).toMatchObject({ ok: true });
    expect(
      await command(alice, A(), 'object.create', {
        sceneId: cave,
        layer: 'gm',
        transform: { x: 3, y: 3, width: 1, height: 1 },
        object: { kind: 'shape', properties: { label: canary.text('gm trap') } },
      }),
    ).toMatchObject({ ok: true });
    await quiet(300);
    canary.assertAbsent(got, 'waiver player live events');
    // The DM's own view does contain them (the canaries were really planted).
    const dmView = await w.as(h.app, 'alice', 'GET', `/api/campaigns/${A()}/snapshot`);
    canary.assertPresent(dmView.body, 'DM snapshot', [
      'hidden ambush',
      'live hidden token',
      'gm trap',
    ]);
  });
});
