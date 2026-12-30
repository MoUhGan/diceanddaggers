/**
 * MVP-3 combat lite over real sockets + PostgreSQL: what each viewer sees, a PC's HP lives on
 * the character, players may only touch their own character, and turns cannot be skipped.
 */
import { randomUUID } from 'node:crypto';
import { CombatResponse, CombatUpdatedEvent, type CombatView } from '@vtt/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  command,
  inbox,
  join,
  liveClients,
  must,
  startLiveHarness,
  until,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createWorld, type IdentityName, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
let pc = '';

const view = async (who: IdentityName) =>
  CombatResponse.parse((await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/combat`)).json()).data;
const latest = (got: ReturnType<typeof inbox>): CombatView | null | undefined => {
  const e = got.filter((x) => x.name === 'combat.updated').at(-1);
  return e ? CombatUpdatedEvent.parse(e.data).combat : undefined;
};

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false });
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Crypt', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  const scene = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    scene,
  ]);
  pc = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status, hp_max, hp_current)
         VALUES ($1, $2, 'pc', 'Wren', 'ready', 20, 20) RETURNING id`,
        [A(), w.people.bob.profileId],
      )
    ).rows[0],
  ).id;
  await h.pool.query(
    `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y, visibility)
     SELECT $1::uuid, $2::uuid, id, $3::uuid, 'Wren', 1.5, 1.5, 'party' FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens'
     UNION ALL
     SELECT $1::uuid, $2::uuid, id, NULL::uuid, 'Lurking ghoul', 3.5, 3.5, 'dm' FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens'`,
    [A(), scene, pc],
  );
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('combat lite (MVP-3)', () => {
  it('start from the scene, private parts stay private, HP on the character, turns in order', async () => {
    const s = {} as Record<'alice' | 'bob' | 'drew', Awaited<ReturnType<typeof clients.connect>>>;
    const got = {} as Record<'alice' | 'bob' | 'drew', ReturnType<typeof inbox>>;
    for (const p of ['alice', 'bob', 'drew'] as const) {
      s[p] = await clients.connect(p);
      await join(s[p], A());
      got[p] = inbox(s[p]);
    }
    const act = (p: 'alice' | 'bob' | 'drew', payload: unknown, v?: string) =>
      command(s[p], A(), 'combat.act', payload, v);

    expect(await act('bob', { action: 'start' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect((await act('alice', { action: 'start' })).ok).toBe(true);
    const dm = must(await view('alice'));
    const ghoul = must(dm.combatants.find((c) => c.name === 'Lurking ghoul'));
    const wren = must(dm.combatants.find((c) => c.name === 'Wren'));
    expect(ghoul).toMatchObject({ isHidden: true });

    await act('alice', {
      action: 'update',
      combatantId: ghoul.id,
      hpMax: 30,
      initiative: 15,
      notes: 'flees at 5 HP',
    });
    await act('alice', {
      action: 'add',
      confirmed: true,
      name: 'Goblin',
      hpMax: 7,
      initiative: 12,
    });
    expect((await act('bob', { action: 'update', combatantId: wren.id, initiative: 14 })).ok).toBe(
      true,
    );
    expect(
      await act('bob', { action: 'update', combatantId: wren.id, conditions: ['hasted'] }),
    ).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });

    // Players and spectators: no ghoul, no notes; exact HP only for their own character.
    const bob = must(await view('bob'));
    expect(bob.combatants.map((c) => c.name)).toEqual(['Wren', 'Goblin']);
    expect(JSON.stringify(bob)).not.toMatch(/ghoul|flees|isHidden|notes/i);
    expect(bob.combatants[0]).toMatchObject({ isMine: true, hp: { current: 20, max: 20 } });
    expect(bob.combatants[1]).toMatchObject({ hp: null, health: 'healthy' });
    const goblin = must(bob.combatants[1]).id;
    expect(await act('bob', { action: 'hp', combatantId: goblin, delta: -3 })).toMatchObject({
      ok: false,
    });
    expect(await act('bob', { action: 'hp', combatantId: ghoul.id, delta: -3 })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });

    // Damage to Wren lands on the character sheet.
    expect((await act('alice', { action: 'hp', combatantId: wren.id, delta: -12 })).ok).toBe(true);
    const hp = await h.pool.query<{ hp_current: number }>(
      `SELECT hp_current FROM actors WHERE id = $1`,
      [pc],
    );
    expect(hp.rows[0]?.hp_current).toBe(8);
    await until(() => latest(got.drew)?.combatants[0]?.health === 'wounded');
    expect(JSON.stringify(got.drew)).not.toMatch(/ghoul|flees/i);

    // Turns: ghoul (15, hidden) → Wren (14) → Goblin (12); two clicks on one version move once.
    let v = String(must(await view('alice')).version);
    expect((await act('alice', { action: 'turn', direction: 'next' }, v)).ok).toBe(true);
    expect(must(await view('bob')).activeCombatantId).toBeNull(); // the hidden ghoul acts
    expect(await act('alice', { action: 'turn', direction: 'next' }, v)).toMatchObject({
      ok: false,
      error: { code: 'STALE_VERSION' },
    });
    v = String(must(await view('alice')).version);
    await act('alice', { action: 'turn', direction: 'next' }, v);
    expect(must(await view('bob')).activeCombatantId).toBe(wren.id);
    // Now the fight is on: joining it needs the DM's confirmation.
    expect(await act('alice', { action: 'add', name: 'Wolf 0', hpMax: 11 })).toMatchObject({
      ok: false,
    });
    v = String(must(await view('bob')).version);
    expect((await act('bob', { action: 'turn', direction: 'next' }, v)).ok).toBe(true); // end my turn
    expect(must(await view('bob')).activeCombatantId).toBe(goblin);

    expect((await act('alice', { action: 'end' })).ok).toBe(true);
    expect(await view('bob')).toBeNull();
    await until(() => latest(got.bob) === null);
  });

  it('initiative rolled on the server: DM for the missing ones, a player only their own', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const dmGot = inbox(dm);
    const bobGot = inbox(bob);
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    // While the fight is still being set up, adding needs no confirmation (2026-11-30).
    expect((await act(dm, { action: 'add', name: 'Wolf 1', hpMax: 11 })).ok).toBe(true);
    // A player can only roll their own.
    expect(await act(bob, { action: 'rollInitiative', scope: 'all' })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    // The DM rolls for monsters only, never a player's character (owner request 2026-11-30):
    // the Wolf gets d20 + 2 (SRD Dex 15), Wren stays for Bob to roll.
    expect((await act(dm, { action: 'rollInitiative', scope: 'missing' })).ok).toBe(true);
    let c = await view('alice');
    expect(c?.combatants.find((x) => x.name === 'Wren')?.initiative).toBeNull();
    const wolf = c?.combatants.find((x) => x.name === 'Wolf 1')?.initiative ?? 0;
    expect(wolf).toBeGreaterThanOrEqual(3);
    expect(wolf).toBeLessThanOrEqual(22);
    // The bulk roll's dice, one per monster, go only to the DM: the hidden ghoul's roll must
    // not reach a player.
    const thrown = (got: ReturnType<typeof inbox>) =>
      got
        .filter((x) => x.name === 'combat.updated')
        .map((x) => CombatUpdatedEvent.parse(x.data).initiativeThrow)
        .find(Boolean);
    await until(() => !!thrown(dmGot));
    const dice = must(thrown(dmGot));
    expect(dice.map((x) => x.name)).toContain('Wolf 1');
    expect(dice.map((x) => x.name)).not.toContain('Wren');
    for (const x of dice) {
      expect(x.d20).toBeGreaterThanOrEqual(1);
      expect(x.total).toBe(x.d20 + x.bonus);
    }
    expect(thrown(bobGot)).toBeUndefined();
    // Not even a reroll of everyone touches Wren; 'party' is refused outright.
    expect((await act(dm, { action: 'rollInitiative', scope: 'all' })).ok).toBe(true);
    expect(await act(dm, { action: 'rollInitiative', scope: 'party' })).toMatchObject({
      ok: false,
    });
    c = await view('alice');
    expect(c?.combatants.find((x) => x.name === 'Wren')?.initiative).toBeNull();

    expect((await act(bob, { action: 'rollInitiative', scope: 'mine' })).ok).toBe(true);
    c = await view('alice');
    const wren = c?.combatants.find((x) => x.name === 'Wren');
    expect(wren?.initiative).toBeGreaterThanOrEqual(1);
    expect(wren?.initiative).toBeLessThanOrEqual(20);
    expect(c?.combatants.every((x) => x.initiative !== null)).toBe(true);

    // Own physical dice (owner request 2026-11-23): the player types the d20 face and the
    // server adds the same bonus; only for their own character.
    expect(await act(dm, { action: 'rollInitiative', scope: 'mine', natural: 12 })).toMatchObject({
      ok: false,
    });
    expect((await act(bob, { action: 'rollInitiative', scope: 'mine', natural: 1 })).ok).toBe(true);
    const one = (await view('alice'))?.combatants.find((x) => x.name === 'Wren')?.initiative ?? 0;
    expect((await act(bob, { action: 'rollInitiative', scope: 'mine', natural: 20 })).ok).toBe(
      true,
    );
    const twenty =
      (await view('alice'))?.combatants.find((x) => x.name === 'Wren')?.initiative ?? 0;
    expect(twenty - one).toBe(19);
    expect((await act(bob, { action: 'rollInitiative', scope: 'mine', natural: 21 })).ok).toBe(
      false,
    );

    // A story's invented creature keeps its name and uses its stand-in's stats; a made-up
    // stand-in is ignored. Only the DM sees which stat block it is.
    expect(
      (
        await act(dm, {
          action: 'add',
          confirmed: true,
          name: 'Clockwork Hound 1',
          hpMax: 33,
          statBlock: 'Animated Armor',
        })
      ).ok,
    ).toBe(true);
    expect(
      (await act(dm, { action: 'add', confirmed: true, name: 'Fog Witch', statBlock: 'Nope' })).ok,
    ).toBe(true);
    c = await view('alice');
    expect(c?.combatants.find((x) => x.name === 'Clockwork Hound 1')?.statBlock).toBe(
      'Animated Armor',
    );
    expect(c?.combatants.find((x) => x.name === 'Fog Witch')?.statBlock).toBeNull();
    expect(
      (await view('bob'))?.combatants.find((x) => x.name === 'Clockwork Hound 1')?.statBlock,
    ).toBeNull();
  });

  it("timed conditions count down at the start of the creature's turn and fall off", async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown, v?: string) => command(dm, A(), 'combat.act', payload, v);
    expect((await act({ action: 'start', addSceneTokens: false })).ok).toBe(true);
    expect(
      (await act({ action: 'add', confirmed: true, name: 'Bandit 1', hpMax: 11, initiative: 15 }))
        .ok,
    ).toBe(true);
    expect(
      (await act({ action: 'add', confirmed: true, name: 'Bandit 2', hpMax: 11, initiative: 10 }))
        .ok,
    ).toBe(true);
    let c = await view('alice');
    const b1 = c?.combatants.find((x) => x.name === 'Bandit 1')?.id ?? '';
    expect(
      (
        await act({
          action: 'update',
          combatantId: b1,
          conditions: ['Poisoned', 'Prone'],
          conditionRounds: { Poisoned: 2 },
        })
      ).ok,
    ).toBe(true);
    c = await view('alice');
    expect(c?.combatants.find((x) => x.id === b1)).toMatchObject({
      conditions: ['Poisoned', 'Prone'],
      conditionRounds: { Poisoned: 2 },
    });
    // Bandit 1's turn starts (2 → 1), then Bandit 2's, then Bandit 1's again (1 → gone).
    const next = async () => {
      const v = String((await view('alice'))?.version ?? 0);
      expect((await act({ action: 'turn', direction: 'next' }, v)).ok).toBe(true);
    };
    await next();
    expect((await view('alice'))?.combatants.find((x) => x.id === b1)?.conditionRounds).toEqual({
      Poisoned: 1,
    });
    await next();
    await next();
    c = await view('alice');
    expect(c?.combatants.find((x) => x.id === b1)).toMatchObject({
      conditions: ['Prone'],
      conditionRounds: {},
    });
  });

  it('temporary HP soaks damage first', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: false })).ok).toBe(true);
    expect((await act({ action: 'add', confirmed: true, name: 'Bandit 1', hpMax: 11 })).ok).toBe(
      true,
    );
    const id = (await view('alice'))?.combatants[0]?.id ?? '';
    expect((await act({ action: 'tempHp', combatantId: id, value: 5 })).ok).toBe(true);
    expect((await act({ action: 'hp', combatantId: id, delta: -7 })).ok).toBe(true);
    expect((await view('alice'))?.combatants[0]?.hp).toEqual({ current: 9, max: 11, temp: 0 });
  });

  it('death saves: only at 0 HP, only the owner or DM, healing clears them', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    const wren = (await view('alice'))?.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    expect(await act(bob, { action: 'deathSave', combatantId: wren })).toMatchObject({ ok: false });
    await h.pool.query('UPDATE actors SET hp_current = 0 WHERE id = $1', [pc]);
    expect((await act(bob, { action: 'deathSave', combatantId: wren })).ok).toBe(true);
    // It is a real roll: in the roll log, so everyone sees the dice.
    const logged = await h.pool.query(
      "SELECT 1 FROM dice_rolls WHERE campaign_id = $1 AND reason = 'Wren: Death saving throw'",
      [A()],
    );
    expect(logged.rowCount).toBe(1);
    const saves = (await view('alice'))?.combatants.find((x) => x.id === wren)?.deathSaves;
    // A natural 20 brings them back up (no saves shown); otherwise one save is recorded.
    if (saves) {
      expect((saves?.successes ?? 0) + (saves?.failures ?? 0)).toBeGreaterThanOrEqual(1);
      expect((await act(dm, { action: 'hp', combatantId: wren, delta: 5 })).ok).toBe(true);
    }
    // Healed (or a natural 20): back up, no saves shown.
    expect((await view('alice'))?.combatants.find((x) => x.id === wren)?.deathSaves).toBeNull();
  });

  it('duplicate monsters get letters; a hidden turn keeps the last visible creature active', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown, v?: string) => command(dm, A(), 'combat.act', payload, v);
    expect((await act({ action: 'start', addSceneTokens: false })).ok).toBe(true);
    await act({ action: 'add', confirmed: true, name: 'Goblin', hpMax: 7, initiative: 15 });
    await act({ action: 'add', confirmed: true, name: 'Goblin', hpMax: 7, initiative: 10 });
    await act({
      action: 'add',
      confirmed: true,
      name: 'Shadow',
      hpMax: 9,
      initiative: 12,
      isHidden: true,
    });
    const c = must(await view('alice'));
    expect(c.combatants.map((x) => x.name).sort()).toEqual(['Goblin A', 'Goblin B', 'Shadow']);
    // Goblin A (15) → Shadow (12, hidden): players still see Goblin A as active.
    let v = String(c.version);
    await act({ action: 'turn', direction: 'next' }, v);
    v = String(must(await view('alice')).version);
    await act({ action: 'turn', direction: 'next' }, v);
    const goblinA = c.combatants.find((x) => x.name === 'Goblin A')?.id;
    expect(must(await view('alice')).activeCombatantId).not.toBe(goblinA);
    expect(must(await view('bob')).activeCombatantId).toBe(goblinA);
  });

  it("movement: the DM's creature moves up to its SRD speed on its turn, freely otherwise", async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    const tok = must(
      (
        await h.pool.query<{ id: string }>(
          "SELECT id FROM tokens WHERE campaign_id = $1 AND label = 'Lurking ghoul'",
          [A()],
        )
      ).rows[0],
    ).id;
    // A Ghoul: walking speed 30 ft (6 squares).
    await h.pool.query(
      "UPDATE combatants SET stat_block = 'Ghoul' WHERE token_id = $1 RETURNING id",
      [tok],
    );
    const ghoul = must(await view('alice')).combatants.find((x) => x.tokenId === tok)?.id;
    const version = async () =>
      must(
        (
          await h.pool.query<{ v: string }>('SELECT version::text AS v FROM tokens WHERE id = $1', [
            tok,
          ])
        ).rows[0],
      ).v;
    const move = async (x: number) =>
      command(dm, A(), 'token.move', { tokenId: tok, position: { x, y: 3.5 } }, await version());
    // Not its turn: the DM places it anywhere (9 squares in one go).
    expect((await move(9.5)).ok).toBe(true);
    expect((await move(0.5)).ok).toBe(true);
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), ghoul],
    );
    // Its turn: 4 squares fine, 3 more (7 total) is past 30 ft, Dash makes it fine.
    expect((await move(4.5)).ok).toBe(true);
    expect(await move(7.5)).toMatchObject({ ok: false });
    expect((await act({ action: 'dash', combatantId: ghoul })).ok).toBe(true);
    expect((await move(7.5)).ok).toBe(true);
    const dmSees = must(await view('alice')).combatants.find((x) => x.id === ghoul);
    expect(dmSees?.creatureMovement).toEqual({ usedFt: 35, speedFt: 30, dashed: true });
    // Players never get the DM's creature's movement.
    const bobSees = must(await view('bob')).combatants.find((x) => x.id === ghoul);
    expect(bobSees?.creatureMovement).toBeUndefined();
  });

  it('movement: a player moves on their turn only, up to their speed; Dash doubles it', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    expect(
      (await command(dm, A(), 'combat.act', { action: 'start', addSceneTokens: true })).ok,
    ).toBe(true);
    const tok = must(
      (await h.pool.query<{ id: string }>('SELECT id FROM tokens WHERE actor_id = $1', [pc]))
        .rows[0],
    ).id;
    const version = async () =>
      must(
        (
          await h.pool.query<{ v: string }>('SELECT version::text AS v FROM tokens WHERE id = $1', [
            tok,
          ])
        ).rows[0],
      ).v;
    const move = async (x: number) =>
      command(bob, A(), 'token.move', { tokenId: tok, position: { x, y: 1.5 } }, await version());
    // Not Wren's turn yet.
    expect(await move(3.5)).toMatchObject({ ok: false });
    const wren = must(await view('alice')).combatants.find((x) => x.name === 'Wren')?.id;
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    // Speed 30 ft = 6 squares: 5 squares is fine, 2 more is too far, Dash makes it fine.
    expect((await move(6.5)).ok).toBe(true);
    expect(await move(8.5)).toMatchObject({ ok: false });
    expect((await command(bob, A(), 'combat.act', { action: 'dash', combatantId: wren })).ok).toBe(
      true,
    );
    expect((await move(8.5)).ok).toBe(true);
    expect(must(await view('bob')).combatants.find((x) => x.id === wren)?.movement).toEqual({
      usedFt: 35,
      speedFt: 30,
      dashed: true,
    });
    // The DM moves anyone freely.
    const dmMove = await command(
      dm,
      A(),
      'token.move',
      { tokenId: tok, position: { x: 1.5, y: 6.5 } },
      await version(),
    );
    expect(dmMove.ok).toBe(true);
  });
  it('action limits: one action, bonus and reaction per turn; reactions any time; DM gives back', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act(dm, {
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), gob],
    );
    const spend = (sock: typeof dm, id: string, kind: string) =>
      act(sock, { action: 'spend', combatantId: id, kind });
    // The goblin attacks once (no Multiattack); a second attack is refused.
    expect((await spend(dm, gob, 'attack')).ok).toBe(true);
    expect(await spend(dm, gob, 'attack')).toMatchObject({ ok: false });
    expect((await spend(dm, gob, 'bonus')).ok).toBe(true);
    expect(await spend(dm, gob, 'bonus')).toMatchObject({ ok: false });
    // Not Wren's turn: no action, but a reaction is fine (once).
    expect(await spend(bob, wren, 'action')).toMatchObject({ ok: false });
    expect((await spend(bob, wren, 'reaction')).ok).toBe(true);
    expect(await spend(bob, wren, 'reaction')).toMatchObject({ ok: false });
    // Players cannot spend someone else's, nor give anything back.
    expect(await spend(bob, gob, 'reaction')).toMatchObject({ ok: false });
    expect(
      await act(bob, { action: 'restore', combatantId: wren, kind: 'reaction' }),
    ).toMatchObject({ ok: false });
    // The DM gives the goblin its action back.
    expect((await act(dm, { action: 'restore', combatantId: gob, kind: 'action' })).ok).toBe(true);
    const e = must(await view('bob')).combatants.find((x) => x.id === gob)?.economy;
    expect(e).toMatchObject({ actionUsed: false, bonusUsed: true, attacksPerAction: 1 });
  });
  it('the turn log records what was spent (rule prompts), class shows to the DM and owner only', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    expect(
      (await command(dm, A(), 'combat.act', { action: 'start', addSceneTokens: true })).ok,
    ).toBe(true);
    const wren = must(await view('alice')).combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    const spend = (kind: string, note: string) =>
      command(bob, A(), 'combat.act', { action: 'spend', combatantId: wren, kind, note });
    expect((await spend('bonus', 'spell:1:Healing Word')).ok).toBe(true);
    expect((await spend('action', 'spell:1:Cure Wounds')).ok).toBe(true);
    const mine = must(await view('bob')).combatants.find((x) => x.id === wren);
    expect(mine?.economy.log.map((x) => x.note)).toEqual([
      'spell:1:Healing Word',
      'spell:1:Cure Wounds',
    ]);
    expect(mine?.pc).toMatchObject({ level: 1 });
    expect(must(await view('drew')).combatants.find((x) => x.id === wren)?.pc).toBeNull();
  });
  it('turn-based rolling: players roll on their turn, when asked, or for a reaction', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    const rollAs = (sock: typeof dm) =>
      command(sock, A(), 'roll.request', {
        expression: '1d20',
        reason: 'test',
        rollMode: 'public',
      });
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act({
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    // Turns not started yet: anyone may roll (initiative and the like).
    expect((await rollAs(bob)).ok).toBe(true);
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), gob],
    );
    // The goblin's turn: Bob waits; the DM always may.
    expect(await rollAs(bob)).toMatchObject({ ok: false });
    expect((await rollAs(dm)).ok).toBe(true);
    // The DM asks Bob for a save: one roll, then waiting again.
    expect(
      (await act({ action: 'requestRoll', combatantId: wren, label: 'Dexterity save' })).ok,
    ).toBe(true);
    expect(must(await view('bob')).combatants.find((x) => x.id === wren)?.rollRequest).toEqual({
      label: 'Dexterity save',
    });
    expect((await rollAs(bob)).ok).toBe(true);
    expect(await rollAs(bob)).toMatchObject({ ok: false });
    expect(must(await view('bob')).combatants.find((x) => x.id === wren)?.rollRequest).toBeNull();
    // A reaction: attack and damage.
    expect(
      (
        await command(bob, A(), 'combat.act', {
          action: 'spend',
          combatantId: wren,
          kind: 'reaction',
        })
      ).ok,
    ).toBe(true);
    expect((await rollAs(bob)).ok).toBe(true);
    expect((await rollAs(bob)).ok).toBe(true);
    expect(await rollAs(bob)).toMatchObject({ ok: false });
    // Wren's turn: free to roll.
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    expect((await rollAs(bob)).ok).toBe(true);
    expect((await rollAs(bob)).ok).toBe(true);
  });
  it('one-click attacks: the server rolls against AC, changes HP, sends the rolls; the DM can undo', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const got = inbox(bob);
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act(dm, {
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), gob],
    );
    const attack = (sock: typeof dm) =>
      act(sock, {
        action: 'resolve',
        attackerId: gob,
        targetIds: [wren],
        use: { kind: 'monster', name: 'Scimitar' },
      });
    // Players cannot act for the DM's goblin.
    expect(await attack(bob)).toMatchObject({ ok: false });
    // Scimitar +4 against AC 10: attack (giving the action back) until it hits.
    let hp = 20;
    for (let i = 0; i < 25 && hp === 20; i++) {
      expect((await attack(dm)).ok).toBe(true);
      hp = must(
        (
          await h.pool.query<{ hp: number }>('SELECT hp_current AS hp FROM actors WHERE id = $1', [
            pc,
          ])
        ).rows[0],
      ).hp;
      await act(dm, { action: 'restore', combatantId: gob, kind: 'action' });
    }
    expect(hp).toBeLessThan(20);
    // The rolls reached the players' screens with the combat.
    await until(() => got.some((e) => e.name === 'roll.recorded'));
    expect(must(await view('alice')).canUndo).toBe(true);
    expect(must(await view('bob')).canUndo).toBe(false);
    // Undo puts the HP back; a player cannot undo.
    expect(await act(bob, { action: 'undo' })).toMatchObject({ ok: false });
    expect((await act(dm, { action: 'undo' })).ok).toBe(true);
    const back = must(
      (
        await h.pool.query<{ hp: number }>('SELECT hp_current AS hp FROM actors WHERE id = $1', [
          pc,
        ])
      ).rows[0],
    ).hp;
    expect(back).toBe(20);
    // Off Wren's turn, Bob cannot attack with Wren (no build here either).
    expect(
      await act(bob, {
        action: 'resolve',
        attackerId: wren,
        targetIds: [gob],
        use: { kind: 'weapon', name: 'Longsword' },
      }),
    ).toMatchObject({ ok: false });
  });
  it('a killing blow on an enemy says who downed whom, on every screen; once only', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    for (const [name, hpMax] of [
      ['Goblin Warrior', 10],
      ['Goblin Boss', 1],
    ] as const) {
      await act({ action: 'add', confirmed: true, name, hpMax, initiative: 20 });
    }
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const boss = c.combatants.find((x) => x.name === 'Goblin Boss')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), gob],
    );
    // Any hit drops the 1-HP boss.
    let hp = 1;
    for (let i = 0; i < 25 && hp > 0; i++) {
      expect(
        (
          await act({
            action: 'resolve',
            attackerId: gob,
            targetIds: [boss],
            use: { kind: 'monster', name: 'Scimitar' },
          })
        ).ok,
      ).toBe(true);
      hp = must(await view('alice')).combatants.find((x) => x.id === boss)?.hp?.current ?? 0;
      await act({ action: 'restore', combatantId: gob, kind: 'action' });
    }
    expect(hp).toBe(0);
    const down = { by: 'Goblin Warrior', with: 'Scimitar', target: 'Goblin Boss' };
    for (const who of ['alice', 'bob'] as const) {
      const lines = must(await view(who)).log.filter((l) => l.down);
      expect(lines).toHaveLength(1);
      expect(lines[0]?.down).toEqual(down);
    }
    // Hitting it again while it is down does not announce it again.
    await act({
      action: 'resolve',
      attackerId: gob,
      targetIds: [boss],
      use: { kind: 'monster', name: 'Scimitar' },
    });
    expect(must(await view('bob')).log.filter((l) => l.down)).toHaveLength(1);
  });
  it('Dodge: spends the action, and attacks against a dodging creature roll at disadvantage', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act(dm, {
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    const setActive = (id: string) =>
      h.pool.query('UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1', [
        A(),
        id,
      ]);
    await setActive(wren);
    expect((await act(bob, { action: 'standard', combatantId: wren, kind: 'dodge' })).ok).toBe(
      true,
    );
    expect(await act(bob, { action: 'standard', combatantId: wren, kind: 'help' })).toMatchObject({
      ok: false,
    });
    const w = must(await view('bob')).combatants.find((x) => x.id === wren);
    expect(w?.conditions).toContain('Dodging');
    expect(w?.economy.actionUsed).toBe(true);
    await setActive(gob);
    expect(
      (
        await act(dm, {
          action: 'resolve',
          attackerId: gob,
          targetIds: [wren],
          use: { kind: 'monster', name: 'Scimitar' },
        })
      ).ok,
    ).toBe(true);
    const r = must(
      (
        await h.pool.query<{ expression: string; reason: string }>(
          "SELECT expression, reason FROM dice_rolls WHERE campaign_id = $1 AND reason LIKE '%attacks Wren%' ORDER BY created_at DESC LIMIT 1",
          [A()],
        )
      ).rows[0],
    );
    expect(r.expression).toContain('2d20kl1');
    expect(r.reason).toContain('disadvantage');
  });
  it('battle log: plain sentences, numbers for the DM only, hidden creatures stay hidden', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act({
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    const swing = () =>
      act({
        action: 'resolve',
        attackerId: gob,
        targetIds: [wren],
        use: { kind: 'monster', name: 'Scimitar' },
      });
    expect((await swing()).ok).toBe(true);
    const dmLine = must(await view('alice')).log[0]?.text ?? '';
    const bobLine = must(await view('bob')).log[0]?.text ?? '';
    expect(bobLine).toMatch(/Goblin Warrior (attacks|hits|lands a critical hit on) Wren/);
    expect(bobLine).not.toMatch(/AC|HP\]/);
    expect(dmLine).toMatch(/vs AC/);
    // A hidden goblin's attack is the DM's secret.
    await h.pool.query('UPDATE combatants SET is_hidden = true WHERE id = $1', [gob]);
    await act({ action: 'restore', combatantId: gob, kind: 'action' });
    const before = must(await view('bob')).log.length;
    expect((await swing()).ok).toBe(true);
    expect(must(await view('bob')).log.length).toBe(before);
    expect(must(await view('alice')).log.length).toBeGreaterThan(before);
  });
  it('bonus actions: Rage takes effect, a Light weapon gets its off-hand attack, Second Wind heals', async () => {
    // Wren becomes a level 1 barbarian with four handaxes (owner request 2026-11-30).
    const build = {
      ruleset: 'srd-5.2.1',
      classId: 'barbarian',
      classSkills: ['perception', 'nature'],
      classEquipment: 'A',
      backgroundId: 'soldier',
      abilityBonus: { mode: 'two-one', plus2: 'str', plus1: 'con' },
      backgroundEquipment: 'A',
      speciesId: 'human',
      size: 'medium',
      speciesSkill: 'survival',
      speciesFeat: 'alert',
      abilityMethod: 'standard',
      baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
      languages: ['Dwarvish', 'Orc'],
    };
    await h.pool.query(
      `UPDATE actors SET sheet_data = jsonb_build_object('build', $2::jsonb) WHERE id = $1`,
      [pc, JSON.stringify(build)],
    );
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act(dm, { action: 'add', name: 'Goblin Warrior', hpMax: 50, initiative: 1 });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    const feature = (f: string) => act(bob, { action: 'feature', combatantId: wren, feature: f });
    // Not a rogue or a fighter: no Cunning Action, no Second Wind.
    expect(await feature('cunning-dash')).toMatchObject({ ok: false });
    // Rage: Raging, the bonus action is spent, one of two uses gone.
    expect((await feature('rage')).ok).toBe(true);
    let me = must(must(await view('bob')).combatants.find((x) => x.id === wren));
    expect(me.conditions).toContain('Raging');
    expect(me.economy.bonusUsed).toBe(true);
    const sheet = await h.pool.query<{
      r: { trackers: { name: string; used: number; max: number }[] };
    }>(`SELECT sheet_data->'resources' AS r FROM actors WHERE id = $1`, [pc]);
    expect(sheet.rows[0]?.r.trackers).toContainEqual({
      name: 'Rage',
      max: 2,
      used: 1,
      reset: 'long',
    });

    // Off-hand: refused before a Light-weapon attack, then allowed (four handaxes).
    await act(dm, { action: 'restore', combatantId: wren, kind: 'bonus' });
    const swing = (offhand: boolean) =>
      act(bob, {
        action: 'resolve',
        attackerId: wren,
        targetIds: [gob],
        use: { kind: 'weapon', name: 'Handaxe', ...(offhand ? { offhand: true } : {}) },
      });
    expect(await swing(true)).toMatchObject({ ok: false });
    expect((await swing(false)).ok).toBe(true);
    expect((await swing(true)).ok).toBe(true);
    me = must(must(await view('bob')).combatants.find((x) => x.id === wren));
    expect(me.economy.bonusUsed).toBe(true);
    expect(me.economy.log.map((x) => x.note)).toContain('Handaxe (off-hand)');
    // Dash now costs the action (it is spent by the attack already).
    expect(await act(bob, { action: 'dash', combatantId: wren })).toMatchObject({ ok: false });

    // Second Wind: a fighter heals 1d10 + level.
    await h.pool.query(
      `UPDATE actors SET hp_current = 1, sheet_data = jsonb_build_object('build', $2::jsonb) WHERE id = $1`,
      [
        pc,
        JSON.stringify({
          ...build,
          classId: 'fighter',
          classSkills: ['perception', 'acrobatics'],
          fightingStyle: 'defense',
        }),
      ],
    );
    await act(dm, { action: 'restore', combatantId: wren, kind: 'bonus' });
    expect((await feature('second-wind')).ok).toBe(true);
    const hp = await h.pool.query<{ hp_current: number }>(
      'SELECT hp_current FROM actors WHERE id = $1',
      [pc],
    );
    expect(hp.rows[0]?.hp_current).toBeGreaterThanOrEqual(3); // 1 + (1d10 + 1)
  });
  it('a hit waits for its damage roll: the player rolls it with its own click', async () => {
    await h.pool.query(
      `UPDATE actors SET sheet_data = jsonb_build_object('build', $2::jsonb) WHERE id = $1`,
      [
        pc,
        JSON.stringify({
          ruleset: 'srd-5.2.1',
          classId: 'barbarian',
          classSkills: ['perception', 'nature'],
          classEquipment: 'A',
          backgroundId: 'soldier',
          abilityBonus: { mode: 'two-one', plus2: 'str', plus1: 'con' },
          backgroundEquipment: 'A',
          speciesId: 'human',
          size: 'medium',
          speciesSkill: 'survival',
          speciesFeat: 'alert',
          abilityMethod: 'standard',
          baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
          languages: ['Dwarvish', 'Orc'],
        }),
      ],
    );
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    const drew = await clients.connect('drew');
    await join(dm, A());
    await join(bob, A());
    await join(drew, A());
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    // Not an SRD creature: AC 10, so +5 hits on 5 or more.
    await act(dm, { action: 'add', name: 'Straw Dummy', hpMax: 200, initiative: 1 });
    const c = must(await view('alice'));
    const dummy = c.combatants.find((x) => x.name === 'Straw Dummy')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    // Nothing held yet: nothing to roll.
    expect(await act(bob, { action: 'damage', combatantId: wren })).toMatchObject({ ok: false });
    let hit = false;
    for (let i = 0; i < 12 && !hit; i++) {
      await act(dm, { action: 'restore', combatantId: wren, kind: 'action' });
      const r = await act(bob, {
        action: 'resolve',
        attackerId: wren,
        targetIds: [dummy],
        use: { kind: 'weapon', name: 'Greataxe' },
        deferDamage: true,
      });
      expect(r.ok).toBe(true);
      const me = must(must(await view('bob')).combatants.find((x) => x.id === wren));
      hit = me.pendingDamage.length > 0;
    }
    expect(hit).toBe(true);
    // The hit did no damage yet; the whole table sees it waiting (owner request 2026-12-01).
    let all = must(await view('alice'));
    expect(all.combatants.find((x) => x.id === dummy)?.hp?.current).toBe(200);
    const held = must(all.combatants.find((x) => x.id === wren)).pendingDamage[0];
    expect(held).toMatchObject({ target: 'Straw Dummy', with: 'Greataxe' });
    expect(held?.dice).toMatch(/^\d+d12\+3$/);
    expect(
      must(must(await view('drew')).combatants.find((x) => x.id === wren)).pendingDamage[0],
    ).toMatchObject({ target: 'Straw Dummy', with: 'Greataxe' });
    // Someone else cannot roll it; the owner can, once.
    expect(await act(drew, { action: 'damage', combatantId: wren })).toMatchObject({ ok: false });
    expect((await act(bob, { action: 'damage', combatantId: wren })).ok).toBe(true);
    all = must(await view('alice'));
    expect(all.combatants.find((x) => x.id === dummy)?.hp?.current).toBeLessThan(200);
    expect(must(all.combatants.find((x) => x.id === wren)).pendingDamage).toEqual([]);
    expect(await act(bob, { action: 'damage', combatantId: wren })).toMatchObject({ ok: false });
  });
  it('opportunity attacks: off-turn, resolved with the reaction, once per round', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act({
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    const oa = () =>
      act({
        action: 'resolve',
        attackerId: gob,
        targetIds: [wren],
        use: { kind: 'monster', name: 'Scimitar' },
        asReaction: true,
      });
    expect((await oa()).ok).toBe(true);
    const e = must(await view('alice')).combatants.find((x) => x.id === gob)?.economy;
    expect(e).toMatchObject({ reactionUsed: true, actionUsed: false });
    expect(await oa()).toMatchObject({ ok: false });
  });
  it('auto-balance scales monster HP to the party; a renamed monster keeps its stat block', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    await h.pool.query("UPDATE tokens SET label = 'Ghoul' WHERE label = 'Lurking ghoul'");
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    // A monster from the map gets its SRD stat block and HP.
    const ghoul = must(await view('alice')).combatants.find((x) => x.name === 'Ghoul');
    expect(ghoul?.statBlock).toBe('Ghoul');
    expect(ghoul?.hp?.max).toBeGreaterThan(0);
    await act({ action: 'remove', combatantId: ghoul?.id });
    await act({
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const gob = async () =>
      must(await view('alice')).combatants.find((x) => x.statBlock === 'Goblin Warrior');
    // Wren is level 1: Moderate budget 75 XP vs the goblin's 50 XP → HP ×1.5.
    expect((await act({ action: 'balance', target: 'moderate' })).ok).toBe(true);
    expect((await gob())?.hp?.max).toBe(15);
    expect(must(await view('alice')).balance?.note).toMatch(/1 player/);
    expect(must(await view('bob')).balance).toBeNull();
    expect((await act({ action: 'balance', target: 'off' })).ok).toBe(true);
    expect((await gob())?.hp?.max).toBe(10);
    // Renamed, it still fights like a goblin.
    const id = (await gob())?.id ?? '';
    expect((await act({ action: 'update', combatantId: id, name: 'Grak the Cruel' })).ok).toBe(
      true,
    );
    const wren = must(await view('alice')).combatants.find((x) => x.name === 'Wren')?.id ?? '';
    expect(
      (
        await act({
          action: 'resolve',
          attackerId: id,
          targetIds: [wren],
          use: { kind: 'monster', name: 'Scimitar' },
        })
      ).ok,
    ).toBe(true);
    expect(must(await view('bob')).combatants.find((x) => x.id === id)?.statBlock).toBeNull();
  });
  it('conditions change the roll: a Restrained target is attacked with advantage; cover adds to AC', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    await act({
      action: 'add',
      confirmed: true,
      name: 'Goblin Warrior',
      hpMax: 10,
      initiative: 20,
    });
    const c = must(await view('alice'));
    const gob = c.combatants.find((x) => x.name === 'Goblin Warrior')?.id ?? '';
    const wren = c.combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await act({ action: 'update', combatantId: wren, conditions: ['Restrained'] });
    expect(
      (
        await act({
          action: 'resolve',
          attackerId: gob,
          targetIds: [wren],
          use: { kind: 'monster', name: 'Scimitar' },
          cover: 'half',
        })
      ).ok,
    ).toBe(true);
    const r = must(
      (
        await h.pool.query<{ expression: string; reason: string }>(
          "SELECT expression, reason FROM dice_rolls WHERE campaign_id = $1 AND reason LIKE '%attacks Wren%' ORDER BY created_at DESC LIMIT 1",
          [A()],
        )
      ).rows[0],
    );
    expect(r.expression).toContain('2d20kh1');
    // Everyone sees the roll's own line, so the Armor Class is only in the DM's log.
    expect(r.reason).not.toMatch(/AC \d/);
    expect(must(await view('alice')).log[0]?.text).toContain('vs AC 12');
    expect(must(await view('alice')).log[0]?.text).toMatch(/advantage: Wren is restrained/);
  });
  it('a stable character stays at 0 HP until the DM revives them with 1 HP', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    expect(
      (await command(dm, A(), 'combat.act', { action: 'start', addSceneTokens: true })).ok,
    ).toBe(true);
    const wren = must(await view('alice')).combatants.find((x) => x.name === 'Wren')?.id ?? '';
    await h.pool.query('UPDATE actors SET hp_current = 0 WHERE id = $1', [pc]);
    await h.pool.query('UPDATE combatants SET death_successes = 3 WHERE id = $1', [wren]);
    const revive = (sock: typeof dm) =>
      command(sock, A(), 'combat.act', { action: 'revive', combatantId: wren });
    expect(await revive(bob)).toMatchObject({ ok: false });
    expect((await revive(dm)).ok).toBe(true);
    const w = must(await view('bob')).combatants.find((x) => x.id === wren);
    expect(w?.hp?.current).toBe(1);
    expect(w?.deathSaves).toBeNull();
    expect(must(await view('bob')).log[0]?.text).toBe('The DM revives Wren with 1 HP.');
  });
  it('a monster without HP gets its SRD HP, so it shows and damage lands', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    expect(
      (await command(dm, A(), 'combat.act', { action: 'start', addSceneTokens: false })).ok,
    ).toBe(true);
    // As older fights stored it: a Bandit with no HP and no stat block.
    await h.pool.query(
      `INSERT INTO combatants (encounter_id, campaign_id, name)
       SELECT id, campaign_id, 'Bandit 2' FROM combat_encounters WHERE campaign_id = $1`,
      [A()],
    );
    const bandit = must(await view('alice')).combatants.find((x) => x.name === 'Bandit 2');
    expect(bandit?.hp?.max).toBeGreaterThan(0);
    expect(bandit?.statBlock).toBe('Bandit');
    const max = bandit?.hp?.max ?? 0;
    expect(
      (await command(dm, A(), 'combat.act', { action: 'hp', combatantId: bandit?.id, delta: -3 }))
        .ok,
    ).toBe(true);
    expect(must(await view('alice')).combatants.find((x) => x.id === bandit?.id)?.hp?.current).toBe(
      max - 3,
    );
  });
});

describe('dying, death and the Memorial (owner request 2026-11-20)', () => {
  const wrenId = async () =>
    must(await view('alice')).combatants.find((x) => x.name === 'Wren')?.id ?? '';
  const memorial = async (who: IdentityName) =>
    w.as(h.app, who, 'GET', `/api/campaigns/${A()}/memorial`);

  it('massive damage kills outright; the dead are not healed, are skipped, and come back by Revive', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown, v?: string) => command(dm, A(), 'combat.act', payload, v);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    const wren = await wrenId();
    // 20 HP: 40 damage leaves 20 over after 0 HP, which is the HP maximum → dead.
    expect((await act({ action: 'hp', combatantId: wren, delta: -40 })).ok).toBe(true);
    const dead = must(await view('bob')).combatants.find((x) => x.id === wren);
    expect(dead?.deathSaves).toMatchObject({ failures: 3 });
    const list = (await memorial('bob')).json() as {
      data: { name: string; cause: string; funnyLine: string }[];
    };
    expect(list.data[0]).toMatchObject({ name: 'Wren', cause: 'massive' });
    expect(list.data[0]?.funnyLine.length).toBeGreaterThan(10);
    // Healing does not bring the dead back.
    expect(await act({ action: 'hp', combatantId: wren, delta: 5 })).toMatchObject({ ok: false });
    // Turns skip the dead.
    const order = must(await view('alice')).combatants;
    for (let k = 0; k < order.length + 1; k++) {
      const v = String(must(await view('alice')).version);
      await act({ action: 'turn', direction: 'next' }, v);
      expect(must(await view('alice')).activeCombatantId).not.toBe(wren);
    }
    // Revive with how: back at 1 HP, the Memorial keeps the death and notes the return.
    expect((await act({ action: 'revive', combatantId: wren, how: 'Revivify' })).ok).toBe(true);
    expect(must(await view('bob')).combatants.find((x) => x.id === wren)?.hp?.current).toBe(1);
    const after = (await memorial('bob')).json() as { data: { revivedHow: string | null }[] };
    expect(after.data[0]?.revivedHow).toBe('Revivify');
  });

  it('house rules: rising DC counts knockdowns; Exhaustion adds a level', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown) => command(dm, A(), 'combat.act', payload);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    const wren = await wrenId();
    expect((await act({ action: 'houseRule', knockdownRule: 'rising_dc' })).ok).toBe(true);
    // Down, up, down again: the second knockdown makes the DC 15.
    await act({ action: 'hp', combatantId: wren, delta: -20 });
    expect(must(await view('bob')).combatants.find((x) => x.id === wren)?.deathSaves?.dc).toBe(10);
    await act({ action: 'hp', combatantId: wren, delta: 5 });
    await act({ action: 'hp', combatantId: wren, delta: -5 });
    const c = must(await view('bob'));
    expect(c.knockdownRule).toBe('rising_dc');
    expect(c.combatants.find((x) => x.id === wren)?.deathSaves?.dc).toBe(15);
    // Exhaustion: the next knockdown adds a level.
    expect((await act({ action: 'houseRule', knockdownRule: 'exhaustion' })).ok).toBe(true);
    await act({ action: 'hp', combatantId: wren, delta: 5 });
    await act({ action: 'hp', combatantId: wren, delta: -5 });
    const conds = must(await view('alice')).combatants.find((x) => x.id === wren)?.conditions;
    expect(conds).toContain('Exhaustion 1');
    // Players cannot change house rules.
    const bob = await clients.connect('bob');
    await join(bob, A());
    expect(
      await command(bob, A(), 'combat.act', { action: 'houseRule', knockdownRule: 'none' }),
    ).toMatchObject({ ok: false });
  });

  it('the Memorial: members read it, only the DM writes last words, outsiders get 404', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    await command(dm, A(), 'combat.act', { action: 'start', addSceneTokens: true });
    const wren = await wrenId();
    await command(dm, A(), 'combat.act', { action: 'hp', combatantId: wren, delta: -40 });
    const id = ((await memorial('alice')).json() as { data: { id: string }[] }).data[0]?.id ?? '';
    const say = (who: IdentityName, lastWords: string) =>
      w.as(h.app, who, 'PATCH', `/api/campaigns/${A()}/memorial/${id}`, { body: { lastWords } });
    expect((await say('bob', 'I meant to do that')).statusCode).toBe(403);
    const ok = await say('alice', 'I can totally take him.');
    expect(ok.statusCode).toBe(200);
    expect((await memorial('bob')).json()).toMatchObject({
      data: [{ lastWords: 'I can totally take him.' }],
    });
    expect((await memorial('erin')).statusCode).toBe(404);
  });

  it('the fight ends: all heroes down stops the turns until the DM chooses; victory too', async () => {
    const dm = await clients.connect('alice');
    await join(dm, A());
    const act = (payload: unknown, v?: string) => command(dm, A(), 'combat.act', payload, v);
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    const wren = await wrenId();
    const ghoul = must(await view('alice')).combatants.find((x) => x.name !== 'Wren')?.id ?? '';
    await act({ action: 'update', combatantId: ghoul, hpMax: 10 });
    // Wren drops (dying, not dead): the party has fallen.
    await act({ action: 'hp', combatantId: wren, delta: -20 });
    let c = must(await view('bob'));
    expect(c).toMatchObject({ outcome: 'fallen', outcomeOpen: true });
    const v = String(must(await view('alice')).version);
    expect(await act({ action: 'turn', direction: 'next' }, v)).toMatchObject({ ok: false });
    // Players cannot decide it.
    const bob = await clients.connect('bob');
    await join(bob, A());
    expect(
      await command(bob, A(), 'combat.act', { action: 'outcome', choice: 'keep' }),
    ).toMatchObject({ ok: false });
    // Captured: the fight ends and the dying wake with 1 HP.
    expect((await act({ action: 'outcome', choice: 'captured' })).ok).toBe(true);
    c = must(await view('bob'));
    expect(c.aftermath).toBe('captured');
    expect(c.combatants.find((x) => x.id === wren)?.hp?.current).toBe(1);
    expect((await act({ action: 'end' })).ok).toBe(true);

    // A new fight: the ghoul goes down → victory, with its XP for the DM.
    expect((await act({ action: 'start', addSceneTokens: true })).ok).toBe(true);
    const g2 = must(await view('alice')).combatants.find((x) => x.name !== 'Wren')?.id ?? '';
    await act({ action: 'update', combatantId: g2, hpMax: 10 });
    await act({ action: 'hp', combatantId: g2, delta: -10 });
    expect(must(await view('alice'))).toMatchObject({ outcome: 'victory', outcomeOpen: true });
    expect((await act({ action: 'outcome', choice: 'victory' })).ok).toBe(true);
    expect(must(await view('bob')).aftermath).toBe('victory');
  });

  it('the DM can end a fight at any time with an ending (nobody needs to be down)', async () => {
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    expect(
      (await command(dm, A(), 'combat.act', { action: 'start', addSceneTokens: true })).ok,
    ).toBe(true);
    expect(
      await command(bob, A(), 'combat.act', { action: 'outcome', choice: 'peace' }),
    ).toMatchObject({ ok: false });
    expect(
      (await command(dm, A(), 'combat.act', { action: 'outcome', choice: 'enemies_fled' })).ok,
    ).toBe(true);
    expect(must(await view('bob')).aftermath).toBe('enemies_fled');
    const v = String(must(await view('alice')).version);
    expect(
      await command(dm, A(), 'combat.act', { action: 'turn', direction: 'next' }, v),
    ).toMatchObject({ ok: false });
    expect((await command(dm, A(), 'combat.act', { action: 'end' })).ok).toBe(true);
  });

  it('playtest 2026-12-20: weapon range, True Strike, the off-hand switch, defeated tokens, party health', async () => {
    const wizard = {
      ruleset: 'srd-5.2.1',
      classId: 'wizard',
      classSkills: ['investigation', 'medicine'],
      classEquipment: 'A',
      backgroundId: 'sage',
      backgroundEquipment: 'A',
      abilityBonus: { mode: 'two-one', plus2: 'int', plus1: 'con' },
      abilityMethod: 'standard',
      baseScores: { str: 8, dex: 12, con: 13, int: 15, wis: 14, cha: 10 },
      speciesId: 'dwarf',
      languages: ['Dwarvish', 'Orc'],
      cantrips: ['true-strike', 'light', 'mage-hand'],
      spellbook: ['magic-missile', 'shield', 'sleep', 'detect-magic', 'feather-fall', 'mage-armor'],
      spells: ['magic-missile', 'shield', 'sleep', 'mage-armor'],
      magicInitiate: {
        list: 'wizard',
        cantrips: ['ray-of-frost', 'prestidigitation'],
        spell: 'thunderwave',
        ability: 'int',
      },
    };
    await h.pool.query(
      `UPDATE actors SET sheet_data = jsonb_build_object('build', $2::jsonb) WHERE id = $1`,
      [pc, JSON.stringify(wizard)],
    );
    await h.pool.query(
      `UPDATE campaign_members SET selected_actor_id = $2 WHERE campaign_id = $1 AND profile_id = $3`,
      [A(), pc, w.people.bob.profileId],
    );
    await h.pool.query(
      `UPDATE tokens SET label = 'Goblin Warrior', visibility = 'party' WHERE campaign_id = $1 AND label = 'Lurking ghoul'`,
      [A()],
    );
    const dm = await clients.connect('alice');
    const bob = await clients.connect('bob');
    await join(dm, A());
    await join(bob, A());
    const act = (sock: typeof dm, payload: unknown) => command(sock, A(), 'combat.act', payload);
    expect((await act(dm, { action: 'start', addSceneTokens: true })).ok).toBe(true);
    const c = must(await view('alice'));
    const gob = must(c.combatants.find((x) => x.name === 'Goblin Warrior'));
    const wren = must(c.combatants.find((x) => x.name === 'Wren')).id;
    await act(dm, { action: 'update', combatantId: gob.id, hpMax: 200, initiative: 1 });
    await h.pool.query(
      'UPDATE combat_encounters SET active_combatant_id = $2 WHERE campaign_id = $1',
      [A(), wren],
    );
    const at = (x: number) =>
      h.pool.query('UPDATE tokens SET position_x = $2, position_y = 1.5 WHERE id = $1', [
        gob.tokenId,
        x,
      ]);
    const use = (u: unknown) =>
      act(bob, { action: 'resolve', attackerId: wren, targetIds: [gob.id], use: u });
    const dagger = { kind: 'weapon', name: 'Dagger' };
    await at(20.5); // 95 ft
    expect(await use(dagger)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('95 ft away') },
    });
    await at(9.5); // 40 ft: a throw at long range, not a stab with the staff
    expect(await use({ kind: 'weapon', name: 'Quarterstaff' })).toMatchObject({ ok: false });
    expect((await use(dagger)).ok).toBe(true);
    await at(2.5);
    await act(dm, { action: 'restore', combatantId: wren, kind: 'action' });
    expect((await use({ kind: 'spell', id: 'true-strike', weapon: 'Dagger' })).ok).toBe(true);
    const log = await h.pool.query<{ t: string }>(
      `SELECT reason AS t FROM dice_rolls WHERE campaign_id = $1`,
      [A()],
    );
    expect(log.rows.some((r) => r.t.includes('True Strike (Dagger)'))).toBe(true);

    // The DM's switch for off-hand attacks.
    expect(await act(bob, { action: 'offhandRule', allowed: false })).toMatchObject({ ok: false });
    expect((await act(dm, { action: 'offhandRule', allowed: false })).ok).toBe(true);
    expect((await view('bob'))?.offhandAttacks).toBe(false);
    expect(await use({ ...dagger, offhand: true })).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining('switched off-hand') },
    });

    // The party's health: for members, and only the heroes.
    const health = (who: IdentityName) =>
      w.as(h.app, who, 'GET', `/api/campaigns/${A()}/party-health`);
    expect((await health('drew')).json()).toMatchObject({
      data: [{ name: 'Wren', isMine: false, hp: { current: 20, max: 20, temp: 0 } }],
    });
    expect(JSON.stringify((await health('bob')).json())).not.toMatch(/goblin/i);

    // Defeated creatures lie where they fell after the fight, and sit out the next one.
    await act(dm, { action: 'hp', combatantId: gob.id, delta: -200 });
    expect((await act(dm, { action: 'end' })).ok).toBe(true);
    const snap = (await w.as(h.app, 'bob', 'GET', `/api/campaigns/${A()}/snapshot`)).json() as {
      data: { tokens: { label: string; down?: boolean }[] };
    };
    expect(snap.data.tokens.find((t) => t.label === 'Goblin Warrior')?.down).toBe(true);
    expect(snap.data.tokens.find((t) => t.label === 'Wren')?.down).toBeUndefined();
    await act(dm, { action: 'start', addSceneTokens: true });
    expect((await view('alice'))?.combatants.map((x) => x.name)).toEqual(['Wren']);
  });
});
