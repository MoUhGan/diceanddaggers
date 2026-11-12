/**
 * T2.20 — bypass attempts that the earlier suites did not already make (see TASKS.md T2.20
 * for the coverage map), over real HTTP + sockets + PostgreSQL with the play gate ON:
 * replaying a command after losing eligibility, a stale session at the table, tampered
 * character JSON, and errors that must not leak another sheet or another campaign.
 */
import { randomUUID } from 'node:crypto';
import { CharacterResponse, GameAck, SnapshotAck, noGrants } from '@vtt/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ask,
  inbox,
  join,
  liveClients,
  must,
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
const B = () => w.campaigns.B.id;
const pid = (who: IdentityName) => w.people[who].profileId;
let cave = '';
let wren = '';
let token = '';
let canary = createCanaries('BYPASS');

const call = (who: IdentityName, method: 'GET' | 'POST' | 'PATCH', url: string, o = {}) =>
  w.as(h.app, who, method, url, o);

beforeAll(async () => {
  h = await startLiveHarness();
  clients = liveClients(h, () => w);
});
beforeEach(async () => {
  if (w) await w.cleanup();
  w = await createWorld(h.pool, h.key); // the gate ON
  canary = createCanaries('BYPASS');
  await h.pool.query(
    `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'player', $3)`,
    [A(), pid('erin'), JSON.stringify({ schemaVersion: 1, grants: noGrants() })],
  );
  const r = await call('alice', 'POST', `/api/campaigns/${A()}/scenes`, {
    body: { name: 'Cave', dimensions: { widthPixels: 500, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  cave = (r.json() as { data: { id: string } }).data.id;
  await h.pool.query(`UPDATE campaign_state SET active_scene_id = $2 WHERE campaign_id = $1`, [
    A(),
    cave,
  ]);
  // Bob: a ready, chosen character whose sheet holds secrets; and its token.
  wren = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, creation_status, sheet_data)
         VALUES ($1, $2, 'pc', 'Wren', 'ready', $3) RETURNING id`,
        [A(), pid('bob'), JSON.stringify({ profile: { backstory: canary.text('bob backstory') } })],
      )
    ).rows[0],
  ).id;
  await h.pool.query(
    `UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2`,
    [A(), pid('bob'), wren],
  );
  token = must(
    (
      await h.pool.query<{ id: string }>(
        `INSERT INTO tokens (campaign_id, scene_id, layer_id, actor_id, label, position_x, position_y)
         SELECT $1, $2, id, $3, 'Wren', 1.5, 1.5 FROM scene_layers WHERE scene_id = $2 AND layer_key = 'tokens' RETURNING id`,
        [A(), cave, wren],
      )
    ).rows[0],
  ).id;
});
afterEach(() => clients.closeAll());
afterAll(async () => {
  if (w) await w.cleanup();
  await h?.close();
});

describe('bypass attempts (T2.20)', () => {
  it('replay: a command accepted while eligible is refused when replayed after losing eligibility', async () => {
    const bob = await clients.connect('bob');
    await join(bob, A());
    const envelope = {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId: A(),
      expectedVersion: '0',
      payload: { tokenId: token, position: { x: 2.5, y: 1.5 } },
    };
    expect(GameAck.parse(await ask(bob, 'token.move', envelope))).toMatchObject({ ok: true });
    // While still eligible, the same id is a harmless duplicate.
    expect(GameAck.parse(await ask(bob, 'token.move', envelope))).toMatchObject({
      ok: true,
      wasDuplicate: true,
    });
    // Eligibility gone: replaying the SAME accepted command does not get the stored answer.
    await h.pool.query(`UPDATE actors SET creation_status = 'draft' WHERE id = $1`, [wren]);
    expect(GameAck.parse(await ask(bob, 'token.move', envelope))).toMatchObject({
      ok: false,
      error: { code: 'CHARACTER_REQUIRED' },
    });
  });

  it('a stale session at the table: the next request is refused and the socket is told and dropped', async () => {
    const bob = await clients.connect('bob');
    const got = inbox(bob);
    await join(bob, A());
    await h.pool.query(`DELETE FROM session WHERE id = $1`, [w.people.bob.sessionId]);
    const r = SnapshotAck.parse(
      await ask(bob, 'scene.view', { protocolVersion: 1, campaignId: A(), sceneId: cave }),
    );
    expect(r).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    await until(() => got.some((m) => m.name === 'session.revoked'));
    await until(() => !bob.connected);
    // REST with the same identity: refused too.
    expect((await call('bob', 'GET', `/api/campaigns/${A()}/snapshot`)).statusCode).toBe(401);
  });

  it('tampered character JSON is refused whole, changes nothing, and pollutes nothing', async () => {
    const url = `/api/campaigns/${A()}/actors/${wren}`;
    const v = must(
      (
        await h.pool.query<{ v: string }>(`SELECT version::text AS v FROM actors WHERE id = $1`, [
          wren,
        ])
      ).rows[0],
    ).v;
    const bearer = `Bearer ${await w.people.bob.token()}`;
    const send = (raw: string) =>
      h.app.inject({
        method: 'PATCH',
        url,
        headers: {
          authorization: bearer,
          'content-type': 'application/json',
          'if-match': `"${v}"`,
        },
        payload: raw,
      });
    for (const [label, raw] of [
      ['__proto__ key', '{"changes":{"__proto__":{"isAdmin":true}}}'],
      ['constructor key', '{"changes":{"constructor":{"prototype":{"isAdmin":true}}}}'],
      ['nested __proto__', '{"changes":{"abilityScores":{"__proto__":{"str":30}}}}'],
      ['string level', '{"changes":{"level":"3"}}'],
      ['array changes', '{"changes":[{"level":3}]}'],
      ['object as name', '{"changes":{"name":{"$ne":""}}}'],
      ['status smuggled in identity', '{"changes":{"classLabel":"x","creationStatus":"approved"}}'],
      ['not JSON', '{"changes":'],
    ] as const) {
      const r = await send(raw);
      expect([400, 422], label).toContain(r.statusCode);
      expect(r.body, label).not.toContain('isAdmin');
    }
    const big = await send(JSON.stringify({ changes: { backstory: 'x'.repeat(2_000_000) } }));
    expect([413, 422]).toContain(big.statusCode);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined(); // no prototype pollution
    const after = must(
      (
        await h.pool.query<{ v: string; status: string; level: number | null }>(
          `SELECT version::text AS v, creation_status AS status, level FROM actors WHERE id = $1`,
          [wren],
        )
      ).rows[0],
    );
    expect(after).toEqual({ v, status: 'ready', level: null });
  });

  it('errors leak nothing: another player’s sheet, or whether an id exists in another campaign', async () => {
    // Erin is refused editing Bob's sheet — the refusal carries none of it.
    const refused = await call('erin', 'PATCH', `/api/campaigns/${A()}/actors/${wren}`, {
      body: { changes: { name: 'Mine now' } },
      headers: { 'if-match': '"0"' },
    });
    expect(refused.statusCode).toBe(403);
    canary.assertAbsent(refused.body, 'refusal body');
    expect(refused.body).not.toContain(wren);
    // Erin may see the summary — never the sheet.
    const seen = CharacterResponse.parse(
      (await call('erin', 'GET', `/api/campaigns/${A()}/actors/${wren}`)).json(),
    ).data;
    expect(seen.view).toBe('summary');
    canary.assertAbsent(seen, 'summary');
    // Through campaign B (Bob owns it), Bob's campaign-A character is indistinguishable
    // from an id that does not exist at all.
    const strip = (body: string) => body.replace(/"requestId":"[^"]+"/, '');
    const viaB = await call('bob', 'GET', `/api/campaigns/${B()}/actors/${wren}`);
    const random = await call('bob', 'GET', `/api/campaigns/${B()}/actors/${randomUUID()}`);
    expect(viaB.statusCode).toBe(404);
    expect(strip(viaB.body)).toBe(strip(random.body));
    // The same for the live command path.
    const bob = await clients.connect('bob');
    const ack = GameAck.parse(
      await ask(bob, 'token.move', {
        protocolVersion: 1,
        commandId: randomUUID(),
        campaignId: B(),
        expectedVersion: '0',
        payload: { tokenId: token, position: { x: 2.5, y: 1.5 } },
      }),
    );
    expect(ack.ok).toBe(false);
    expect(JSON.stringify(ack)).not.toContain('Wren');
  });

  it('a script in a sheet is stored as plain text and returned as text, never as markup', async () => {
    const payload = '<img src=x onerror="window.__pwned=1"><script>alert(1)</script>';
    const r = await call('bob', 'PATCH', `/api/campaigns/${A()}/actors/${wren}`, {
      body: { changes: { appearance: payload } },
      headers: { 'if-match': '"0"' },
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^application\/json/);
    const dm = CharacterResponse.parse(
      (await call('alice', 'GET', `/api/campaigns/${A()}/actors/${wren}`)).json(),
    ).data;
    expect(dm.view === 'full' && dm.sheet.appearance).toBe(payload); // exact text, unchanged
  });
});
