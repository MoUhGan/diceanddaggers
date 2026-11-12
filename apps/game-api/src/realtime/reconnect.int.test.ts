/**
 * T2.36 — reconnects and lost acknowledgements (REALTIME_PROTOCOL.md §9.2, §10; RT-006).
 * Real Socket.IO + PostgreSQL. A command whose answer never arrives is retried with the
 * SAME commandId after reconnecting and applies exactly once; a reconnecting client
 * converges through its fresh projected snapshot, including changes it missed.
 */
import { randomUUID } from 'node:crypto';
import { GameAck, MemberSnapshot, SnapshotAck } from '@vtt/shared';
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
import { createWorld, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
let cave = '';
let bobsToken = '';
let npc = '';

const tokenRow = async (id: string) =>
  must(
    (
      await h.pool.query<{ x: string; version: string }>(
        `SELECT position_x::text AS x, version::text FROM tokens WHERE id = $1`,
        [id],
      )
    ).rows[0],
  );
const count = async (sql: string, args: unknown[]) =>
  Number(must((await h.pool.query<{ n: string }>(sql, args)).rows[0]).n);

/** Wait until the server has durably committed this command (its receipt exists). */
async function committed(commandId: string, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const n = await count(
      `SELECT count(*)::text AS n FROM command_receipts WHERE campaign_id = $1 AND command_id = $2`,
      [A(), commandId],
    );
    if (n === 1) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the server never committed');
}

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false }); // live rooms, not the PC gate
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
  const tok = async (label: string, actor: string | null) =>
    must(
      (
        await h.pool.query<{ id: string }>(
          `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
           SELECT $1, $2, id, $3, $4, 2.5, 3.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
          [A(), cave, actor, label],
        )
      ).rows[0],
    ).id;
  bobsToken = await tok('Sir Clumsy', pc);
  npc = await tok('Innkeeper', null);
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

describe('lost acknowledgement (T2.36, RT-006)', () => {
  it('the answer is lost (committed, then the connection drops); a retry with the SAME commandId applies exactly once', async () => {
    const drew = await clients.connect('drew');
    await join(drew, A());
    const seen = inbox(drew);

    const bob = await clients.connect('bob');
    await join(bob, A());
    const envelope = {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      expectedVersion: '0',
      payload: { tokenId: bobsToken, position: { x: 5.5, y: 3.5 } },
    };
    // The server receives and commits the command; the connection then drops and Bob
    // never uses any answer — from his side the outcome is unknown.
    bob.emit('token.move', envelope, () => undefined);
    await committed(envelope.commandId);
    bob.disconnect();

    // Bob comes back: his fresh snapshot already has the move…
    const bob2 = await clients.connect('bob');
    const rejoined = SnapshotAck.parse(await join(bob2, A()));
    if (!rejoined.ok) throw new Error('rejoin failed');
    expect(
      MemberSnapshot.parse(rejoined.snapshot).tokens.find((t) => t.id === bobsToken),
    ).toMatchObject({
      position: { x: 5.5, y: 3.5 },
      version: 1,
    });
    // …and resending the same command is recognized, not applied again.
    const retry = GameAck.parse(await ask(bob2, 'token.move', envelope));
    expect(retry).toMatchObject({ ok: true, wasDuplicate: true, resourceVersion: '1' });
    expect(await tokenRow(bobsToken)).toEqual({ x: '5.5000', version: '1' });
    expect(
      await count(
        `SELECT count(*)::text AS n FROM game_events WHERE campaign_id = $1 AND event_type = 'token.moved'`,
        [A()],
      ),
    ).toBe(1);
    await quiet();
    expect(seen.filter((e) => e.name === 'token.moved')).toHaveLength(1); // fanned out once
  });

  it('a retry after the token moved on is still answered with the ORIGINAL result, not STALE', async () => {
    const bob = await clients.connect('bob');
    await join(bob, A());
    const envelope = {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      expectedVersion: '0',
      payload: { tokenId: bobsToken, position: { x: 4.5, y: 3.5 } },
    };
    const first = GameAck.parse(await ask(bob, 'token.move', envelope));
    const alice = await clients.connect('alice');
    expect(
      await command(
        alice,
        A(),
        'token.move',
        { tokenId: bobsToken, position: { x: 7.5, y: 1.5 } },
        '1',
      ),
    ).toMatchObject({ ok: true });
    const again = GameAck.parse(await ask(bob, 'token.move', envelope));
    expect(again).toEqual({ ...first, wasDuplicate: true });
    expect(await tokenRow(bobsToken)).toEqual({ x: '7.5000', version: '2' }); // the DM's move stands
  });
});

describe('reconnect converges (T2.36, RT-025)', () => {
  it('changes made while a player was offline arrive in the rejoin snapshot; nothing hidden leaks', async () => {
    const canary = createCanaries();
    const bob = await clients.connect('bob');
    await join(bob, A());
    bob.disconnect();

    const alice = await clients.connect('alice');
    await join(alice, A());
    await command(alice, A(), 'token.move', { tokenId: npc, position: { x: 8.5, y: 6.5 } }, '0');
    await command(alice, A(), 'token.update', { tokenId: npc, changes: { label: 'Barkeep' } }, '1');
    await command(alice, A(), 'token.create', {
      sceneId: cave,
      label: canary.text('hidden while bob was away'),
      position: { x: 1.5, y: 1.5 },
      visibility: 'dm',
    });
    await command(alice, A(), 'object.create', {
      sceneId: cave,
      transform: { x: 3.5, y: 1.5, width: 1, height: 1 },
      object: { kind: 'pin', properties: { label: 'New well' } },
    });

    const back = await clients.connect('bob');
    const ack = SnapshotAck.parse(await join(back, A()));
    if (!ack.ok) throw new Error('rejoin failed');
    const s = MemberSnapshot.parse(ack.snapshot);
    expect(s.tokens.find((t) => t.id === npc)).toMatchObject({
      label: 'Barkeep',
      position: { x: 8.5, y: 6.5 },
    });
    expect(s.tokens).toHaveLength(2);
    expect(s.objects.map((o) => o.kind === 'pin' && o.properties.label)).toEqual(['New well']);
    canary.assertAbsent(ack, 'rejoin snapshot');
  });
});
