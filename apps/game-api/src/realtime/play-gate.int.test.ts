/**
 * T2.15 — the Socket.IO play gate over real sockets + PostgreSQL. A player without an
 * eligible character cannot join, view scenes or send commands; losing eligibility while
 * connected (a new selection, a revoked or expired waiver, a status change) removes them
 * from the campaign rooms — immediately for known events, within the recheck interval for
 * the rest. The DM, co-DMs and spectators are never gated.
 */
import { randomUUID } from 'node:crypto';
import { SnapshotAck } from '@vtt/shared';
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
  type Inbox,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
const pid = (who: IdentityName) => w.people[who].profileId;
let cave = '';

const tryJoin = async (s: Socket) =>
  SnapshotAck.parse(await ask(s, 'campaign.join', { protocolVersion: 1, campaignId: A() }));
const evicted = (box: Inbox) =>
  box.some(
    (m) =>
      m.name === 'campaign.access_changed' &&
      (m.data as { reason: string }).reason === 'play_eligibility',
  );
async function pc(status: string, select = true): Promise<string> {
  const id = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status) VALUES ($1, $2, 'pc', 'Wren', $3) RETURNING id`,
        [A(), pid('bob'), status],
      )
    ).rows[0],
  ).id;
  if (select) {
    await h.pool.query(
      `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), pid('bob'), id],
    );
  }
  return id;
}
const waiver = async () =>
  must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO character_waivers (campaign_id, profile_id, reason, issued_by_profile_id, expires_at)
         VALUES ($1, $2, 'test', $3, now() + interval '1 day') RETURNING id`,
        [A(), pid('bob'), pid('alice')],
      )
    ).rows[0],
  ).id;

beforeAll(async () => {
  h = await startLiveHarness({ playRecheckMs: 200 });
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key); // the gate ON
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  cave = (r.json() as { data: { id: string } }).data.id;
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

describe('Socket.IO play gate (T2.15)', () => {
  it('a player without an eligible character cannot join and hears nothing; DM, co-DM and spectator can', async () => {
    const bob = await clients.connect('bob');
    const box = inbox(bob);
    expect(await tryJoin(bob)).toMatchObject({ ok: false, error: { code: 'CHARACTER_REQUIRED' } });
    const alice = await clients.connect('alice');
    await join(alice, A());
    expect(
      await command(alice, A(), 'token.create', {
        sceneId: cave,
        label: 'Goblin',
        position: { x: 1.5, y: 1.5 },
      }),
    ).toMatchObject({ ok: true });
    await quiet(200);
    expect(box).toEqual([]); // not subscribed: no events at all
    for (const who of ['carmen', 'drew'] as const) {
      expect((await tryJoin(await clients.connect(who))).ok, who).toBe(true);
    }
  });

  it('eligible → in; commands re-check inside the transaction, so a draft cannot act', async () => {
    const wren = await pc('ready');
    const token = must(
      (
        await h.pool.query<{ id: string }>(
          `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
           SELECT $1, $2, id, $3, 'Wren', 1.5, 1.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
          [A(), cave, wren],
        )
      ).rows[0],
    ).id;
    const bob = await clients.connect('bob');
    expect((await tryJoin(bob)).ok).toBe(true);
    expect(
      await command(bob, A(), 'token.move', { tokenId: token, position: { x: 2.5, y: 1.5 } }, '0'),
    ).toMatchObject({ ok: true });
    await h.pool.query(`UPDATE actors SET creation_status = 'draft' WHERE id = $1`, [wren]);
    const refused = await command(
      bob,
      A(),
      'token.move',
      { tokenId: token, position: { x: 3.5, y: 1.5 } },
      '1',
    );
    expect(refused).toMatchObject({ ok: false, error: { code: 'CHARACTER_REQUIRED' } });
    const x = must(
      (
        await h.pool.query<{ x: string }>(
          `SELECT position_x::text AS x FROM tokens WHERE id = $1`,
          [token],
        )
      ).rows[0],
    ).x;
    expect(Number(x)).toBe(2.5); // nothing committed
  });

  it('choosing an unplayable character evicts at once; re-joining is refused', async () => {
    await pc('ready');
    const draft = await pc('draft', false);
    const bob = await clients.connect('bob');
    const box = inbox(bob);
    await join(bob, A());
    const r = await w.as(h.app, 'bob', 'POST', `/api/campaigns/${A()}/actors/${draft}/select`);
    expect(r.statusCode).toBe(200);
    await until(() => evicted(box));
    expect(await tryJoin(bob)).toMatchObject({ ok: false, error: { code: 'CHARACTER_REQUIRED' } });
  });

  it('revoking a waiver evicts at once', async () => {
    await pc('draft');
    const id = await waiver();
    const bob = await clients.connect('bob');
    const box = inbox(bob);
    await join(bob, A()); // allowed by the waiver
    expect(
      (await w.as(h.app, 'alice', 'DELETE', `/api/campaigns/${A()}/waivers/${id}`)).statusCode,
    ).toBe(204);
    await until(() => evicted(box));
    expect((await tryJoin(bob)).ok).toBe(false);
  });

  it('an expiring waiver (no event of its own) is caught by the periodic recheck', async () => {
    await pc('draft');
    const id = await waiver();
    const bob = await clients.connect('bob');
    const box = inbox(bob);
    await join(bob, A());
    await h.pool.query(
      `UPDATE character_waivers SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 second' WHERE id = $1`,
      [id],
    );
    await until(() => evicted(box), 3_000);
  });

  it('scene.view re-checks too: a player who lost eligibility is refused and evicted', async () => {
    const wren = await pc('ready');
    const bob = await clients.connect('bob');
    const box = inbox(bob);
    await join(bob, A());
    await h.pool.query(`UPDATE actors SET creation_status = 'draft' WHERE id = $1`, [wren]);
    const r = SnapshotAck.parse(
      await ask(bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: cave }),
    );
    expect(r).toMatchObject({ ok: false, error: { code: 'CHARACTER_REQUIRED' } });
    expect(evicted(box)).toBe(true);
  });
});
