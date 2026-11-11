import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { buildApp, type BuildAppOptions } from '../app.js';
import { createCampaignStore } from '../campaigns/campaign-store.js';
import { createInviteStore } from '../campaigns/invite-store.js';
import { createMemberStore } from '../campaigns/member-store.js';
import type { RedeemLimits } from '../campaigns/redeem-routes.js';
import { createRedeemStore } from '../campaigns/redeem-store.js';
import type { Env } from '../env.js';
import { createProfileStore } from '../profile/profile-store.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, type TestKey } from '../security/test-tokens.js';

/**
 * The API wired exactly as `server.ts` wires it (every store, the real verifier and
 * session lookup, the shared policy layer), for integration tests. TEST-ONLY.
 */
export function buildFullApp(
  env: Env,
  pool: pg.Pool,
  key: TestKey,
  extra: Partial<BuildAppOptions> & { redeemLimits?: RedeemLimits } = {},
): Promise<FastifyInstance> {
  return buildApp({
    env,
    logger: false,
    verifier: createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    accessDb: pool,
    profileStore: createProfileStore(pool),
    campaignStore: createCampaignStore(pool),
    memberStore: createMemberStore(pool),
    inviteStore: createInviteStore(pool),
    redeemStore: createRedeemStore(pool),
    // Fixture-based suites make many attempts from one address; real limits are tested
    // separately (redeem.int.test.ts).
    redeemLimits: extra.redeemLimits ?? {
      perProfile: { max: 1000, windowMs: 60_000 },
      perIp: { max: 1000, windowMs: 60_000 },
    },
    ...extra,
  });
}
