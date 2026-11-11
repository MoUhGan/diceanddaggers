import { randomUUID } from 'node:crypto';
import type { IdentityName, World } from './world.js';

/**
 * A realistic Phase 1 session acted out through the API, and a snapshot of what every
 * fixture identity can see afterwards (T1.20 persistence). TEST-ONLY.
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

/** Strip per-request noise so two snapshots of the same state compare equal. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([k]) => k !== 'meta')
        .map(([k, x]) => [k, stable(x)]),
    );
  }
  return v;
}

/** What each identity sees: own profile, campaign list, the campaign, its roster, invites. */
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
    ] as const) {
      const r = await call(who, 'GET', url);
      out[`${who}.${label}`] = { status: r.status, body: stable(r.json) };
    }
  }
  return out;
}
