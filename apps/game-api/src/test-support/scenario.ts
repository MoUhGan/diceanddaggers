import { randomUUID } from 'node:crypto';
import type { IdentityName, World } from './world.js';

/**
 * A realistic Phase 1 session acted out through the API, an optional live-play session
 * (T2.36), and a snapshot of what every fixture identity can see afterwards (T1.20
 * persistence). TEST-ONLY.
 *
 * `Call` abstracts the transport so the same scenario runs in-process (`inject`) or
 * against a real server process over HTTP.
 */
export type CallResult = { status: number; json: unknown };
export type Call = (
  who: IdentityName,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  opts?: { body?: unknown; headers?: Record<string, string> },
) => Promise<CallResult>;

const data = <T>(r: CallResult) => (r.json as { data: T }).data;

function expectStatus(r: CallResult, status: number, what: string): void {
  if (r.status !== status) {
    throw new Error(`${what}: expected ${status}, got ${r.status} ${JSON.stringify(r.json)}`);
  }
}

/** Returns the id of the campaign it created. */
export async function playScenario(w: World, call: Call): Promise<string> {
  const created = await call('alice', 'POST', '/api/campaigns', {
    body: {
      name: 'Persistence Keep',
      description: 'Week 1 notes:\nThe party met in a tavern.',
      settings: { gridDistanceUnit: 'm', characters: { approvalRequired: true } },
    },
    headers: { 'idempotency-key': randomUUID() },
  });
  expectStatus(created, 201, 'create campaign');
  const c = data<{ id: string; version: number }>(created);

  const active = await call('alice', 'PATCH', `/api/campaigns/${c.id}`, {
    body: { status: 'active' },
    headers: { 'if-match': `"${c.version}"` },
  });
  expectStatus(active, 200, 'activate');

  // Invite: Bob and Drew join as players; Erin joins as a spectator.
  const playerInvite = await call('alice', 'POST', `/api/campaigns/${c.id}/invites`, {
    body: { invitedRole: 'player', maxUses: 3 },
    headers: { 'idempotency-key': randomUUID() },
  });
  expectStatus(playerInvite, 201, 'player invite');
  const spectatorInvite = await call('alice', 'POST', `/api/campaigns/${c.id}/invites`, {
    body: { invitedRole: 'spectator' },
    headers: { 'idempotency-key': randomUUID() },
  });
  expectStatus(spectatorInvite, 201, 'spectator invite');
  const code = (r: CallResult) => data<{ inviteCode: string }>(r).inviteCode;
  for (const [who, inv] of [
    ['bob', playerInvite],
    ['drew', playerInvite],
    ['erin', spectatorInvite],
  ] as const) {
    const r = await call(who, 'POST', '/api/invites/redeem', {
      body: { inviteCode: code(inv) },
      headers: { 'idempotency-key': randomUUID() },
    });
    expectStatus(r, 200, `${who} joins`);
  }

  // Carmen joins as a co-DM and is given one permission; Drew is removed.
  const coDm = await call('alice', 'POST', `/api/campaigns/${c.id}/invites`, {
    body: { invitedRole: 'co_dm' },
    headers: { 'idempotency-key': randomUUID() },
  });
  expectStatus(
    await call('carmen', 'POST', '/api/invites/redeem', {
      body: { inviteCode: code(coDm) },
      headers: { 'idempotency-key': randomUUID() },
    }),
    200,
    'carmen joins',
  );
  const roster = data<{ profileId: string; admin: { version: number } | null }[]>(
    await call('alice', 'GET', `/api/campaigns/${c.id}/members`),
  );
  const versionOf = (who: IdentityName) =>
    roster.find((m) => m.profileId === w.people[who].profileId)?.admin?.version ?? 0;
  expectStatus(
    await call('alice', 'PATCH', `/api/campaigns/${c.id}/members/${w.people.carmen.profileId}`, {
      body: { permissions: { schemaVersion: 1, grants: { 'members.manage_limited': true } } },
      headers: { 'if-match': `"${versionOf('carmen')}"` },
    }),
    200,
    'grant carmen',
  );
  expectStatus(
    await call('alice', 'DELETE', `/api/campaigns/${c.id}/members/${w.people.drew.profileId}`),
    204,
    'remove drew',
  );

  // Bob personalizes his profile.
  expectStatus(
    await call('bob', 'PATCH', '/api/me', {
      body: {
        displayName: 'Bob the Bold',
        preferences: { theme: 'dark', distanceUnits: 'meters' },
      },
    }),
    200,
    'bob profile',
  );
  return c.id;
}

/** Runs one durable live command as `who` (socket, or the pipeline directly). */
export type LiveExec = (
  who: IdentityName,
  type: string,
  payload: unknown,
  expectedVersion?: string,
) => Promise<{ ok: boolean }>;

/**
 * Live play on top of `playScenario` (T2.36): the DM puts a scene in play, places a party
 * token and a hidden one, a public marker and a DM-only area, and locks the objects layer.
 */
export async function playLiveScenario(
  call: Call,
  exec: LiveExec,
  campaignId: string,
): Promise<void> {
  const scene = await call('alice', 'POST', `/api/campaigns/${campaignId}/scenes`, {
    body: { name: 'The Old Mill', dimensions: { widthPixels: 600, heightPixels: 400 } },
    headers: { 'idempotency-key': randomUUID() },
  });
  expectStatus(scene, 201, 'create scene');
  const sceneId = data<{ id: string }>(scene).id;
  const steps: [string, unknown][] = [
    ['scene.activate', { sceneId }],
    ['token.create', { sceneId, label: 'Guard', position: { x: 2.5, y: 2.5 } }],
    ['token.create', { sceneId, label: 'Spy', position: { x: 9.5, y: 6.5 }, visibility: 'dm' }],
    [
      'object.create',
      {
        sceneId,
        transform: { x: 4.5, y: 1.5, width: 1, height: 1 },
        object: { kind: 'pin', properties: { label: 'Millstone' } },
      },
    ],
    [
      'object.create',
      {
        sceneId,
        layer: 'gm',
        transform: { x: 7, y: 4, width: 2, height: 2 },
        object: { kind: 'shape', properties: { label: 'Trap' } },
      },
    ],
    ['layer.update', { sceneId, layer: 'objects', isLocked: true }],
  ];
  for (const [type, payload] of steps) {
    const r = await exec('alice', type, payload);
    if (!r.ok) throw new Error(`live step ${type} failed: ${JSON.stringify(r)}`);
  }
}

/**
 * Character drafts (T2.06): Bob creates his PC and fills it in over several autosave-sized
 * patches, exactly as the editor sends them; the DM keeps a pre-generated one.
 */
export async function playCharacterScenario(call: Call, campaignId: string): Promise<void> {
  const base = `/api/campaigns/${campaignId}/actors`;
  const create = async (who: IdentityName, body: unknown) => {
    const r = await call(who, 'POST', base, { body, headers: { 'idempotency-key': randomUUID() } });
    expectStatus(r, 201, `${who} creates a character`);
    return data<{ sheet: { id: string; version: number } }>(r).sheet;
  };
  const wren = await create('bob', { name: 'Wren' });
  let version = wren.version;
  for (const changes of [
    { classLabel: 'Ranger', speciesLabel: 'Elf', level: 3 },
    { abilityScores: { str: 10, dex: 16, con: 12 } },
    { abilityScores: { int: 11, wis: 14, cha: 8 }, hpMax: 24, hpCurrent: 20, tempHp: 2 },
    { armorClass: 15, speed: { walk: 35 }, size: 'medium' },
    {
      appearance: 'Green cloak, one silver earring.',
      backstory: 'Raised by wolves in the Old Wood.',
    },
  ]) {
    const r = await call('bob', 'PATCH', `${base}/${wren.id}`, {
      body: { changes },
      headers: { 'if-match': `"${version}"` },
    });
    expectStatus(r, 200, 'bob autosaves');
    version = data<{ sheet: { version: number } }>(r).sheet.version;
  }
  // Mark it ready and play it (T2.10/T2.09), so Bob passes the play gate (T2.14).
  const ready = await call('bob', 'POST', `${base}/${wren.id}/submit`, {
    headers: { 'if-match': `"${version}"` },
  });
  expectStatus(ready, 200, 'bob marks Wren ready');
  expectStatus(await call('bob', 'POST', `${base}/${wren.id}/select`), 200, 'bob plays Wren');
  await create('alice', { name: 'Spare Hireling', classLabel: 'Fighter', level: 1 });
}

/** Strip per-request noise so two snapshots of the same state compare equal. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        // `meta` is per request; `viewCursor` is sealed with a per-process key.
        .filter(([k]) => k !== 'meta' && k !== 'viewCursor')
        .map(([k, x]) => [k, stable(x)]),
    );
  }
  return v;
}

/** What each identity sees: profile, campaign list, the campaign, roster, invites, live snapshot. */
export async function snapshot(
  w: World,
  call: Call,
  campaignId: string,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const who of Object.keys(w.people) as IdentityName[]) {
    for (const [label, url] of [
      ['me', '/api/me'],
      ['campaigns', '/api/campaigns'],
      ['campaign', `/api/campaigns/${campaignId}`],
      ['members', `/api/campaigns/${campaignId}/members`],
      ['invites', `/api/campaigns/${campaignId}/invites`],
      ['snapshot', `/api/campaigns/${campaignId}/snapshot`],
      ['characters', `/api/campaigns/${campaignId}/actors?kind=pc`],
    ] as const) {
      const r = await call(who, 'GET', url);
      out[`${who}.${label}`] = { status: r.status, body: stable(r.json) };
    }
  }
  return out;
}
