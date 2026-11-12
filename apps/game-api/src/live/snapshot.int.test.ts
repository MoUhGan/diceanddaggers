/**
 * T2.31 — `GET /api/campaigns/:id/snapshot` against real PostgreSQL through the full API.
 * Covers API-013 (hidden entries absent, not flagged) and API-014 (same state after a
 * restart), TEST_PLAN T2-07 for the REST path, using the shared secret-canary helper.
 */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { ManagerSnapshot, MemberSnapshot, SnapshotResponse, type Snapshot } from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { loadCampaignAccess } from '../security/campaign-access.js';
import { newTestKey } from '../security/test-tokens.js';
import { buildFullApp } from '../test-support/full-app.js';
import { createCanaries, type Canaries } from '../test-support/secret-canary.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';
import { createSnapshotStore } from './snapshot-store.js';
import { createViewCursorCodec } from './view-cursor.js';

const env = loadEnv(process.env);
const key = newTestKey();
const codec = createViewCursorCodec();
let pool: pg.Pool;
let app: FastifyInstance;
let w: World;
let canary: Canaries;
function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

let fx: Awaited<ReturnType<typeof setup>>;

const A = () => w.campaigns.A.id;
const B = () => w.campaigns.B.id;

const get = (who: IdentityName, q = '', campaign = A(), a = app) =>
  w.as(a, who, 'GET', `/api/campaigns/${campaign}/snapshot${q}`);
const snap = async (who: IdentityName, q = ''): Promise<Snapshot> => {
  const r = await get(who, q);
  expect(r.statusCode, `${who} ${q}`).toBe(200);
  return SnapshotResponse.parse(r.json()).data;
};
const member = async (who: IdentityName, q = '') => MemberSnapshot.parse(await snap(who, q));
const manager = async (who: IdentityName, q = '') => ManagerSnapshot.parse(await snap(who, q));
const stripMeta = (r: LightMyRequestResponse) => {
  const b = r.json() as { meta: { requestId: string } };
  return { ...b, meta: { ...b.meta, requestId: 'x' } };
};

async function newScene(campaignId: string, owner: IdentityName, name: string) {
  const r = await w.as(app, owner, 'POST', `/api/campaigns/${campaignId}/scenes`, {
    body: { name, dimensions: { widthPixels: 1000, heightPixels: 800 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  expect(r.statusCode).toBe(201);
  const id = (r.json() as { data: { id: string } }).data.id;
  const layers = Object.fromEntries(
    (
      await pool.query<{ id: string; layer_key: string }>(
        `SELECT id, layer_key FROM scene_layers WHERE scene_id = $1`,
        [id],
      )
    ).rows.map((l) => [l.layer_key, l.id]),
  ) as Record<'background' | 'objects' | 'tokens' | 'gm', string>;
  return { id, layers };
}

async function token(
  campaignId: string,
  scene: { id: string; layers: Record<string, string> },
  label: string,
  opts: { layer?: string; visibility?: string; actorId?: string; locked?: boolean } = {},
) {
  const r = await pool.query<{ id: string }>(
    `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y, visibility, is_locked)
     VALUES ($1, $2, $3, $4, $5, 2.5, 3.5, $6, $7) RETURNING id`,
    [
      campaignId,
      scene.id,
      scene.layers[opts.layer ?? 'tokens'],
      opts.actorId ?? null,
      label,
      opts.visibility ?? 'party',
      opts.locked ?? false,
    ],
  );
  return r.rows[0]?.id ?? '';
}

const activate = (campaignId: string, sceneId: string | null) =>
  pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    campaignId,
    sceneId,
  ]);

async function setup() {
  canary = createCanaries();
  const cave = await newScene(A(), 'alice', 'Cave Entrance');
  const lair = await newScene(A(), 'alice', canary.text('prepared scene name'));
  canary.id('prepared scene id', lair.id);
  canary.id('gm layer id', cave.layers.gm);
  const bobPc =
    (
      await pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status)
       VALUES ($1, $2, 'pc', 'Sir Clumsy', 'draft') RETURNING id`,
        [A(), w.people.bob.profileId],
      )
    ).rows[0]?.id ?? '';
  canary.id('actor link', bobPc);
  const tokens = {
    bobs: await token(A(), cave, 'Sir Clumsy', { actorId: bobPc }),
    npc: await token(A(), cave, 'Innkeeper'),
    hidden: canary.id(
      'hidden token id',
      await token(A(), cave, canary.text('hidden goblin'), { visibility: 'dm' }),
    ),
    conditional: canary.id(
      'conditional token id',
      await token(A(), cave, canary.text('lurker'), { visibility: 'conditional' }),
    ),
    onGm: canary.id(
      'gm-layer token id',
      await token(A(), cave, canary.text('gm-layer marker'), { layer: 'gm' }),
    ),
    inLair: canary.id('prepared-scene token id', await token(A(), lair, canary.text('lair boss'))),
  };
  await activate(A(), cave.id);
  await pool.query(`UPDATE campaign_state SET state_version = 4242 WHERE campaign_id = $1`, [A()]);

  // Campaign B (Bob owns it): must never appear in A's snapshots.
  const bCanary = createCanaries('BCANARY');
  const bScene = await newScene(B(), 'bob', bCanary.text('campaign B scene'));
  const bToken = await token(B(), bScene, bCanary.text('campaign B token'));
  bCanary.id('B scene', bScene.id);
  bCanary.id('B token', bToken);
  await activate(B(), bScene.id);
  return { cave, lair, bobPc, tokens, bScene, bCanary };
}

beforeAll(async () => {
  await runMigrations({ databaseUrl: env.databaseUrl });
  pool = createDbPool(env.databaseUrl);
  app = await buildFullApp(env, pool, key, { snapshotStore: createSnapshotStore(pool, codec) });
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(pool, key, { requireCharacters: false }); // maps, not the PC gate
  fx = await setup();
});
afterAll(async () => {
  if (w) await w.cleanup();
  await app?.close();
  await pool.end();
});

describe('per-role snapshot (T2.31, API-013, T2-07)', () => {
  it('owner DM: manager view with every token, the gm layer and the raw stateVersion', async () => {
    const r = await get('alice');
    expect(r.headers['cache-control']).toBe('private, no-store');
    const s = ManagerSnapshot.parse(SnapshotResponse.parse(r.json()).data);
    expect(s).toMatchObject({
      campaignId: A(),
      stateVersion: '4242',
      activeSceneId: fx.cave.id,
      viewer: { role: 'dm', canManageScenes: true, canMoveOwnedTokens: true },
    });
    expect(s.scene?.id).toBe(fx.cave.id);
    expect(s.scene?.layers.map((l) => l.key)).toEqual(['background', 'objects', 'tokens', 'gm']);
    expect(s.tokens.map((t) => t.id).sort()).toEqual(
      [
        fx.tokens.bobs,
        fx.tokens.npc,
        fx.tokens.hidden,
        fx.tokens.conditional,
        fx.tokens.onGm,
      ].sort(),
    );
    // Everything planted on the active scene is here (non-vacuous canary check).
    canary.assertPresent(r.body, 'DM snapshot', [
      'gm layer id',
      'actor link',
      'hidden goblin',
      'hidden token id',
      'lurker',
      'conditional token id',
      'gm-layer marker',
      'gm-layer token id',
    ]);
    fx.bCanary.assertAbsent(r.body, 'campaign A DM snapshot');
  });

  it('player, spectator and co-DM without grants: no hidden data, no version, no other scenes', async () => {
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      const r = await get(who);
      expect(r.statusCode, who).toBe(200);
      expect(r.headers['cache-control']).toBe('private, no-store');
      // Bob may see the link to HIS OWN character on his own token (T2.17); nothing else.
      expect(canary.found(r.body), who).toEqual(who === 'bob' ? ['actor link'] : []);
      fx.bCanary.assertAbsent(r.body, `${who} snapshot`);
      expect(r.body, who).not.toContain('4242');
      expect(r.body, who).not.toContain('stateVersion');
      const s = MemberSnapshot.parse(SnapshotResponse.parse(r.json()).data);
      expect(s.scene?.id).toBe(fx.cave.id);
      expect(s.scene?.layers.map((l) => l.key)).toEqual(['background', 'objects', 'tokens']);
      expect(s.tokens.map((t) => t.id).sort()).toEqual([fx.tokens.bobs, fx.tokens.npc].sort());
    }
  });

  it('only Bob controls his PC token and receives its version', async () => {
    const bob = await member('bob');
    expect(bob.viewer).toEqual({
      role: 'player',
      canManageScenes: false,
      canMoveOwnedTokens: true,
      character: null, // Bob has not chosen a character in this fixture
    });
    const mine = bob.tokens.find((t) => t.id === fx.tokens.bobs);
    expect(mine).toMatchObject({ controlledByViewer: true, version: 0, label: 'Sir Clumsy' });
    expect(mine?.position).toEqual({ x: 2.5, y: 3.5 });
    expect(bob.tokens.find((t) => t.id === fx.tokens.npc)).not.toHaveProperty('version');
    for (const who of ['drew', 'carmen'] as const) {
      const s = await member(who);
      expect(
        s.tokens.every((t) => !t.controlledByViewer && t.version === undefined),
        who,
      ).toBe(true);
      expect(s.viewer.canMoveOwnedTokens, who).toBe(false);
    }
    // A locked token is no longer Bob's to move.
    await pool.query(`UPDATE tokens SET is_locked = true WHERE id = $1`, [fx.tokens.bobs]);
    const locked = (await member('bob')).tokens.find((t) => t.id === fx.tokens.bobs);
    expect(locked?.controlledByViewer).toBe(false);
    expect(locked).not.toHaveProperty('version');
  });

  it('co-DM with scene.manage gets the manager view; losing the grant takes it away', async () => {
    await w.grant('A', 'carmen', ['scene.manage']);
    const s = await manager('carmen');
    expect(s.tokens).toHaveLength(5);
    expect(s.viewer).toMatchObject({ role: 'co_dm', canManageScenes: true });
    await w.grant('A', 'carmen', []);
    canary.assertAbsent((await get('carmen')).body, 'co-DM after the grant was removed');
  });

  it('non-members get 404 (not 403); a former member too', async () => {
    const erin = await get('erin');
    expect(erin.statusCode).toBe(404);
    canary.assertAbsent(erin.body, 'non-member 404');
    await pool.query(
      `UPDATE campaign_members SET is_active = false WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), w.people.drew.profileId],
    );
    expect((await get('drew')).statusCode).toBe(404);
    expect(stripMeta(await get('drew'))).toEqual(stripMeta(erin));
  });
});

describe('choosing a scene (T2.31)', () => {
  it('a member naming the prepared scene gets the same 404 as a scene that does not exist', async () => {
    for (const who of ['bob', 'drew', 'carmen'] as const) {
      const prepared = await get(who, `?sceneId=${fx.lair.id}`);
      const missing = await get(who, `?sceneId=${randomUUID()}`);
      expect(prepared.statusCode, who).toBe(404);
      expect(stripMeta(prepared), who).toEqual(stripMeta(missing));
      canary.assertAbsent(prepared.body, `${who} prepared-scene 404`);
    }
    // Naming the active scene explicitly is fine.
    expect((await member('bob', `?sceneId=${fx.cave.id}`)).scene?.id).toBe(fx.cave.id);
  });

  it('a manager can open a prepared scene; activeSceneId still names the one in play', async () => {
    const s = await manager('alice', `?sceneId=${fx.lair.id}`);
    expect(s.scene?.id).toBe(fx.lair.id);
    expect(s.activeSceneId).toBe(fx.cave.id);
    expect(s.tokens.map((t) => t.id)).toEqual([fx.tokens.inLair]);
  });

  it("another campaign's scene id is 404 even for that campaign's owner", async () => {
    const r = await get('bob', `?sceneId=${fx.bScene.id}`);
    expect(r.statusCode).toBe(404);
    const alice = await get('alice', `?sceneId=${fx.bScene.id}`);
    expect(alice.statusCode).toBe(404);
    fx.bCanary.assertAbsent(alice.body, 'cross-campaign scene request');
  });

  it('rejects unknown or malformed query parameters (no client view overrides)', async () => {
    for (const q of [
      '?role=dm',
      '?view=manager',
      '?includeHidden=true',
      '?sceneId=nope',
      '?sceneId=',
    ]) {
      const r = await get('bob', q);
      expect(r.statusCode, q).toBe(400);
      canary.assertAbsent(r.body, q);
    }
  });

  it('no scene in play: members get an empty view; an archived active scene is hidden too', async () => {
    await activate(A(), null);
    const b = await member('bob');
    expect(b.scene).toBeNull();
    expect(b.tokens).toEqual([]);
    const a = await manager('alice');
    expect(a.scene).toBeNull();
    expect(a.activeSceneId).toBeNull();

    await activate(A(), fx.cave.id);
    await pool.query(`UPDATE scenes SET is_archived = true WHERE id = $1`, [fx.cave.id]);
    const arch = await get('bob');
    expect(MemberSnapshot.parse(SnapshotResponse.parse(arch.json()).data).scene).toBeNull();
    expect(arch.body).not.toContain('Innkeeper');
    expect((await get('bob', `?sceneId=${fx.cave.id}`)).statusCode).toBe(404);
  });
});

describe('view cursor (T2.31, ADR-029)', () => {
  it('is opaque, carries the version for this viewer only, and dies on a role change', async () => {
    const s = await member('bob');
    expect(s.viewCursor).not.toContain('4242');
    const bob = must(await loadCampaignAccess(pool, A(), w.people.bob.profileId));
    expect(codec.open(bob, s.viewCursor)).toEqual({ stateVersion: 4242, sceneId: fx.cave.id });
    const drew = must(await loadCampaignAccess(pool, A(), w.people.drew.profileId));
    expect(codec.open(drew, s.viewCursor)).toBeNull();

    await pool.query(
      `UPDATE campaign_members SET role = 'spectator' WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), w.people.bob.profileId],
    );
    const demoted = must(await loadCampaignAccess(pool, A(), w.people.bob.profileId));
    expect(codec.open(demoted, s.viewCursor)).toBeNull(); // RT-025: full fresh snapshot
    const after = await member('bob');
    expect(after.viewer.canMoveOwnedTokens).toBe(false);
    expect(after.tokens.every((t) => !t.controlledByViewer)).toBe(true);
  });
});

describe('consistency and restart (T2.31, API-014)', () => {
  it('each snapshot is one instant: the version and the token rows always agree', async () => {
    // Writer: in ONE transaction move the NPC to column (v mod 10) and bump the version.
    const writes = (async () => {
      for (let i = 0; i < 25; i += 1) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const v = Number(
            (
              await c.query<{ v: string }>(
                `UPDATE campaign_state SET state_version = state_version + 1 WHERE campaign_id = $1 RETURNING state_version::text AS v`,
                [A()],
              )
            ).rows[0]?.v ?? 'NaN',
          );
          await new Promise((r) => setTimeout(r, 2));
          await c.query(`UPDATE tokens SET position_x = $2, version = version + 1 WHERE id = $1`, [
            fx.tokens.npc,
            (v % 10) + 0.5,
          ]);
          await c.query('COMMIT');
        } finally {
          c.release();
        }
      }
    })();
    const reads: ManagerSnapshot[] = [];
    const reader = (async () => {
      for (let i = 0; i < 25; i += 1) reads.push(await manager('alice'));
    })();
    await Promise.all([writes, reader]);
    for (const s of reads) {
      const npc = must(s.tokens.find((t) => t.id === fx.tokens.npc));
      const v = Number(s.stateVersion);
      if (v === 4242) expect(npc.position.x).toBe(2.5);
      else expect(npc.position.x, `version ${v}`).toBe((v % 10) + 0.5);
    }
  });

  it('a fresh API process returns the same state (only the cursor differs)', async () => {
    const before = await manager('alice');
    const bobBefore = await member('bob');
    const app2 = await buildFullApp(env, pool, key); // new process: new cursor key
    try {
      const after = ManagerSnapshot.parse(
        SnapshotResponse.parse((await get('alice', '', A(), app2)).json()).data,
      );
      const bobAfter = MemberSnapshot.parse(
        SnapshotResponse.parse((await get('bob', '', A(), app2)).json()).data,
      );
      expect({ ...after, viewCursor: '' }).toEqual({ ...before, viewCursor: '' });
      expect({ ...bobAfter, viewCursor: '' }).toEqual({ ...bobBefore, viewCursor: '' });
      const bob = must(await loadCampaignAccess(pool, A(), w.people.bob.profileId));
      expect(codec.open(bob, bobAfter.viewCursor)).toBeNull(); // old key → full snapshot
    } finally {
      await app2.close();
    }
  });
});
