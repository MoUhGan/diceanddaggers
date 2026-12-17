/**
 * 3D token figures (owner request 2026-12-16), over real sockets + PostgreSQL: a token's
 * figure is saved on the token, everyone who can see the token sees it, players may give
 * only their OWN token a HERO figure, the DM any figure in the library, unknown ids are
 * refused, a hidden token's figure never reaches players, and a player's figure follows
 * their character to the next scene.
 */
import { randomUUID } from 'node:crypto';
import { GameAck, SnapshotAck, noGrants, type MemberSnapshot } from '@vtt/shared';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  command,
  liveClients,
  must,
  startLiveHarness,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
const pid = (who: IdentityName) => w.people[who].profileId;
let cave = '';
let wren = '';
let finch = '';

const joinAs = async (who: IdentityName): Promise<{ s: Socket; snap: MemberSnapshot | null }> => {
  const s = await clients.connect(who);
  const ack = SnapshotAck.parse(
    await ask(s, 'campaign.join', { protocolVersion: 1, campaignId: A() }),
  );
  if (!ack.ok) throw new Error(`${who} could not join: ${ack.error.code}`);
  return { s, snap: ack.snapshot.view === 'member' ? ack.snapshot : null };
};
const placeOwn = (s: Socket) =>
  ask(s, 'token.place_own', {
    protocolVersion: 1,
    commandId: randomUUID(),
    campaignId: A(),
    payload: {},
  }).then((r) => GameAck.parse(r));
const tokenOf = async (actorId: string, sceneId = cave) =>
  must(
    (
      await h.pool.query<{ id: string; version: string; model: string | null }>(
        `SELECT id, version::text, render_settings->>'modelId' AS model
           FROM tokens WHERE campaign_id = $1 AND actor_id = $2 AND scene_id = $3`,
        [A(), actorId, sceneId],
      )
    ).rows[0],
    'token',
  );
const setFigure = async (s: Socket, tokenId: string, modelId: string | null) => {
  const v = must(
    (
      await h.pool.query<{ v: string }>(`SELECT version::text AS v FROM tokens WHERE id = $1`, [
        tokenId,
      ])
    ).rows[0],
  ).v;
  return command(s, A(), 'token.update', { tokenId, changes: { modelId } }, v);
};
const snapshotOf = async (who: IdentityName) =>
  JSON.parse((await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/snapshot`)).body) as {
    data: { tokens: { id: string; modelId?: string | null }[] };
  };
async function pc(who: IdentityName, name: string) {
  const id = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status, hp_max, hp_current)
         VALUES ($1, $2, 'pc', $3, 'ready', 20, 20) RETURNING id`,
        [A(), pid(who), name],
      )
    ).rows[0],
  ).id;
  await h.pool.query(
    `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
    [A(), pid(who), id],
  );
  return id;
}
async function newScene(name: string) {
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name, dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  const id = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    id,
  ]);
  return id;
}

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key);
  await h.pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'player', $3)`,
    [A(), pid('erin'), JSON.stringify({ schemaVersion: 1, grants: noGrants() })],
  );
  cave = await newScene('Cave');
  wren = await pc('bob', 'Wren');
  finch = await pc('erin', 'Finch');
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('3D token figures', () => {
  it('a player gives their own token a hero figure; everyone who sees the token sees it', async () => {
    const { s: bob } = await joinAs('bob');
    expect((await placeOwn(bob)).ok).toBe(true);
    const t = await tokenOf(wren);
    expect(await setFigure(bob, t.id, 'hero-knight')).toMatchObject({ ok: true });
    expect((await tokenOf(wren)).model).toBe('hero-knight');
    for (const who of ['erin', 'alice'] as const) {
      const snap = await snapshotOf(who);
      expect(snap.data.tokens.find((x) => x.id === t.id)?.modelId, who).toBe('hero-knight');
    }
    // Back to a flat token.
    expect(await setFigure(bob, t.id, null)).toMatchObject({ ok: true });
    expect((await tokenOf(wren)).model).toBeNull();
  });

  it('players: hero figures only, own token only; unknown ids are refused for everyone', async () => {
    const { s: bob } = await joinAs('bob');
    const { s: erin } = await joinAs('erin');
    expect((await placeOwn(bob)).ok).toBe(true);
    expect((await placeOwn(erin)).ok).toBe(true);
    const mine = await tokenOf(wren);
    const hers = await tokenOf(finch);
    expect(await setFigure(bob, mine.id, 'boss-dragon')).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(await setFigure(bob, mine.id, 'enemy-orc')).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(await setFigure(bob, hers.id, 'hero-mage')).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(await setFigure(bob, mine.id, 'no-such-figure')).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
    // A figure with a size change is still a DM-only change for a player.
    const v = (await tokenOf(wren)).version;
    expect(
      await command(
        bob,
        A(),
        'token.update',
        { tokenId: mine.id, changes: { modelId: 'hero-mage', size: { width: 2, height: 2 } } },
        v,
      ),
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect((await tokenOf(wren)).model).toBeNull();
    expect((await tokenOf(finch)).model).toBeNull();
    const { s: alice } = await joinAs('alice');
    expect(await setFigure(alice, mine.id, 'not-in-library')).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' },
    });
  });

  it('the DM may give any token any figure; a hidden token’s figure never reaches players', async () => {
    const { s: alice } = await joinAs('alice');
    const created = await command(alice, A(), 'token.create', {
      sceneId: cave,
      label: 'Something big',
      position: { x: 2, y: 2 },
      size: { width: 2, height: 2 },
      visibility: 'dm',
    });
    expect(created).toMatchObject({ ok: true });
    const id = must(
      (
        await h.pool.query<{ id: string }>(
          `SELECT id FROM tokens WHERE campaign_id = $1 AND label = 'Something big'`,
          [A()],
        )
      ).rows[0],
    ).id;
    expect(await setFigure(alice, id, 'boss-dragon')).toMatchObject({ ok: true });
    const dm = await snapshotOf('alice');
    expect(dm.data.tokens.find((x) => x.id === id)?.modelId).toBe('boss-dragon');
    const bobSnap = await snapshotOf('bob');
    expect(bobSnap.data.tokens.some((x) => x.id === id)).toBe(false);
    expect(JSON.stringify(bobSnap)).not.toContain('boss-dragon');
  });

  it('a player’s figure follows their character to the next scene', async () => {
    const { s: bob } = await joinAs('bob');
    expect((await placeOwn(bob)).ok).toBe(true);
    expect(await setFigure(bob, (await tokenOf(wren)).id, 'hero-ranger')).toMatchObject({
      ok: true,
    });
    const keep = await newScene('Keep');
    const again = (await joinAs('bob')).s;
    expect((await placeOwn(again)).ok).toBe(true);
    expect((await tokenOf(wren, keep)).model).toBe('hero-ranger');
    // Erin never chose one: her new token stays flat.
    const erin = (await joinAs('erin')).s;
    expect((await placeOwn(erin)).ok).toBe(true);
    expect((await tokenOf(finch, keep)).model).toBeNull();
  });

  it('monster tokens wear the figure their name suggests; a flat choice sticks; PCs never auto-match', async () => {
    const { s: alice } = await joinAs('alice');
    expect(
      await command(alice, A(), 'token.create', {
        sceneId: cave,
        label: 'Goblin 2',
        position: { x: 3, y: 3 },
        size: { width: 1, height: 1 },
        visibility: 'party',
      }),
    ).toMatchObject({ ok: true });
    const goblin = must(
      (
        await h.pool.query<{ id: string }>(
          `SELECT id FROM tokens WHERE campaign_id = $1 AND label = 'Goblin 2'`,
          [A()],
        )
      ).rows[0],
    ).id;
    // Nothing chosen, nothing stored: the name picks the figure, for the DM and players alike.
    expect((await snapshotOf('alice')).data.tokens.find((x) => x.id === goblin)?.modelId).toBe(
      'enemy-goblin',
    );
    expect((await snapshotOf('bob')).data.tokens.find((x) => x.id === goblin)?.modelId).toBe(
      'enemy-goblin',
    );
    // The DM chooses a flat token: it stays flat.
    expect(await setFigure(alice, goblin, 'none')).toMatchObject({ ok: true });
    expect((await snapshotOf('bob')).data.tokens.find((x) => x.id === goblin)?.modelId).toBeNull();
    // A player's character named like a monster is never matched by name.
    await h.pool.query(`UPDATE actors SET name = 'Skeleton' WHERE id = $1`, [wren]);
    const { s: bob } = await joinAs('bob');
    expect((await placeOwn(bob)).ok).toBe(true);
    const mine = await tokenOf(wren);
    expect(
      (await snapshotOf('erin')).data.tokens.find((x) => x.id === mine.id)?.modelId,
    ).toBeNull();
  });

  it('a hero wears their class figure; heroes line up at the hero start the DM sets', async () => {
    await h.pool.query(
      `UPDATE actors SET sheet_data = '{"identity":{"classLabel":"Barbarian"}}' WHERE id = $1`,
      [wren],
    );
    // Default hero start: the left side, mid-height (Cave is 10 × 8 cells).
    const { s: bob } = await joinAs('bob');
    expect((await placeOwn(bob)).ok).toBe(true);
    const mine = await tokenOf(wren);
    const at = async (id: string) => {
      const r = must(
        (
          await h.pool.query<{ x: string; y: string }>(
            `SELECT position_x::text AS x, position_y::text AS y FROM tokens WHERE id = $1`,
            [id],
          )
        ).rows[0],
      );
      return { x: Number(r.x), y: Number(r.y) };
    };
    expect(await at(mine.id)).toEqual({ x: 2.5, y: 4.5 });
    expect((await snapshotOf('erin')).data.tokens.find((x) => x.id === mine.id)?.modelId).toBe(
      'hero-barbarian',
    );

    // The DM moves the hero start to the top-left corner; a player cannot.
    const scene = async (who: IdentityName) =>
      (await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/scenes/${cave}`)).json() as {
        data: { version: number; starts?: unknown };
      };
    const setStarts = (who: IdentityName, version: number, starts: object) =>
      w.as(h.app, who, 'PATCH', `/api/campaigns/${A()}/scenes/${cave}`, {
        body: { starts },
        headers: { 'if-match': `"${version}"` },
      });
    const v = (await scene('alice')).data.version;
    expect((await setStarts('erin', v, { heroes: { x: 0.5, y: 0.5 } })).statusCode).toBe(403);
    const ok = await setStarts('alice', v, { heroes: { x: 0.5, y: 0.5 } });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { data: { starts: unknown } }).data.starts).toEqual({
      heroes: { x: 0.5, y: 0.5 },
      enemies: null,
    });
    // Players never get the spots, in the scene list or the table snapshot.
    expect((await scene('bob')).data.starts).toBeUndefined();
    expect(JSON.stringify(await snapshotOf('bob'))).not.toContain('starts');
    expect(JSON.stringify(await snapshotOf('alice'))).toContain('"starts"');

    // Erin places next: beside the spot on the same row, not on top of anything.
    const { s: erin } = await joinAs('erin');
    expect((await placeOwn(erin)).ok).toBe(true);
    expect(await at((await tokenOf(finch)).id)).toEqual({ x: 0.5, y: 0.5 });
    await h.pool.query(`DELETE FROM tokens WHERE actor_id = $1`, [wren]);
    const again = (await joinAs('bob')).s;
    expect((await placeOwn(again)).ok).toBe(true);
    expect(await at((await tokenOf(wren)).id)).toEqual({ x: 1.5, y: 0.5 });

    // Clearing the spot goes back to the default.
    const v2 = (await scene('alice')).data.version;
    expect((await setStarts('alice', v2, { heroes: null })).statusCode).toBe(200);
    expect((await scene('alice')).data.starts).toEqual({ heroes: null, enemies: null });
  });
});
