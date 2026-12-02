/** The backpack (owner request 2026-11-22): owner or DM only; coins never go negative. */
import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { BackpackResponse, CharacterResponse, LootNoticesResponse } from '@vtt/shared';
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
const url = (id: string) => `/api/campaigns/${A()}/actors/${id}/backpack`;
const get = (who: IdentityName, id: string) => w.as(app, who, 'GET', url(id));
const post = (who: IdentityName, id: string, body: unknown) =>
  w.as(app, who, 'POST', url(id), { body });
const bag = (r: { json(): unknown }) => BackpackResponse.parse(r.json()).data.backpack;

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

describe('backpack', () => {
  it('owner and DM only; items, attunement limit and coins', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Brakka', hpMax: 20, hpCurrent: 20, level: 3 },
      headers: { 'idempotency-key': randomUUID() },
    });
    const d = CharacterResponse.parse(made.json()).data;
    const id = d.view === 'full' ? d.sheet.id : '';

    // A spectator or a co-DM without character rights cannot see it; an outsider neither.
    expect((await get('drew', id)).statusCode).toBe(404);
    expect((await get('carmen', id)).statusCode).toBe(404);
    expect((await post('carmen', id, { op: 'coins', delta: { gp: 5 } })).statusCode).toBe(404);
    expect((await get('erin', id)).statusCode).toBe(404);

    const empty = bag(await get('bob', id));
    expect(empty.items).toEqual([]);
    expect(empty.purse).toEqual({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 });

    // The DM gives gold and a magic item; the kind is guessed when not given.
    expect((await post('alice', id, { op: 'coins', delta: { gp: 50 } })).statusCode).toBe(200);
    const sword = bag(await post('alice', id, { op: 'add', item: { name: '+1 Longsword' } }));
    expect(sword.items[0]).toMatchObject({ name: '+1 Longsword', kind: 'magic', quantity: 1 });

    // Spending more than you have is refused and changes nothing.
    const broke = await post('bob', id, { op: 'coins', delta: { gp: -60 } });
    expect(broke.statusCode).toBe(409);
    expect(bag(await get('bob', id)).purse.gp).toBe(50);
    expect(bag(await post('bob', id, { op: 'coins', delta: { gp: -10, sp: 3 } })).purse).toEqual({
      cp: 0,
      sp: 3,
      ep: 0,
      gp: 40,
      pp: 0,
    });

    // At most three attuned items.
    for (const name of ['Ring of Protection', 'Cloak of Elvenkind', 'Wand of Magic Missiles']) {
      const r = await post('bob', id, { op: 'add', item: { name, attuned: true } });
      expect(r.statusCode).toBe(200);
    }
    const fourth = await post('bob', id, {
      op: 'add',
      item: { name: 'Bag of Holding', attuned: true },
    });
    expect(fourth.statusCode).toBe(409);
    const swordId = sword.items[0]?.id ?? '';
    expect(
      (await post('bob', id, { op: 'update', id: swordId, changes: { attuned: true } })).statusCode,
    ).toBe(409);

    // A magic item (owner request 2026-12-02): its player may equip (and attune) it, nothing
    // else; the DM may change or remove it.
    const equipped = bag(
      await post('bob', id, { op: 'update', id: swordId, changes: { equipped: true } }),
    );
    expect(equipped.items.find((i) => i.id === swordId)?.equipped).toBe(true);
    for (const changes of [{ quantity: 2 }, { name: '+3 Longsword' }, { kind: 'weapon' }]) {
      expect((await post('bob', id, { op: 'update', id: swordId, changes })).statusCode).toBe(403);
    }
    expect((await post('bob', id, { op: 'remove', id: swordId })).statusCode).toBe(403);
    expect(bag(await get('bob', id)).items.find((i) => i.id === swordId)).toMatchObject({
      name: '+1 Longsword',
      quantity: 1,
    });
    const dmEdit = bag(
      await post('alice', id, { op: 'update', id: swordId, changes: { quantity: 2 } }),
    );
    expect(dmEdit.items.find((i) => i.id === swordId)?.quantity).toBe(2);

    // Ordinary gear: the player edits and removes it; another character's item id is not found.
    const rope = bag(await post('bob', id, { op: 'add', item: { name: 'Rope', kind: 'gear' } }));
    const ropeId = rope.items.find((i) => i.name === 'Rope')?.id ?? '';
    expect(
      bag(await post('bob', id, { op: 'update', id: ropeId, changes: { quantity: 3 } })).items.find(
        (i) => i.id === ropeId,
      )?.quantity,
    ).toBe(3);
    expect((await post('bob', id, { op: 'remove', id: randomUUID() })).statusCode).toBe(404);
    expect(
      bag(await post('bob', id, { op: 'remove', id: ropeId })).items.some((i) => i.id === ropeId),
    ).toBe(false);
    const removed = bag(await post('alice', id, { op: 'remove', id: swordId }));
    expect(removed.items.some((i) => i.id === swordId)).toBe(false);
  });

  it('the DM gives an item and coins to several characters; split coins; players cannot', async () => {
    const make = async (name: string) => {
      const r = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
        body: { name, hpMax: 10, hpCurrent: 10, level: 1 },
        headers: { 'idempotency-key': randomUUID() },
      });
      const d = CharacterResponse.parse(r.json()).data;
      return d.view === 'full' ? d.sheet.id : '';
    };
    const one = await make('Wren');
    const two = await make('Tam');
    const loot = (who: IdentityName, body: unknown) =>
      w.as(app, who, 'POST', `/api/campaigns/${A()}/loot`, { body });

    expect((await loot('bob', { actorIds: [one], coins: { gp: 5 } })).statusCode).toBe(403);
    expect((await loot('alice', { actorIds: [one] })).statusCode).toBe(422);
    // A character from another campaign: refused, and nobody got anything.
    const elsewhere = await w.as(app, 'erin', 'POST', `/api/campaigns/${w.campaigns.B.id}/actors`, {
      body: { name: 'Stranger', hpMax: 10, hpCurrent: 10, level: 1 },
      headers: { 'idempotency-key': randomUUID() },
    });
    const ed = CharacterResponse.parse(elsewhere.json()).data;
    const stranger = ed.view === 'full' ? ed.sheet.id : '';
    expect((await loot('alice', { actorIds: [one, stranger], coins: { gp: 9 } })).statusCode).toBe(
      404,
    );
    expect(bag(await get('bob', one)).purse.gp).toBe(0);

    // 25 GP split two ways: 13 and 12; 3 SP to each; a potion each.
    const r = await loot('alice', {
      actorIds: [one, two],
      item: { name: 'Potion of Healing', quantity: 1 },
      coins: { gp: 25 },
      coinMode: 'split',
    });
    expect(r.statusCode).toBe(200);
    expect((r.json() as { data: { message: string } }).data.message).toContain(
      'Wren gets Potion of Healing and 13 GP',
    );
    await loot('alice', { actorIds: [one, two], coins: { sp: 3 } });
    const a1 = bag(await get('bob', one));
    const a2 = bag(await get('bob', two));
    expect([a1.purse.gp, a1.purse.sp, a2.purse.gp, a2.purse.sp]).toEqual([13, 3, 12, 3]);
    expect(a1.items.map((i) => [i.name, i.kind])).toEqual([['Potion of Healing', 'potion']]);
    expect(a2.items).toHaveLength(1);
  });

  it('a gift pops up for its player only, once, until they press OK', async () => {
    const made = await w.as(app, 'bob', 'POST', `/api/campaigns/${A()}/actors`, {
      body: { name: 'Wren', hpMax: 10, hpCurrent: 10, level: 1 },
      headers: { 'idempotency-key': randomUUID() },
    });
    const d = CharacterResponse.parse(made.json()).data;
    const id = d.view === 'full' ? d.sheet.id : '';
    const notices = async (who: IdentityName) => {
      const r = await w.as(app, who, 'GET', `/api/campaigns/${A()}/loot/notices`);
      return r.statusCode === 200
        ? LootNoticesResponse.parse(r.json()).data
        : (r.statusCode as unknown as never);
    };
    // The player's own changes are not gifts.
    await post('bob', id, { op: 'add', item: { name: 'Rope' } });
    await post('bob', id, { op: 'coins', delta: { gp: 3 } });
    expect(await notices('bob')).toEqual([]);

    // The DM gives (from the Give pop-up, and straight into the backpack); taking coins away is
    // not a gift.
    await w.as(app, 'alice', 'POST', `/api/campaigns/${A()}/loot`, {
      body: { actorIds: [id], item: { name: 'Bag of Holding', quantity: 1 }, coins: { gp: 50 } },
    });
    await post('alice', id, { op: 'add', item: { name: 'Torch', quantity: 2 } });
    await post('alice', id, { op: 'coins', delta: { gp: -1 } });
    const mine = await notices('bob');
    expect(mine.map((n) => [n.characterName, n.text])).toEqual([
      ['Wren', 'Bag of Holding and 50 GP'],
      ['Wren', '2 × Torch'],
    ]);

    // Nobody else sees them: the DM, another member, an outsider (not a member: 404).
    expect(await notices('alice')).toEqual([]);
    expect(await notices('carmen')).toEqual([]);
    expect((await w.as(app, 'erin', 'GET', `/api/campaigns/${A()}/loot/notices`)).statusCode).toBe(
      404,
    );
    // Someone else cannot dismiss them.
    const seen = (who: IdentityName, ids: string[]) =>
      w.as(app, who, 'POST', `/api/campaigns/${A()}/loot/notices/seen`, { body: { ids } });
    expect((await seen('alice', [mine[0]?.id ?? ''])).statusCode).toBe(204);
    expect(await notices('bob')).toHaveLength(2);
    // OK dismisses one.
    expect((await seen('bob', [mine[0]?.id ?? ''])).statusCode).toBe(204);
    expect((await notices('bob')).map((n) => n.text)).toEqual(['2 × Torch']);
  });
});
