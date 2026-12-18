import { buildApp } from './app.js';
import { EnvValidationError, loadEnv } from './env.js';
import { createDbPool, databaseProbe, schemaProbe } from './infra/database.js';
import { createS3Client, storageProbe } from './infra/storage.js';
import { createAssetService } from './assets/asset-service.js';
import { PrivateAssetStore } from './assets/private-asset-store.js';
import { createCampaignStore } from './campaigns/campaign-store.js';
import { createSceneStore } from './scenes/scene-store.js';
import { createCharacterStore } from './actors/character-store.js';
import { createWaiverStore } from './actors/waiver-store.js';
import { createSnapshotStore } from './live/snapshot-store.js';
import { createViewCursorCodec } from './live/view-cursor.js';
import { createCommandPipeline } from './live/command-pipeline.js';
import { createLastSeenWriter } from './live/last-seen.js';
import { createPresenceMember } from './live/presence-member.js';
import { createPlayable } from './actors/eligibility.js';
import { previewTarget } from './live/token-commands.js';
import { createInviteStore } from './campaigns/invite-store.js';
import { createMemberStore } from './campaigns/member-store.js';
import { createRedeemStore } from './campaigns/redeem-store.js';
import { createProfileStore } from './profile/profile-store.js';
import { SocketRevocationHub } from './realtime/revocation-hub.js';
import { attachSocketServer } from './realtime/socket-server.js';
import { createGameAccessVerifier } from './security/game-access.js';
import { createActiveSessionsQuery, createSessionLookup } from './security/session-lookup.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof EnvValidationError) {
      console.error(
        `[game-api] ${err.message}. Run 'pnpm services:bootstrap' to generate apps/game-api/.env.local.`,
      );
      process.exit(1);
    }
    throw err;
  }

  let closing = false;
  const pool = createDbPool(env.databaseUrl);
  const s3 = createS3Client(env.storage);
  const revocations = new SocketRevocationHub();
  const verifier = createGameAccessVerifier(env.gameAccess, createSessionLookup(pool));
  // One snapshot store (one view-cursor key) for REST and sockets alike.
  const snapshots = createSnapshotStore(pool, createViewCursorCodec());
  const app = await buildApp({
    env,
    verifier,
    accessDb: pool,
    revocations,
    profileStore: createProfileStore(pool),
    campaignStore: createCampaignStore(pool),
    memberStore: createMemberStore(pool),
    inviteStore: createInviteStore(pool, env.inviteCodeKey),
    redeemStore: createRedeemStore(pool),
    sceneStore: createSceneStore(pool),
    characterStore: createCharacterStore(pool),
    waiverStore: createWaiverStore(pool),
    snapshotStore: snapshots,
    assetService: createAssetService(
      pool,
      new PrivateAssetStore(s3, env.storage.bucket),
      env.storage.bucket,
    ),
    isShuttingDown: () => closing,
    readinessProbes: [databaseProbe(pool), schemaProbe(pool), storageProbe(s3, env.storage.bucket)],
  });
  // Authenticated handshake (T1.08) + 15 s session revalidation (T1.17).
  const io = attachSocketServer(app, env, verifier, {
    activeSessions: createActiveSessionsQuery(pool),
    live: {
      snapshots,
      pipeline: createCommandPipeline(pool),
      previews: (access, campaignId, tokenId) => previewTarget(pool, access, campaignId, tokenId),
      // T2.37; the watch on every campaign page (owner request 2026-12-18)
      presence: { touch: createLastSeenWriter(pool), member: createPresenceMember(pool) },
      playable: createPlayable(pool), // T2.15 play gate
    },
  });
  revocations.bind(io);
  app.addHook('onClose', async () => {
    await pool.end();
    s3.destroy();
  });

  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'shutdown requested: refusing new work, draining in-flight requests');
    const timer = setTimeout(() => {
      app.log.error('graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    try {
      await app.close();
      app.log.info('shutdown complete');
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  // Windows cannot deliver SIGINT/SIGTERM to another process (Node terminates it
  // outright), so a parent that spawned us with an IPC channel - process managers,
  // the graceful-shutdown test - can request the same drain path explicitly.
  process.on('message', (msg) => {
    if (msg === 'shutdown') void shutdown('ipc');
  });

  await app.listen({ host: env.host, port: env.port });
}

main().catch((err: unknown) => {
  console.error('[game-api] fatal startup error', err);
  process.exit(1);
});
