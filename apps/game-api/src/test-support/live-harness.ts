import { randomUUID } from 'node:crypto';
import { runMigrations } from '@vtt/db/migrate';
import { GameAck } from '@vtt/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { io as connect, type Socket } from 'socket.io-client';
import { loadEnv, type Env } from '../env.js';
import { createDbPool } from '../infra/database.js';
import { createCommandPipeline } from '../live/command-pipeline.js';
import { createLastSeenWriter } from '../live/last-seen.js';
import { createPresenceMember } from '../live/presence-member.js';
import { createPlayable } from '../actors/eligibility.js';
import type { PresenceTiming } from '../live/presence.js';
import type { LiveRateLimits } from '../realtime/rate-limits.js';
import { createSnapshotStore } from '../live/snapshot-store.js';
import { previewTarget } from '../live/token-commands.js';
import { createViewCursorCodec } from '../live/view-cursor.js';
import { SocketRevocationHub } from '../realtime/revocation-hub.js';
import { attachSocketServer } from '../realtime/socket-server.js';
import { createGameAccessVerifier } from '../security/game-access.js';
import { createActiveSessionsQuery, createSessionLookup } from '../security/session-lookup.js';
import { gameAccessConfig, newTestKey, type TestKey } from '../security/test-tokens.js';
import { buildFullApp } from './full-app.js';
import type { IdentityName, World } from './world.js';

/**
 * A real listening game-api (REST + Socket.IO + live commands) on a random local port, wired
 * like `server.ts`, plus small socket helpers. TEST-ONLY. Reused by live-play suites (T2.35+).
 */
export type LiveHarness = {
  env: Env;
  key: TestKey;
  pool: pg.Pool;
  app: FastifyInstance;
  url: string;
  close(): Promise<void>;
};

export async function startLiveHarness(
  opts: {
    presence?: Partial<PresenceTiming>;
    rateLimits?: Partial<LiveRateLimits>;
    /** How often subscribed players are re-checked against the play gate (T2.15). */
    playRecheckMs?: number;
  } = {},
): Promise<LiveHarness> {
  const env = loadEnv(process.env);
  const key = newTestKey();
  await runMigrations({ databaseUrl: env.databaseUrl });
  const pool = createDbPool(env.databaseUrl);
  const snapshots = createSnapshotStore(pool, createViewCursorCodec());
  const hub = new SocketRevocationHub();
  const app = await buildFullApp(env, pool, key, { revocations: hub, snapshotStore: snapshots });
  const io = attachSocketServer(
    app,
    env,
    createGameAccessVerifier(gameAccessConfig(key), createSessionLookup(pool)),
    {
      activeSessions: createActiveSessionsQuery(pool),
      revalidateEveryMs: 60_000,
      ...(opts.rateLimits ? { rateLimits: opts.rateLimits } : {}),
      live: {
        snapshots,
        pipeline: createCommandPipeline(pool),
        previews: (a, c, t) => previewTarget(pool, a, c, t),
        playable: createPlayable(pool),
        ...(opts.playRecheckMs ? { playRecheckMs: opts.playRecheckMs } : {}),
        presence: {
          touch: createLastSeenWriter(pool),
          member: createPresenceMember(pool),
          ...(opts.presence ? { timing: opts.presence } : {}),
        },
      },
    },
  );
  hub.bind(io);
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return {
    env,
    key,
    pool,
    app,
    url: `http://127.0.0.1:${addr.port}`,
    async close() {
      await app.close();
      await pool.end();
    },
  };
}

/** Sockets opened through `clients`, closed together by `closeAll`. */
export function liveClients(h: LiveHarness, world: () => World) {
  let open: Socket[] = [];
  return {
    async connect(who: IdentityName): Promise<Socket> {
      const s = connect(h.url, {
        transports: ['websocket'],
        extraHeaders: { origin: h.env.webOrigin },
        reconnection: false,
        auth: { token: await world().people[who].token() },
      });
      open.push(s);
      await new Promise<void>((res, rej) => {
        s.once('connect', () => res());
        s.once('connect_error', rej);
      });
      return s;
    },
    closeAll() {
      for (const s of open) s.disconnect();
      open = [];
    },
  };
}

export const ask = (s: Socket, event: string, payload: unknown) =>
  s.timeout(5_000).emitWithAck(event, payload) as Promise<unknown>;

export async function join(s: Socket, campaignId: string, sceneId?: string): Promise<unknown> {
  const r = (await ask(s, 'campaign.join', {
    protocolVersion: 1,
    campaignId,
    ...(sceneId ? { sceneId } : {}),
  })) as { ok: boolean };
  if (!r.ok) throw new Error('join failed');
  return r;
}

export const command = async (
  s: Socket,
  campaignId: string,
  type: string,
  payload: unknown,
  expectedVersion?: string,
) =>
  GameAck.parse(
    await ask(s, type, {
      protocolVersion: 1,
      commandId: randomUUID(),
      campaignId,
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      payload,
    }),
  );

export type Inbox = { name: string; data: unknown }[];

/**
 * Record the server → client live events a socket receives. Presence (`presence.*`, T2.37)
 * is a separate ephemeral stream and is left out unless asked for, so suites that count
 * game events are not affected by who joins.
 */
export function inbox(s: Socket, opts: { presence?: boolean } = {}): Inbox {
  const got: Inbox = [];
  s.onAny((name: string, data: unknown) => {
    if (!opts.presence && name.startsWith('presence.')) return;
    got.push({ name, data });
  });
  return got;
}

export async function until(cond: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 15));
  }
}
export const quiet = (ms = 250) => new Promise((r) => setTimeout(r, ms));

export function must<T>(v: T | null | undefined, what = 'value'): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}
