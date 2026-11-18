/**
 * MVP-2 chat: campaign messages reach everyone; whispers reach only sender and recipient,
 * live and in the log; spectators need the grant to post.
 */
import { ChatListResponse, ChatMessageEvent } from '@vtt/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  command,
  inbox,
  join,
  liveClients,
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
const who = ['alice', 'bob', 'carmen', 'drew'] as const;

const said = (got: ReturnType<typeof inbox>) =>
  got
    .filter((e) => e.name === 'chat.message')
    .map((e) => ChatMessageEvent.parse(e.data).message.body);
const log = async (p: IdentityName) =>
  ChatListResponse.parse(
    (await w.as(h.app, p, 'GET', `/api/campaigns/${A()}/chat`)).json(),
  ).data.map((m) => m.body);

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

describe('chat (MVP-2)', () => {
  it('messages for everyone, whispers only for the pair; spectators need the grant', async () => {
    const s = {} as Record<(typeof who)[number], Awaited<ReturnType<typeof clients.connect>>>;
    const got = {} as Record<(typeof who)[number], ReturnType<typeof inbox>>;
    for (const p of who) {
      s[p] = await clients.connect(p);
      await join(s[p], A());
      got[p] = inbox(s[p]);
    }
    const send = (p: (typeof who)[number], body: string, toProfileId: string | null = null) =>
      command(s[p], A(), 'chat.send', { body, toProfileId });

    expect((await send('alice', 'Welcome, adventurers')).ok).toBe(true);
    expect((await send('bob', 'psst, I pocket the gem', w.people.alice.profileId)).ok).toBe(true);
    expect((await send('alice', 'the gem is cursed', w.people.bob.profileId)).ok).toBe(true);
    await until(() => said(got.alice).length === 3 && said(got.drew).length === 1);
    await quiet();

    expect(said(got.bob)).toEqual([
      'Welcome, adventurers',
      'psst, I pocket the gem',
      'the gem is cursed',
    ]);
    expect(said(got.carmen)).toEqual(['Welcome, adventurers']); // a co-DM is not in the whisper
    expect(said(got.drew)).toEqual(['Welcome, adventurers']);
    expect(await log('carmen')).toEqual(['Welcome, adventurers']);
    expect(await log('bob')).toEqual([
      'the gem is cursed',
      'psst, I pocket the gem',
      'Welcome, adventurers',
    ]);

    // Spectators read but cannot post without the grant; whispers need a current member.
    expect(await send('drew', 'hello?')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    await w.grant('A', 'drew', ['spectator.chat_public']);
    expect((await send('drew', 'hello!')).ok).toBe(true);
    expect(await send('bob', 'to an outsider', w.people.erin.profileId)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect((await w.as(h.app, 'erin', 'GET', `/api/campaigns/${A()}/chat`)).statusCode).toBe(404);
  });

  it('shows the character each person plays, with the account behind it', async () => {
    const bob = await clients.connect('bob');
    await join(bob, A());
    const got = inbox(bob);
    const actor = await h.pool.query<{ id: string }>(
      `INSERT INTO actors (campaign_id, owner_profile_id, kind, name, ability_scores, hp_max, hp_current,
                           sheet_data, creation_status)
       VALUES ($1, $2, 'pc', 'Timmy', '{}'::jsonb, 5, 5, '{}'::jsonb, 'draft') RETURNING id`,
      [A(), w.people.bob.profileId],
    );
    await h.pool.query(
      'UPDATE campaign_members SET selected_actor_id = $3 WHERE campaign_id = $1 AND profile_id = $2',
      [A(), w.people.bob.profileId, actor.rows[0]?.id],
    );
    expect((await command(bob, A(), 'chat.send', { body: 'hi', toProfileId: null })).ok).toBe(true);
    await until(() => said(got).length === 1);
    const live = ChatMessageEvent.parse(got.find((e) => e.name === 'chat.message')?.data).message;
    expect(live.from).toMatchObject({ displayName: 'Bob', characterName: 'Timmy' });
    const stored = ChatListResponse.parse(
      (await w.as(h.app, 'alice', 'GET', `/api/campaigns/${A()}/chat`)).json(),
    ).data[0];
    expect(stored?.from).toMatchObject({ displayName: 'Bob', characterName: 'Timmy' });
  });
});
