/** MVP-5 map ping: reaches viewers of the scene in play; spectators cannot ping. */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  inbox,
  join,
  liveClients,
  quiet,
  startLiveHarness,
  until,
  type LiveHarness,
} from '../test-support/live-harness.js';
import { createWorld, type World } from '../test-support/world.js';

let h: LiveHarness;
let w: World;
let clients: ReturnType<typeof liveClients>;
const A = () => w.campaigns.A.id;
let scene = '';

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key, { requireCharacters: false });
  const r = await w.as(h.app, 'alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Road', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  scene = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    scene,
  ]);
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('map ping (MVP-5)', () => {
  it('everyone on the scene sees a player ping; a spectator ping goes nowhere', async () => {
    const s = await Promise.all(
      (['alice', 'bob', 'drew'] as const).map(async (p) => {
        const sock = await clients.connect(p);
        await join(sock, A());
        return sock;
      }),
    );
    const [alice, bob, drew] = s;
    const got = s.map((x) => inbox(x));
    const pings = (i: number) => got[i]?.filter((e) => e.name === 'map.ping').length ?? 0;
    const ping = (sock: typeof alice) =>
      sock?.emit('map.ping', {
        protocolVersion: 1,
        campaignId: A(),
        sceneId: scene,
        position: { x: 2.5, y: 3.5 },
      });

    ping(bob);
    await until(() => pings(0) === 1 && pings(1) === 1 && pings(2) === 1);
    ping(drew);
    ping(alice);
    await until(() => pings(1) === 2);
    await quiet();
    expect([pings(0), pings(1), pings(2)]).toEqual([2, 2, 2]);
  });
});

describe('map tracer (owner request 2026-12-19)', () => {
  it('the DM traces and everyone else on the scene sees it; players and spectators cannot trace', async () => {
    const s = await Promise.all(
      (['alice', 'bob', 'drew'] as const).map(async (p) => {
        const sock = await clients.connect(p);
        await join(sock, A());
        return sock;
      }),
    );
    const [alice, bob, drew] = s;
    const got = s.map((x) => inbox(x));
    const traces = (i: number) => got[i]?.filter((e) => e.name === 'map.trace').length ?? 0;
    const trace = (sock: typeof alice) =>
      sock?.emit('map.trace', {
        protocolVersion: 1,
        campaignId: A(),
        sceneId: scene,
        traceId: 'abc-123',
        points: [
          { x: 1.2, y: 1.4 },
          { x: 1.6, y: 1.9 },
        ],
      });

    trace(alice);
    await until(() => traces(1) === 1 && traces(2) === 1);
    // Players and spectators are ignored; the DM's own socket is not sent its line back.
    trace(bob);
    trace(drew);
    await quiet();
    expect([traces(0), traces(1), traces(2)]).toEqual([0, 1, 1]);
  });
});
