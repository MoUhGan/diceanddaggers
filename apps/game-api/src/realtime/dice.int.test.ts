/**
 * MVP-1 dice over real sockets + PostgreSQL: server-made faces, who hears which roll, the
 * REST log uses the same rule, and nothing private leaks to players or spectators.
 */
import { RollListResponse, RollRecordedEvent } from '@vtt/shared';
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

async function table() {
  const got = {} as Record<'alice' | 'bob' | 'carmen' | 'drew', ReturnType<typeof inbox>>;
  const s = {} as Record<keyof typeof got, Awaited<ReturnType<typeof clients.connect>>>;
  for (const who of ['alice', 'bob', 'carmen', 'drew'] as const) {
    s[who] = await clients.connect(who);
    await join(s[who], A());
    got[who] = inbox(s[who]);
  }
  return { s, got };
}
const roll = (
  s: Parameters<typeof command>[0],
  expression: string,
  rollMode = 'public',
  reason = '',
) => command(s, A(), 'roll.request', { expression, rollMode, reason });
const rolls = (got: ReturnType<typeof inbox>) =>
  got.filter((e) => e.name === 'roll.recorded').map((e) => RollRecordedEvent.parse(e.data).roll);
const log = async (who: IdentityName) =>
  RollListResponse.parse((await w.as(h.app, who, 'GET', `/api/campaigns/${A()}/rolls`)).json())
    .data;

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false });
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('dice (MVP-1)', () => {
  it('a public roll: the server rolls, stores the faces, and everyone sees the same result', async () => {
    const t = await table();
    const ack = await roll(t.s.bob, '2d20kh1 + 5', 'public', 'Attack');
    expect(ack.ok).toBe(true);
    await until(() =>
      (['alice', 'bob', 'carmen', 'drew'] as const).every((k) => rolls(t.got[k]).length === 1),
    );
    const seen = (['alice', 'bob', 'carmen', 'drew'] as const).map((k) => rolls(t.got[k])[0]);
    expect(new Set(seen.map((r) => JSON.stringify(r))).size).toBe(1);
    const r = must(seen[0]);
    expect(r).toMatchObject({
      expression: '2d20kh1+5',
      reason: 'Attack',
      rolledBy: { displayName: 'Bob' },
    });
    const dice = must(r.terms[0]);
    if (dice.kind !== 'dice') throw new Error('expected dice');
    expect(dice.faces).toHaveLength(2);
    expect(r.total).toBe(Math.max(...dice.faces) + 5);
    // Persisted: the log after a reload shows it to everyone.
    for (const who of ['alice', 'bob', 'drew'] as const) expect((await log(who))[0]?.id).toBe(r.id);
  });

  it('private rolls reach only the roller and the DM side; the log follows the same rule', async () => {
    const t = await table();
    expect((await roll(t.s.bob, '1d20', 'dm_only', 'Secret stealth')).ok).toBe(true);
    expect((await roll(t.s.alice, '1d100', 'self_only', 'Wandering monster')).ok).toBe(true);
    expect((await roll(t.s.alice, '1d6', 'dm_only', 'Hidden damage')).ok).toBe(true);
    await until(() => rolls(t.got.alice).length === 3 && rolls(t.got.bob).length === 1);
    await quiet();
    expect(rolls(t.got.bob).map((r) => r.reason)).toEqual(['Secret stealth']);
    expect(rolls(t.got.drew)).toEqual([]);
    expect(rolls(t.got.carmen)).toEqual([]); // a co-DM without dm_notes.read
    expect(JSON.stringify(t.got.drew) + JSON.stringify(t.got.bob)).not.toMatch(
      /Wandering|Hidden damage/,
    );

    expect((await log('bob')).map((r) => r.reason)).toEqual(['Secret stealth']);
    expect(await log('drew')).toEqual([]);
    expect((await log('alice')).map((r) => r.reason)).toEqual([
      'Hidden damage',
      'Wandering monster',
      'Secret stealth',
    ]);
    await w.grant('A', 'carmen', ['dm_notes.read']);
    expect((await log('carmen')).map((r) => r.reason)).toEqual(['Hidden damage', 'Secret stealth']);
  });

  it('spectators cannot roll; bad expressions and outsiders are refused; nothing is stored', async () => {
    const t = await table();
    expect(await roll(t.s.drew, '1d20')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    for (const bad of ['1d7', '1000d6', 'drop table', '1d6*2']) {
      expect(await roll(t.s.bob, bad), bad).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
    }
    // The client cannot smuggle in a result.
    const forged = await command(t.s.bob, A(), 'roll.request', { expression: '1d20', total: 20 });
    expect(forged.ok).toBe(false);
    expect((await w.as(h.app, 'erin', 'GET', `/api/campaigns/${A()}/rolls`)).statusCode).toBe(404);
    expect(await log('alice')).toEqual([]);
  });
});
