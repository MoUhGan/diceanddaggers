/**
 * MVP-4 fog lite over real sockets + PostgreSQL: with fog on, players receive no token whose
 * center is fogged (except their own), not in snapshots, refreshes or move events; revealing
 * an area brings its tokens back; only scene managers may change fog.
 */
import { randomUUID } from 'node:crypto';
import { SnapshotResponse, TokenEvent } from '@vtt/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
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
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
let scene = '';
let ogre = '';
let mine = '';

const labels = async (who: IdentityName) =>
  SnapshotResponse.parse((await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/snapshot`)).json())
    .data.tokens.map((t) => t.label)
    .sort();

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false });
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Mines', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  scene = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    scene,
  ]);
  const pc = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status)
         VALUES ($1, $2, 'pc', 'Wren', 'ready') RETURNING id`,
        [A(), w.people.bob.profileId],
      )
    ).rows[0],
  ).id;
  const ids = await h.pool.query<{ id: string; label: string }>(
    `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
     SELECT $1::uuid, $2::uuid, id, $3::uuid, 'Wren', 1.5, 1.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens'
     UNION ALL
     SELECT $1::uuid, $2::uuid, id, NULL::uuid, 'Ogre', 6.5, 4.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens'
     RETURNING id, label`,
    [A(), scene, pc],
  );
  ogre = must(ids.rows.find((x) => x.label === 'Ogre')).id;
  mine = must(ids.rows.find((x) => x.label === 'Wren')).id;
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('fog lite (MVP-4)', () => {
  it('fogged tokens never reach players; revealing brings them back; DM sees all', async () => {
    const alice = await clients.connect('alice');
    await join(alice, A());
    const bob = await clients.connect('bob');
    await join(bob, A());
    const drew = await clients.connect('drew');
    await join(drew, A());
    const bobGot = inbox(bob);
    const drewGot = inbox(drew);
    const fog = (change: unknown, s = alice) =>
      command(s, A(), 'fog.update', { sceneId: scene, change });

    expect(await fog({ op: 'enable', enabled: true }, bob)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect((await fog({ op: 'enable', enabled: true })).ok).toBe(true);
    // A fresh, filtered view arrives; the ogre is gone, bob keeps his own token.
    await until(() => bobGot.some((e) => e.name === 'fog.refreshed'));
    expect(await labels('bob')).toEqual(['Wren']);
    expect(await labels('drew')).toEqual([]);
    expect(await labels('alice')).toEqual(['Ogre', 'Wren']);

    // The DM moves the ogre under the fog: players hear nothing about it.
    await command(alice, A(), 'token.move', { tokenId: ogre, position: { x: 7.5, y: 4.5 } }, '0');
    await quiet();
    expect(JSON.stringify(bobGot) + JSON.stringify(drewGot)).not.toContain(ogre);

    // Reveal the area around the ogre: it appears for everyone.
    expect((await fog({ op: 'reveal', x: 6, y: 3, w: 3, h: 3 })).ok).toBe(true);
    await until(() => bobGot.filter((e) => e.name === 'fog.refreshed').length === 2);
    expect(await labels('drew')).toEqual(['Ogre']);
    // Moving it back into the dark removes it for players, live.
    await command(alice, A(), 'token.move', { tokenId: ogre, position: { x: 1.5, y: 6.5 } }, '1');
    await until(() => bobGot.some((e) => e.name === 'token.deleted'));
    expect(await labels('bob')).toEqual(['Wren']);
    // Bob can still move his own token while it is fogged, and only he sees it.
    const moved = await command(
      bob,
      A(),
      'token.move',
      { tokenId: mine, position: { x: 2.5, y: 1.5 } },
      '0',
    );
    expect(moved.ok).toBe(true);
    await quiet();
    expect(
      drewGot
        .filter((e) => e.name.startsWith('token.'))
        .map((e) => TokenEvent.safeParse(e.data).data?.token.id),
    ).not.toContain(mine);

    expect((await fog({ op: 'enable', enabled: false })).ok).toBe(true);
    await until(() => drewGot.filter((e) => e.name === 'fog.refreshed').length === 3);
    expect(await labels('drew')).toEqual(['Ogre', 'Wren']);
  });

  it('a painted stroke reveals and hides cells, merged into few areas; players cannot paint', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const fog = (sock: typeof dm, change: unknown) =>
      command(sock, A(), 'fog.update', { sceneId: scene, change });
    await fog(dm, { op: 'enable', enabled: true });
    expect(await labels('bob')).toEqual(['Wren']);
    const stroke = (mode: string) => ({
      op: 'paint',
      mode,
      rects: [
        { x: 5, y: 3, w: 2, h: 2 },
        { x: 6, y: 3, w: 2, h: 2 },
      ],
    });
    expect(await fog(bob, stroke('reveal'))).toMatchObject({ ok: false });
    expect((await fog(dm, stroke('reveal'))).ok).toBe(true);
    expect(await labels('bob')).toEqual(['Ogre', 'Wren']);
    const rows = await h.pool.query<{ n: number }>(
      'SELECT jsonb_array_length(fog_reveals) AS n FROM scenes WHERE id = $1',
      [scene],
    );
    expect(rows.rows[0]?.n).toBe(1);
    expect((await fog(dm, stroke('hide'))).ok).toBe(true);
    expect(await labels('bob')).toEqual(['Wren']);
  });
});
