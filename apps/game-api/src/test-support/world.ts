import { randomUUID } from 'node:crypto';
import { noGrants, type CampaignRole, type GrantName } from '@vtt/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { hashInviteCode, newInviteCode } from '../campaigns/invite-store.js';
import { signTestToken, type TestKey } from '../security/test-tokens.js';

/**
 * Standard fixture identities (AUTH_AND_PERMISSIONS.md §13.1) — T1.18. TEST-ONLY.
 *
 *   Alice  — owner DM of Campaign A; player in Campaign B
 *   Bob    — player in Campaign A;   owner DM of Campaign B
 *   Carmen — co-DM of Campaign A with NO grants
 *   Drew   — spectator in Campaign A with no grants
 *   Erin   — no Campaign A membership; player in Campaign B
 *
 * Both campaigns get the SAME name so an accidental cross-campaign join shows up as
 * wrong data rather than slipping by on a name match. Every row is tagged with a run id,
 * so worlds built in parallel never overlap, and `cleanup()` removes exactly this run.
 * Scenes, tokens, notes, rolls and handouts from §13.1 are added when their phases land.
 *
 * Refuses to touch anything but a local `*_test` database.
 */

export const IDENTITY_NAMES = ['alice', 'bob', 'carmen', 'drew', 'erin'] as const;
export type IdentityName = (typeof IDENTITY_NAMES)[number];

export type Identity = {
  name: IdentityName;
  displayName: string;
  authUserId: string;
  sessionId: string;
  profileId: string;
  email: string;
  /** A fresh, valid game-access token for this identity. */
  token(): Promise<string>;
};

export type FixtureCampaign = {
  id: string;
  name: string;
  /** A usable one-time code for an open player invite (max 5 uses). */
  inviteCode: string;
  inviteId: string;
};

export type World = {
  runId: string;
  people: Record<IdentityName, Identity>;
  campaigns: { A: FixtureCampaign; B: FixtureCampaign };
  /** `app.inject` as one identity (JSON body, bearer token, optional headers). */
  as(
    app: FastifyInstance,
    who: IdentityName,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    opts?: { body?: unknown; headers?: Record<string, string> },
  ): Promise<LightMyRequestResponse>;
  /** Give someone grants in a campaign (e.g. turn Carmen into a member manager). */
  grant(campaign: 'A' | 'B', who: IdentityName, grants: GrantName[]): Promise<void>;
  /** Ids only, to re-attach later with `restoreWorld`. */
  save(): SavedWorld;
  /** Simulate signing in again: a brand-new session; `token()` now uses it. */
  newSession(who: IdentityName): Promise<void>;
  /** Remove every row this world created (and anything those people did). */
  cleanup(): Promise<void>;
};

const MEMBERSHIPS: Record<
  'A' | 'B',
  { owner: IdentityName; members: [IdentityName, CampaignRole][] }
> = {
  A: {
    owner: 'alice',
    members: [
      ['bob', 'player'],
      ['carmen', 'co_dm'],
      ['drew', 'spectator'],
    ],
  },
  B: {
    owner: 'bob',
    members: [
      ['alice', 'player'],
      ['erin', 'player'],
    ],
  },
};

/** Same name on purpose (see above). */
export const FIXTURE_CAMPAIGN_NAME = 'The Sunless Citadel';

async function assertTestDatabase(pool: pg.Pool): Promise<void> {
  const r = await pool.query<{ db: string }>('SELECT current_database() AS db');
  const db = r.rows[0]?.db ?? '';
  if (!db.endsWith('_test')) throw new Error(`fixture refused: ${db} is not a *_test database`);
}

/**
 * `requireCharacters: false` turns OFF "players need a character before play" in both
 * fixture campaigns — for suites that test maps, scenes and assets rather than the
 * character play gate (T2.14). The default keeps the gate on, as in a real campaign.
 */
export async function createWorld(
  pool: pg.Pool,
  key: TestKey,
  opts: { requireCharacters?: boolean } = {},
): Promise<World> {
  await assertTestDatabase(pool);
  const runId = randomUUID().slice(0, 8);
  const people = {} as Record<IdentityName, Identity>;

  for (const name of IDENTITY_NAMES) {
    const authUserId = `fx-${name}-${runId}`;
    const sessionId = `fx-s-${name}-${runId}`;
    const displayName = `${name[0]?.toUpperCase()}${name.slice(1)}`;
    const email = `${authUserId}@example.test`;
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified) VALUES ($1, $2, $3, true)`,
      [authUserId, displayName, email],
    );
    const profileId =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO profiles (auth_user_id, display_name) VALUES ($1, $2) RETURNING id`,
          [authUserId, displayName],
        )
      ).rows[0]?.id ?? '';
    await pool.query(
      `INSERT INTO session (id, user_id, token, expires_at, updated_at)
       VALUES ($1, $2, $3, now() + interval '2 hours', now())`,
      [sessionId, authUserId, `fx-tok-${sessionId}`],
    );
    people[name] = identity(key, { name, displayName, authUserId, sessionId, profileId, email });
  }

  const campaigns = {} as World['campaigns'];
  for (const label of ['A', 'B'] as const) {
    const spec = MEMBERSHIPS[label];
    const owner = people[spec.owner];
    const id =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO campaigns (owner_profile_id, name, description, status, settings)
           VALUES ($1, $2, $3, 'active', $4) RETURNING id`,
          [
            owner.profileId,
            FIXTURE_CAMPAIGN_NAME,
            `Fixture campaign ${label} (${runId})`,
            JSON.stringify(
              opts.requireCharacters === false
                ? { schemaVersion: 1, characters: { requiredBeforePlay: false } }
                : {},
            ),
          ],
        )
      ).rows[0]?.id ?? '';
    await pool.query(`INSERT INTO campaign_state (campaign_id) VALUES ($1)`, [id]);
    const none = JSON.stringify({ schemaVersion: 1, grants: noGrants() });
    await pool.query(
      `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, 'dm', $3)`,
      [id, owner.profileId, none],
    );
    for (const [who, role] of spec.members) {
      await pool.query(
        `INSERT INTO campaign_members (campaign_id, profile_id, role, permissions) VALUES ($1, $2, $3, $4)`,
        [id, people[who].profileId, role, none],
      );
    }
    const inviteCode = newInviteCode();
    const inviteId =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO campaign_invites (campaign_id, created_by_profile_id, token_hash, invited_role, expires_at, max_uses)
           VALUES ($1, $2, $3, 'player', now() + interval '1 day', 5) RETURNING id`,
          [id, owner.profileId, hashInviteCode(inviteCode)],
        )
      ).rows[0]?.id ?? '';
    campaigns[label] = { id, name: FIXTURE_CAMPAIGN_NAME, inviteCode, inviteId };
  }

  return handle(pool, runId, people, campaigns);
}

/** Saved form of a world (ids only; tokens are re-signed with whatever key is current). */
export type SavedWorld = {
  runId: string;
  people: Record<IdentityName, Omit<Identity, 'token'>>;
  campaigns: World['campaigns'];
};

function identity(key: TestKey, data: Omit<Identity, 'token'>): Identity {
  return {
    ...data,
    token() {
      return signTestToken({ key, sub: this.authUserId, sid: this.sessionId });
    },
  };
}

/** Re-attach to a world created earlier (e.g. by another process). */
export async function restoreWorld(pool: pg.Pool, key: TestKey, saved: SavedWorld): Promise<World> {
  await assertTestDatabase(pool);
  const people = Object.fromEntries(
    IDENTITY_NAMES.map((n) => [n, identity(key, saved.people[n])]),
  ) as Record<IdentityName, Identity>;
  return handle(pool, saved.runId, people, saved.campaigns);
}

function handle(
  pool: pg.Pool,
  runId: string,
  people: Record<IdentityName, Identity>,
  campaigns: World['campaigns'],
): World {
  const profileIds = IDENTITY_NAMES.map((n) => people[n].profileId);
  const authIds = IDENTITY_NAMES.map((n) => people[n].authUserId);

  return {
    runId,
    people,
    campaigns,

    save(): SavedWorld {
      const strip = (p: Identity): Omit<Identity, 'token'> => ({
        name: p.name,
        displayName: p.displayName,
        authUserId: p.authUserId,
        sessionId: p.sessionId,
        profileId: p.profileId,
        email: p.email,
      });
      return {
        runId,
        people: Object.fromEntries(
          IDENTITY_NAMES.map((n) => [n, strip(people[n])]),
        ) as SavedWorld['people'],
        campaigns,
      };
    },

    async as(app, who, method, url, opts = {}) {
      return app.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${await people[who].token()}`,
          ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...opts.headers,
        },
        ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
      });
    },

    async newSession(who) {
      const p = people[who];
      const sid = `fx-s-${who}-${runId}-${randomUUID().slice(0, 6)}`;
      await pool.query(
        `INSERT INTO session (id, user_id, token, expires_at, updated_at)
         VALUES ($1, $2, $3, now() + interval '2 hours', now())`,
        [sid, p.authUserId, `fx-tok-${sid}`],
      );
      p.sessionId = sid;
    },

    async grant(campaign, who, grants) {
      const permissions = {
        schemaVersion: 1,
        grants: { ...noGrants(), ...Object.fromEntries(grants.map((g) => [g, true])) },
      };
      await pool.query(
        `UPDATE campaign_members SET permissions = $3, version = version + 1
          WHERE campaign_id = $1 AND profile_id = $2`,
        [campaigns[campaign].id, people[who].profileId, JSON.stringify(permissions)],
      );
    },

    async cleanup() {
      // Everything owned by, or done by, this run's five people (incl. campaigns they
      // created during tests). Order respects the RESTRICT foreign keys.
      const owned = `SELECT id FROM campaigns WHERE owner_profile_id = ANY($1)`;
      await pool.query(
        `DELETE FROM audit_log WHERE campaign_id IN (${owned}) OR actor_profile_id = ANY($1)`,
        [profileIds],
      );
      await pool.query(
        `DELETE FROM campaign_invites WHERE campaign_id IN (${owned}) OR created_by_profile_id = ANY($1)`,
        [profileIds],
      );
      await pool.query(`DELETE FROM campaign_state WHERE campaign_id IN (${owned})`, [profileIds]);
      // Phase 2 content (T2.24+): rows only — test-bucket objects are removed by the
      // suites that create them.
      await pool.query(
        `UPDATE campaign_members SET selected_actor_id = NULL WHERE campaign_id IN (${owned}) OR profile_id = ANY($1)`,
        [profileIds],
      );
      await pool.query(
        `UPDATE actors SET parent_actor_id = NULL WHERE campaign_id IN (${owned}) AND parent_actor_id IS NOT NULL`,
        [profileIds],
      );
      for (const table of [
        'campaign_stories',
        'campaign_homebrew',
        'combatants',
        'combat_encounters',
        'dice_rolls',
        'chat_messages',
        'tokens',
        'game_events',
        'command_receipts',
        'game_snapshots',
        'character_waivers',
        'character_reviews',
        'actors',
        'scene_objects',
        'scene_layers',
        'scenes',
        'asset_upload_intents',
        'assets',
        'game_sessions',
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE campaign_id IN (${owned})`, [profileIds]);
      }
      await pool.query(
        `DELETE FROM campaign_members WHERE campaign_id IN (${owned}) OR profile_id = ANY($1)`,
        [profileIds],
      );
      await pool.query(`DELETE FROM http_idempotency_keys WHERE profile_id = ANY($1)`, [
        profileIds,
      ]);
      await pool.query(`DELETE FROM campaigns WHERE owner_profile_id = ANY($1)`, [profileIds]);
      await pool.query(`DELETE FROM session WHERE user_id = ANY($1)`, [authIds]);
      await pool.query(`DELETE FROM profiles WHERE auth_user_id = ANY($1)`, [authIds]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1)`, [authIds]);
    },
  };
}
