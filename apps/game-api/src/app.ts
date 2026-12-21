import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance, type FastifyRequest, type RouteOptions } from 'fastify';
import {
  ERROR_CODES,
  type ErrorResponse,
  type LivenessResponse,
  type ReadinessResponse,
} from '@vtt/shared';
import type { Env } from './env.js';
import { ApiError } from './http/api-error.js';
import { registerCampaignRoutes, type CampaignStore } from './campaigns/campaign-routes.js';
import { registerAssetRoutes } from './assets/asset-routes.js';
import type { AssetService } from './assets/asset-service.js';
import { registerInviteRoutes } from './campaigns/invite-routes.js';
import { registerSceneRoutes } from './scenes/scene-routes.js';
import type { SceneStore } from './scenes/scene-store.js';
import { registerSnapshotRoutes } from './live/snapshot-routes.js';
import { registerRollRoutes } from './live/roll-routes.js';
import { registerChatRoutes } from './live/chat-routes.js';
import { registerCombatRoutes } from './live/combat-routes.js';
import { registerStoryRoutes } from './story/story-routes.js';
import { registerStoryTableRoutes } from './story/story-table-routes.js';
import { registerForgeVoiceRoute, type speakKeeper } from './story/forge-voice.js';
import { registerBuildScenesRoute } from './story/build-scenes.js';
import {
  registerSceneHelperRoutes,
  type paintScene,
  type sceneHelperTurn,
} from './scenes/scene-helper.js';
import { registerMemorialRoutes } from './live/memorial-routes.js';
import { registerPartyHealthRoute } from './live/party-health-route.js';
import { registerHeroPortraitRoutes } from './actors/hero-portrait-routes.js';
import type { expandChapterDraft, generateStoryDraft } from './story/story-ai.js';
import type { writeTransition } from './story/story-transition.js';
import { registerActorRoutes } from './actors/actor-routes.js';
import { registerLevelRoutes } from './actors/level-routes.js';
import { registerCharacterFileRoutes } from './actors/character-file-routes.js';
import { registerResourceRoutes } from './actors/resources-routes.js';
import { registerBackpackRoutes, type TxPool } from './actors/backpack-routes.js';
import { registerWishRoutes } from './actors/wish-routes.js';
import { registerMyCharactersRoutes } from './actors/my-characters-routes.js';
import { registerHomebrewRoutes } from './homebrew/homebrew-routes.js';
import type { CharacterStore } from './actors/character-store.js';
import { registerWaiverRoutes } from './actors/waiver-routes.js';
import type { WaiverStore } from './actors/waiver-store.js';
import type { SnapshotStore } from './live/snapshot-store.js';
import type { InviteStore } from './campaigns/invite-store.js';
import { registerMemberRoutes } from './campaigns/member-routes.js';
import { registerRedeemRoute, type RedeemLimits } from './campaigns/redeem-routes.js';
import type { RedeemStore } from './campaigns/redeem-store.js';
import type { MemberStore } from './campaigns/member-store.js';
import { registerMeRoutes, type ProfileStore } from './profile/me-routes.js';
import type { RevocationHub } from './realtime/revocation-hub.js';
import type { Queryable } from './security/campaign-access.js';
import type { GameAccessVerifier, Principal } from './security/game-access.js';
import { enforceRouteAccess } from './security/route-access.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set for every authenticated /api/* request (T1.08). */
    principal: Principal | null;
  }
}

const SERVICE = 'game-api';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A dependency probe for /health/ready (database, object store, ... added in later WPs). */
export type ReadinessProbe = {
  name: string;
  check: () => Promise<{ ok: boolean; detail?: string }>;
};

export type BuildAppOptions = {
  env: Env;
  readinessProbes?: ReadinessProbe[];
  /** Returns true once graceful shutdown has begun (readiness then reports not_ready). */
  isShuttingDown?: () => boolean;
  /** Pino logger options override (tests pass `false`). */
  logger?: boolean;
  /**
   * Verifies game-access bearer tokens. When set, every /api/* route requires one
   * (deny by default); health endpoints stay public.
   */
  verifier?: GameAccessVerifier;
  /** Own-profile persistence for /api/me (T1.10). Routes are registered when set. */
  profileStore?: ProfileStore;
  /** Campaign reads for the dashboard (T1.11). Routes are registered when set. */
  campaignStore?: CampaignStore;
  /** Campaign membership management (T1.13). Routes are registered when set. */
  memberStore?: MemberStore;
  /** Campaign invitations (T1.14). Routes are registered when set. */
  inviteStore?: InviteStore;
  /** AI story drafting (tests pass a fake; production uses OpenAI). */
  storyGenerator?: typeof generateStoryDraft;
  storyExpander?: typeof expandChapterDraft;
  storyTransition?: typeof writeTransition;
  /** Tests: stands in for ElevenLabs. */
  forgeSpeaker?: typeof speakKeeper;
  /** Test seams for the scene helper and painter (owner request 2026-11-24). */
  sceneHelper?: typeof sceneHelperTurn;
  scenePainter?: typeof paintScene;
  /** Test seam for Paint my hero (owner request 2026-12-18). */
  heroPainter?: typeof paintScene;
  /** Invitation redemption (T1.15). Route registered when set. */
  redeemStore?: RedeemStore;
  /** Private uploads and reads (T2.25). Routes are registered when set (needs accessDb). */
  assetService?: AssetService;
  /** Scenes (T2.26). Routes are registered when set (needs accessDb). */
  sceneStore?: SceneStore;
  /** Player characters (T2.05). Routes are registered when set (needs accessDb). */
  characterStore?: CharacterStore;
  /** Play waivers (T2.12). Routes are registered when set (needs accessDb). */
  waiverStore?: WaiverStore;
  /** Per-viewer snapshots (T2.31). Route registered when set (needs accessDb). */
  snapshotStore?: SnapshotStore;
  /** Override redeem attempt limits (tests). */
  redeemLimits?: RedeemLimits;
  /**
   * Database used by the route-level policy check for campaign-scoped routes (T1.16).
   * Required whenever such routes are registered; the app refuses to start otherwise.
   */
  accessDb?: Queryable;
  /** Post-commit socket revocation (T1.17); a no-op when no socket server is attached. */
  revocations?: RevocationHub;
  /** Test hook: observe every registered route (used to review the route policy table). */
  onRouteForTests?: (route: RouteOptions) => void;
  /** Test hook: write JSON logs to this stream instead of stdout. */
  logStream?: { write(msg: string): void };
};

/**
 * Log only the path of a request URL. Query strings will carry signed asset URLs,
 * invite codes and similar bearer secrets (API_CONTRACTS.md §2.1), so they are never
 * logged; their presence is recorded as a boolean for debugging.
 */
export function safeLogUrl(url: string): { path: string; hasQuery: boolean } {
  const i = url.indexOf('?');
  return i === -1 ? { path: url, hasQuery: false } : { path: url.slice(0, i), hasQuery: true };
}

// Field names that must never appear in logs, wherever they occur (one level deep in
// bound objects such as err/req/body). AUTH_AND_PERMISSIONS.md §12, CLAUDE.md §7.
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.secret',
  '*.inviteCode',
  '*.inviteUrl',
  '*.code',
  '*.databaseUrl',
  '*.connectionString',
  '*.secretAccessKey',
];

function errorBody(
  requestId: string,
  code: string,
  message: string,
  details: unknown[] = [],
): ErrorResponse {
  return { error: { code, message, details }, meta: { requestId } };
}

function statusCodeOf(err: unknown): number {
  if (typeof err === 'object' && err !== null && 'statusCode' in err) {
    const code = (err as { statusCode: unknown }).statusCode;
    if (typeof code === 'number') return code;
  }
  return 500;
}

export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const { env, readinessProbes = [], isShuttingDown = () => false } = opts;

  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: env.logLevel,
            ...(opts.logStream ? { stream: opts.logStream } : {}),
            // Never log credentials or session material (AUTH_AND_PERMISSIONS.md §12).
            redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
            serializers: {
              // Allowlist: no headers, no query string, no body.
              req: (req: FastifyRequest) => ({
                method: req.method,
                ...safeLogUrl(req.url),
                remoteAddress: req.ip,
              }),
            },
          },
    // Accept a caller correlation ID only if it is a UUID; otherwise generate one.
    genReqId: (req) => {
      const supplied = req.headers['x-request-id'];
      return typeof supplied === 'string' && UUID_RE.test(supplied) ? supplied : randomUUID();
    },
    bodyLimit: 1024 * 1024,
  });

  await app.register(cors, {
    origin: [env.webOrigin],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Request-Id',
      'If-Match',
      'Idempotency-Key',
    ],
    exposedHeaders: ['X-Request-Id', 'ETag'],
    credentials: false,
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
    // Baseline hardening (T0.20). Responses are personalized by default, so they must
    // never land in a shared cache (API_CONTRACTS.md s2.4); routes may opt in explicitly.
    reply.header('x-content-type-options', 'nosniff');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'private, no-store');
  });

  app.get('/health/live', async (): Promise<LivenessResponse> => ({
    status: 'ok',
    service: SERVICE,
  }));

  app.get('/health/ready', async (_req, reply): Promise<ReadinessResponse> => {
    if (isShuttingDown()) {
      reply.code(503);
      return {
        status: 'not_ready',
        service: SERVICE,
        checks: [{ name: 'process', status: 'fail', detail: 'shutting down' }],
      };
    }
    const checks = await Promise.all(
      readinessProbes.map(async (p) => {
        try {
          const r = await p.check();
          return {
            name: p.name,
            status: r.ok ? ('ok' as const) : ('fail' as const),
            ...(r.detail ? { detail: r.detail } : {}),
          };
        } catch {
          return { name: p.name, status: 'fail' as const, detail: 'check failed' };
        }
      }),
    );
    const ready = checks.every((c) => c.status === 'ok');
    reply.code(ready ? 200 : 503);
    return { status: ready ? 'ready' : 'not_ready', service: SERVICE, checks };
  });

  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send(errorBody(req.id, ERROR_CODES.NOT_FOUND, 'Not found.'));
  });

  app.decorateRequest('principal', null);
  // Every /api route must declare its access policy (T1.16); campaign routes are checked
  // by the shared policy layer before their handler runs.
  if (opts.onRouteForTests) app.addHook('onRoute', opts.onRouteForTests);
  enforceRouteAccess(app, opts.accessDb);
  const verifier = opts.verifier;
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (!verifier) throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, 'Sign in to continue.');
    req.principal = await verifier.verifyAuthorizationHeader(req.headers.authorization);
  });

  if (opts.profileStore) registerMeRoutes(app, opts.profileStore);
  if (opts.campaignStore) registerCampaignRoutes(app, opts.campaignStore, opts.revocations);
  if (opts.memberStore) registerMemberRoutes(app, opts.memberStore, opts.revocations);
  if (opts.inviteStore) registerInviteRoutes(app, opts.inviteStore, env.webOrigin);
  if (opts.redeemStore) registerRedeemRoute(app, opts.redeemStore, opts.redeemLimits);
  if (opts.assetService && opts.accessDb)
    registerAssetRoutes(app, opts.assetService, opts.accessDb);
  if (opts.sceneStore && opts.accessDb) registerSceneRoutes(app, opts.sceneStore, opts.accessDb);
  if (opts.snapshotStore && opts.accessDb) registerSnapshotRoutes(app, opts.snapshotStore);
  if (opts.snapshotStore && opts.accessDb) registerRollRoutes(app, opts.accessDb);
  if (opts.snapshotStore && opts.accessDb) registerChatRoutes(app, opts.accessDb);
  if (opts.snapshotStore && opts.accessDb) registerCombatRoutes(app, opts.accessDb);
  if (opts.accessDb) registerMemorialRoutes(app, opts.accessDb);
  if (opts.accessDb) registerPartyHealthRoute(app, opts.accessDb);
  if (opts.accessDb)
    registerStoryRoutes(app, opts.accessDb, env.ai, opts.storyGenerator, opts.storyExpander);
  if (opts.accessDb) registerStoryTableRoutes(app, opts.accessDb, env.ai, opts.storyTransition);
  if (opts.accessDb) registerForgeVoiceRoute(app, opts.accessDb, env.voice, opts.forgeSpeaker);
  // Token assignment picker (T2.34); registered with the scene routes.
  if (opts.sceneStore && opts.accessDb)
    registerActorRoutes(app, opts.accessDb, opts.characterStore, opts.revocations);
  if (opts.accessDb && opts.characterStore)
    registerLevelRoutes(app, opts.accessDb, opts.characterStore);
  if (opts.accessDb && opts.characterStore)
    registerResourceRoutes(app, opts.accessDb, opts.characterStore);
  if (opts.accessDb && opts.characterStore)
    registerCharacterFileRoutes(app, opts.accessDb, opts.characterStore);
  // The backpack needs transactions: the access pool is a real pool in the app and tests.
  if (opts.accessDb && 'connect' in opts.accessDb)
    registerBackpackRoutes(app, opts.accessDb as TxPool);
  if (opts.accessDb && 'connect' in opts.accessDb) registerWishRoutes(app, opts.accessDb as TxPool);
  if (opts.accessDb && 'connect' in opts.accessDb)
    registerBuildScenesRoute(app, opts.accessDb as TxPool);
  if (opts.accessDb && 'connect' in opts.accessDb)
    registerSceneHelperRoutes(
      app,
      opts.accessDb as TxPool,
      env.ai,
      opts.sceneHelper,
      opts.scenePainter,
    );
  if (opts.accessDb) registerHeroPortraitRoutes(app, opts.accessDb, env.ai, opts.heroPainter);
  if (opts.accessDb) registerHomebrewRoutes(app, opts.accessDb);
  if (opts.accessDb) registerMyCharactersRoutes(app, opts.accessDb);
  if (opts.waiverStore && opts.accessDb)
    registerWaiverRoutes(app, opts.waiverStore, opts.revocations);

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ApiError) {
      for (const [k, v] of Object.entries(err.headers)) reply.header(k, v);
      if (err.statusCode === 401) reply.header('www-authenticate', 'Bearer');
      reply.code(err.statusCode).send(errorBody(req.id, err.code, err.message, err.details));
      return;
    }
    const status = statusCodeOf(err);
    if (status >= 500) {
      req.log.error({ err }, 'unhandled error');
      reply.code(500).send(errorBody(req.id, ERROR_CODES.INTERNAL_ERROR, 'Something went wrong.'));
      return;
    }
    if (status === 413) {
      reply.code(413).send(errorBody(req.id, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'));
      return;
    }
    // Client errors: generic message, no schema paths or internals echoed back.
    reply.code(400).send(errorBody(req.id, ERROR_CODES.BAD_REQUEST, 'The request was not valid.'));
  });

  return app;
}
