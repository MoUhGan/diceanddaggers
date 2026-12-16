/**
 * T2.17 — a player places their chosen character on the scene in play, over real sockets +
 * PostgreSQL with the play gate ON: one token per character per scene (retries and
 * reconnects never duplicate it), only the owner moves it, and nothing private about the
 * character reaches anyone else.
 */
import { randomUUID } from 'node:crypto';
import { GameAck, SnapshotAck, noGrants, type MemberSnapshot } from '@vtt/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  command,
  inbox,
  liveClients,
  must,
  quiet,
  startLiveHarness,
  until,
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
let wren = '';
let canary = createCanaries('PC');

const joinAs = async (who: IdentityName): Promise<{ s: Socket; snap: MemberSnapshot | null }> => {
  const s = await clients.connect(who);
  const ack = SnapshotAck.parse(
    await ask(s, 'campaign.join', { protocolVersion: 1, campaignId: A() }),
  );
  if (!ack.ok) throw new Error(`${who} could not join: ${ack.error.code}`);
  return { s, snap: ack.snapshot.view === 'member' ? ack.snapshot : null };
};
const placeOwn = (s: Socket, commandId = randomUUID(), position?: { x: number; y: number }) =>
  ask(s, 'token.place_own', {
    protocolVersion: 1,
    commandId,
    campaignId: A(),
    payload: position ? { position } : {},
  }).then((r) => GameAck.parse(r));
const tokensOf = async (actorId: string) =>
  (
    await h.pool.query<{ id: string; w: string; label: string }>(
      `SELECT id, width_cells::text AS w, label FROM tokens WHERE campaign_id = $1 AND actor_id = $2`,
      [A(), actorId],
    )
  ).rows.map((r) => ({ ...r, w: Number(r.w) }));
async function pc(who: IdentityName, name: string, status: string, sheet: object = {}) {
  const id = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status, sheet_data, hp_max, hp_current)
         VALUES ($1, $2, 'pc', $3, $4, $5, 31, 27) RETURNING id`,
        [A(), pid(who), name, status, JSON.stringify(sheet)],
      )
    ).rows[0],
  ).id;
  await h.pool.query(
    `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
    [A(), pid(who), id],
  );
  return id;
}

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key); // the gate ON
  canary = createCanaries('PC');
  await h.pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'player', $3)`,
    [A(), pid('erin'), JSON.stringify({ schemaVersion: 1, grants: noGrants() })],
  );
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  cave = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    cave,
  ]);
  // Bob's ready character carries private sheet data (canaries); Erin is another player.
  wren = await pc('bob', 'Wren', 'ready', {
    identity: { classLabel: canary.text('class') },
    profile: { backstory: canary.text('backstory') },
  });
  canary.id('actor id', wren);
  await pc('erin', 'Finch', 'ready');
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('placing my character (T2.17)', () => {
  it('the snapshot names MY character; placing it creates one token at the hero start, labelled with its name', async () => {
    const { s: bob, snap } = await joinAs('bob');
    expect(snap?.viewer.character).toEqual({ id: wren, name: 'Wren' });
    const ack = await placeOwn(bob);
    expect(ack).toMatchObject({ ok: true, wasDuplicate: false });
    const rows = await tokensOf(wren);
    expect(rows).toEqual([{ id: expect.any(String), w: 1, label: 'Wren' }]);
    const pos = must(
      (
        await h.pool.query<{ x: string; y: string }>(
          `SELECT position_x::text AS x, position_y::text AS y FROM tokens WHERE id = $1`,
          [rows[0]?.id],
        )
      ).rows[0],
    );
    // 10×8 cells: the default hero start, on the left side at mid-height (owner request 2026-12-16).
    expect([Number(pos.x), Number(pos.y)]).toEqual([2.5, 4.5]);
  });

  it('never twice: a second click, the same command retried, and a reconnect all leave one token', async () => {
    const { s: bob } = await joinAs('bob');
    const id = randomUUID();
    expect((await placeOwn(bob, id)).ok).toBe(true);
    expect(await placeOwn(bob, id)).toMatchObject({ ok: true, wasDuplicate: true }); // lost-ACK retry
    expect(await placeOwn(bob)).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    bob.disconnect();
    const { s: again, snap } = await joinAs('bob');
    const mine = snap?.tokens.filter((t) => t.actorId === wren) ?? [];
    expect(mine).toHaveLength(1); // the client can tell it is already placed
    expect((await placeOwn(again)).ok).toBe(false);
    // Two tabs racing: still one.
    const tab2 = (await joinAs('bob')).s;
    await h.pool.query(`DELETE FROM tokens WHERE actor_id = $1`, [wren]);
    const raced = await Promise.all([placeOwn(again), placeOwn(tab2)]);
    expect(raced.filter((a) => a.ok)).toHaveLength(1);
    expect(await tokensOf(wren)).toHaveLength(1);
  });

  it('only the owner moves it; the DM and other players get it without private data', async () => {
    const alice = await joinAs('alice');
    const erin = await joinAs('erin');
    const erinBox = inbox(erin.s);
    const { s: bob } = await joinAs('bob');
    expect((await placeOwn(bob)).ok).toBe(true);
    await until(() => erinBox.some((m) => m.name === 'token.created'));
    const token = must((await tokensOf(wren))[0]).id;
    expect(
      await command(
        erin.s,
        A(),
        'token.move',
        { tokenId: token, position: { x: 1.5, y: 1.5 } },
        '0',
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(
      await command(bob, A(), 'token.move', { tokenId: token, position: { x: 1.5, y: 1.5 } }, '0'),
    ).toMatchObject({ ok: true });
    await quiet(200);
    // Erin's live events and fresh snapshot: the token, never Bob's sheet or actor id.
    canary.assertAbsent(erinBox, 'other player live events');
    const erinSnap = (await w.as(h.app, 'erin', 'GET', `/api/campaigns/${A()}/snapshot`)).body;
    canary.assertAbsent(erinSnap, 'other player snapshot');
    expect(erinSnap).toContain('Wren'); // the public label is visible
    // The DM sees which character it is, but token payloads never carry the sheet itself.
    const dmSnap = (await w.as(h.app, 'alice', 'GET', `/api/campaigns/${A()}/snapshot`)).body;
    expect(dmSnap).toContain(wren);
    expect(canary.found(dmSnap)).toEqual(['actor id']);
    void alice;
  });

  it('the gate and roles apply: an unready character, no chosen character, the DM, a spectator', async () => {
    // Erin's character goes back to draft: the gate refuses.
    const erin = await joinAs('erin');
    await h.pool.query(`UPDATE actors SET creation_status = 'draft' WHERE owner_profile_id = $1`, [
      pid('erin'),
    ]);
    expect(await placeOwn(erin.s)).toMatchObject({
      ok: false,
      error: { code: 'CHARACTER_REQUIRED' },
    });
    // Characters not required, but nothing chosen: a plain message, no token.
    await h.pool.query(
      `UPDATE campaigns SET settings = '{"schemaVersion":1,"characters":{"requiredBeforePlay":false}}' WHERE id = $1`,
      [A()],
    );
    await h.pool.query(
      `UPDATE campaign_members SET selected_actor_id = NULL WHERE campaign_id = $1 AND profile_id = $2`,
      [A(), pid('erin')],
    );
    expect(await placeOwn((await joinAs('erin')).s)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    for (const who of ['alice', 'drew'] as const) {
      expect(await placeOwn((await joinAs(who)).s), who).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
  });

  it('size comes from the sheet; no scene in play is refused', async () => {
    await h.pool.query(
      `UPDATE actors SET sheet_data = jsonb_set(sheet_data, '{combat}', '{"size":"large"}') WHERE id = $1`,
      [wren],
    );
    const { s: bob } = await joinAs('bob');
    expect((await placeOwn(bob)).ok).toBe(true);
    expect(must((await tokensOf(wren))[0]).w).toBe(2);
    await h.pool.query(`UPDATE campaign_state SET active_scene_id = NULL WHERE campaign_id = $1`, [
      A(),
    ]);
    await h.pool.query(`DELETE FROM tokens WHERE actor_id = $1`, [wren]);
    expect(await placeOwn(bob)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});
