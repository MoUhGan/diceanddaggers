import {
  CampaignJoinRequest,
  CampaignLeaveRequest,
  PRESENCE_EVENTS,
  PresenceHeartbeat,
  PresenceWatchRequest,
  SceneViewRequest,
  TOKEN_EVENTS,
  TokenDragPreview,
  MapPingRequest,
  MapTraceRequest,
  PING_EVENTS,
  TRACE_EVENTS,
  type MapPingEvent,
  type MapTraceEvent,
  type AccessChangedEvent,
  type GameAck,
  type LeaveAck,
  type LiveError,
  type LiveErrorCode,
  type PresenceStateEvent,
  type PresenceUpdatedEvent,
  type PresenceWatchAck,
  type Snapshot,
  type SnapshotAck,
  type TokenPreviewEvent,
} from '@vtt/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Server, Socket } from 'socket.io';
import type { ZodType } from 'zod';
import type { BaseCommand, CommandPipeline, CommandSpec } from '../live/command-pipeline.js';
import {
  DEFAULT_PRESENCE_TIMING,
  PresenceTracker,
  type PresenceChange,
  type PresenceTiming,
} from '../live/presence.js';
import type { SnapshotStore } from '../live/snapshot-store.js';
import type { PreviewTarget } from '../live/token-commands.js';
import type { CampaignAccess } from '../security/capabilities.js';
import type { ActiveSessionsQuery } from '../security/session-lookup.js';
import {
  DEFAULT_LIVE_RATE_LIMITS,
  RateLimiter,
  RefusalLog,
  type LiveRateLimits,
} from './rate-limits.js';
import { presenceRoomOf, roomsOf } from './revocation-hub.js';

type LimitName = 'move' | 'command' | 'preview' | 'join' | 'heartbeat';

/**
 * Campaign rooms and live commands (REALTIME_PROTOCOL.md §4.2, §5, §6.5, §8.1) — T2.32,
 * generalized in T2.33.
 *
 * Subscriptions
 * - A socket subscribes to ONE campaign (`campaign.join`; another join leaves the first):
 *   room `campaign:<id>`, managers also `campaign:<id>:dm`. Room membership IS the
 *   subscription: the revocation hub (T1.17) empties these rooms on access changes, which
 *   stops delivery at once.
 * - Every request re-checks the Better Auth session; access is resolved from the database
 *   (snapshot loader / command pipeline). Rooms are transport, never authorization.
 * - Requests on a socket run strictly in arrival order (per-socket request queue).
 *
 * Delivery (`publish`, after commit)
 * - A command's fan-out supplies a PROJECTOR: given one viewer (current access, viewed
 *   scene) it returns that viewer's message, a "send a fresh snapshot" instruction, or
 *   nothing. Projection runs per subscriber, at delivery time.
 * - Each socket has an ordered output chain, so its messages leave in commit order.
 * - While a socket is (re)syncing, deliveries are BUFFERED. The sync drains the chain,
 *   reads the snapshot, ACKs it, then delivers only buffered commits newer than the
 *   snapshot — projected against the NEW view. Nothing is lost, nothing doubles.
 * - Single API process (one replica): rooms are read from the local adapter.
 *
 * Presence (T2.37, §10.4)
 * - A socket counts once its join succeeded; `presence.heartbeat` keeps it fresh.
 * - Transport closing (`disconnecting`) → offline after a grace period; leaving the campaign
 *   room while connected (leave, access-change eviction — the adapter's `leave-room`) →
 *   offline at once.
 * - Changes go only to sockets subscribed AND authorized in that campaign, and to watchers.
 *
 * Presence watch (owner request 2026-12-18): online dots on every campaign page.
 * - `presence.watch` needs current membership (any role; no play gate) and sends only the
 *   presence list, never game state. The watching socket counts as present under its own
 *   key (`<socket id>#watch`), so a socket may watch and sit at the table at once.
 * - Watchers sit in `presence:<id>`; access changes empty that room like the campaign
 *   rooms (revocation hub), which ends the watch at once.
 */

/** What one subscriber is, for projection. */
export type Viewer = {
  profileId: string;
  access: CampaignAccess;
  manager: boolean;
  /** The scene this socket currently views (null = none). */
  sceneId: string | null;
  activeSceneId: string | null;
};

export type Emission =
  | {
      kind: 'event';
      name: string;
      payload: unknown;
      /** Further events from the same commit (e.g. a move that spent combat movement). */
      also?: { name: string; payload: unknown }[];
    }
  /** Replace this viewer's whole view with a fresh snapshot of the active scene. */
  | { kind: 'snapshot'; name: string };

export type Projector = (viewer: Viewer) => Emission | null;

export interface Publisher {
  publish(campaignId: string, committedVersion: number, project: Projector): void;
}

/** A durable command reachable over the socket: schema + pipeline spec + fan-out. */
export type LiveCommand = {
  event: string;
  run(
    pipeline: CommandPipeline,
    profileId: string,
    payload: unknown,
  ): Promise<{ ack: GameAck; fanout?: (p: Publisher) => void }>;
};

export function defineLiveCommand<C extends BaseCommand, D>(def: {
  schema: ZodType<C>;
  spec: CommandSpec<C, D>;
  /** Called once per newly committed command (never for duplicates). */
  fanout(p: Publisher, ctx: { cmd: C; committedVersion: number; data: D }): void;
}): LiveCommand {
  return {
    event: def.spec.type,
    async run(pipeline, profileId, payload) {
      const parsed = def.schema.safeParse(payload);
      if (!parsed.success) return { ack: { ok: false, error: INVALID } };
      const cmd = parsed.data;
      const r = await pipeline.run(def.spec, profileId, cmd);
      if (r.kind === 'rejected') {
        return {
          ack: {
            ok: false,
            commandId: cmd.commandId,
            error: err(r.code, r.message, r.code === 'STALE_VERSION'),
          },
        };
      }
      const ack: GameAck = {
        ok: true,
        commandId: cmd.commandId,
        committedVersion: String(r.committedVersion),
        ...(r.resourceVersion !== null ? { resourceVersion: String(r.resourceVersion) } : {}),
        wasDuplicate: r.wasDuplicate,
      };
      if (r.wasDuplicate) return { ack };
      return {
        ack,
        fanout: (p) => def.fanout(p, { cmd, committedVersion: r.committedVersion, data: r.data }),
      };
    },
  };
}

const SUBSCRIPTION_EVENTS = ['campaign.join', 'campaign.leave', 'scene.view'] as const;

export const liveEventNames = (commands: readonly LiveCommand[]) => [
  ...SUBSCRIPTION_EVENTS,
  TOKEN_EVENTS_IN.preview,
  PING_EVENTS.ping,
  TRACE_EVENTS.trace,
  PRESENCE_EVENTS.heartbeat,
  PRESENCE_EVENTS.watch,
  PRESENCE_EVENTS.unwatch,
  ...commands.map((c) => c.event),
];

/** Client → server ephemeral events. */
const TOKEN_EVENTS_IN = { preview: 'token.dragPreview' } as const;
/** At most ~15 drag previews per second per socket; extra ones are dropped. */
export const PREVIEW_MIN_INTERVAL_MS = 66;
/** How long a socket's "may preview this token" answer is reused. */
const PREVIEW_CACHE_MS = 2_000;

type Pending = { version: number; project: Projector };

type Sub = {
  campaignId: string;
  profileId: string;
  access: CampaignAccess | null;
  manager: boolean;
  sceneId: string | null;
  activeSceneId: string | null;
  /** Commit order of the view this socket holds. */
  seen: number;
  syncing: boolean;
  buffer: Pending[];
  /** Ordered output chain. */
  out: Promise<void>;
  lastPreviewAt: number;
  previewChain: Promise<void>;
  previews: Map<string, { until: number; target: PreviewTarget | null }>;
};

declare module 'socket.io' {
  interface SocketData {
    live?: Sub;
    /** The campaign whose presence this socket watches (owner request 2026-12-18). */
    watch?: { campaignId: string; profileId: string };
    liveQueue?: Promise<unknown>;
    /** Requests accepted but not yet answered (T2.38 cap). */
    livePending?: number;
  }
}

export type LiveDeps = {
  snapshots: SnapshotStore;
  pipeline: CommandPipeline;
  commands: readonly LiveCommand[];
  /** Drag-preview permission (T2.34); previews are ignored when absent. */
  previews?: (
    access: CampaignAccess,
    campaignId: string,
    tokenId: string,
  ) => Promise<PreviewTarget | null>;
  /** Per-request session check; omitted only in unit tests. */
  activeSessions?: ActiveSessionsQuery;
  /** Presence tuning and the `last_seen_at` writer (T2.37); defaults apply when absent. */
  presence?: PresenceDeps;
  /** Live-traffic limits (T2.38); defaults apply when absent. */
  rateLimits?: Partial<LiveRateLimits>;
  /**
   * The play gate (T2.15): who in a campaign may play, by the shared rule (§8.0 F). Members
   * not listed are not players (or not members) and are decided elsewhere. Absent → no gate.
   */
  playable?: (campaignId: string, profileId?: string) => Promise<Map<string, boolean>>;
  /** How often subscribed players are re-checked (waiver expiry, rule changes). */
  playRecheckMs?: number;
  log: FastifyBaseLogger;
};

export type PresenceDeps = {
  timing?: Partial<PresenceTiming>;
  touch?: (campaignId: string, profileId: string) => Promise<void>;
  /** Is this person a current member (any role)? Without it, watching is refused. */
  member?: (campaignId: string, profileId: string) => Promise<boolean>;
};

const err = (code: LiveErrorCode, message: string, retryable = false): LiveError => ({
  code,
  message,
  retryable,
});
const INVALID = err('INVALID_PAYLOAD', 'The request was not valid.');
const RATE_LIMITED = err('RATE_LIMITED', 'Too many requests. Slow down and try again.', true);
const CHARACTER_REQUIRED = err(
  'CHARACTER_REQUIRED',
  'Your character is not ready for play yet. Open the lobby to see what is missing.',
);

const otherProtocol = (p: unknown) =>
  typeof p === 'object' && p !== null && 'protocolVersion' in p && p.protocolVersion !== 1;

export type LiveRooms = Publisher & {
  /** Attach the live handlers to one authenticated socket. */
  register(socket: Socket): void;
  /** Stop background timers (server shutdown). */
  close(): void;
};

const CAMPAIGN_ROOM = /^campaign:([0-9a-f-]{36})$/i;
const PRESENCE_ROOM = /^presence:([0-9a-f-]{36})$/i;
/** A watching socket's own presence key, apart from its table subscription. */
const watchKey = (socketId: string) => `${socketId}#watch`;

export function createLiveRooms(io: Server, deps: LiveDeps): LiveRooms {
  const commands = deps.commands;
  const roomOf = (id: string) => roomsOf(id)[0] as string;
  const dmRoomOf = (id: string) => roomsOf(id)[1] as string;

  const subscribed = (socket: Socket, campaignId: string) =>
    socket.data.live?.campaignId === campaignId && socket.rooms.has(roomOf(campaignId));

  // ---- Presence (T2.37) ----
  const timing: PresenceTiming = { ...DEFAULT_PRESENCE_TIMING, ...deps.presence?.timing };
  /** Sockets subscribed to AND authorized in a campaign. */
  function audience(campaignId: string): Socket[] {
    const out = new Set<Socket>();
    for (const id of io.sockets.adapter.rooms.get(roomOf(campaignId)) ?? []) {
      const socket = io.sockets.sockets.get(id);
      const sub = socket?.data.live;
      if (socket && sub?.access && sub.campaignId === campaignId) out.add(socket);
    }
    for (const id of io.sockets.adapter.rooms.get(presenceRoomOf(campaignId)) ?? []) {
      const socket = io.sockets.sockets.get(id);
      if (socket?.data.watch?.campaignId === campaignId) out.add(socket);
    }
    return [...out];
  }
  const presence = new PresenceTracker(timing, {
    changed(campaignId: string, profileId: string, status: PresenceChange) {
      const event: PresenceUpdatedEvent = { protocolVersion: 1, campaignId, profileId, status };
      for (const socket of audience(campaignId)) socket.emit(PRESENCE_EVENTS.updated, event);
    },
    touch(campaignId: string, profileId: string) {
      deps.presence?.touch?.(campaignId, profileId).catch((e: unknown) => {
        deps.log.warn({ err: e }, 'last_seen_at update failed');
      });
    },
  });
  // Every way out of a campaign room (leave, switching campaigns, revocation eviction).
  // A closing transport is handled first by `disconnecting` (with grace), so it is no
  // longer tracked by the time the adapter reports its room departures.
  io.sockets.adapter.on('leave-room', (room: string, socketId: string) => {
    const m = CAMPAIGN_ROOM.exec(room);
    if (m?.[1]) presence.leave(socketId, Date.now(), m[1]);
    const w = PRESENCE_ROOM.exec(room);
    if (w?.[1]) {
      presence.leave(watchKey(socketId), Date.now(), w[1]);
      const socket = io.sockets.sockets.get(socketId);
      if (socket?.data.watch?.campaignId === w[1]) socket.data.watch = undefined;
    }
  });
  // ---- Rate limits (T2.38, §11.2) ----
  const limits: LiveRateLimits = { ...DEFAULT_LIVE_RATE_LIMITS, ...deps.rateLimits };
  const limiters: Record<LimitName, RateLimiter> = {
    move: new RateLimiter(limits.move),
    command: new RateLimiter(limits.command),
    preview: new RateLimiter(limits.preview),
    join: new RateLimiter(limits.join),
    heartbeat: new RateLimiter(limits.heartbeat),
  };
  const refusals = new RefusalLog();

  const sweeper = setInterval(() => {
    const now = Date.now();
    presence.tick(now);
    for (const l of Object.values(limiters)) l.prune(now);
  }, timing.sweepEveryMs);
  sweeper.unref();
  let rechecking = false;
  const rechecker = setInterval(() => {
    if (rechecking) return; // never overlap slow checks
    rechecking = true;
    recheckPlayers()
      .catch((e: unknown) => deps.log.error({ err: e }, 'play eligibility recheck failed'))
      .finally(() => {
        rechecking = false;
      });
  }, deps.playRecheckMs ?? 15_000);
  rechecker.unref();

  function presenceJoined(socket: Socket, sub: Sub) {
    presence.connect(sub.campaignId, sub.profileId, socket.id, Date.now());
    const state: PresenceStateEvent = {
      protocolVersion: 1,
      campaignId: sub.campaignId,
      members: presence.list(sub.campaignId),
    };
    socket.emit(PRESENCE_EVENTS.state, state);
  }

  function heartbeat(socket: Socket, payload: unknown) {
    const req = PresenceHeartbeat.safeParse(payload);
    if (!req.success) return;
    const { campaignId } = req.data;
    const atTable = !!socket.data.live?.access && subscribed(socket, campaignId);
    const watching =
      socket.data.watch?.campaignId === campaignId && socket.rooms.has(presenceRoomOf(campaignId));
    if (!atTable && !watching) return;
    if (!allowed(socket, 'heartbeat', socket.id, PRESENCE_EVENTS.heartbeat)) return;
    const now = Date.now();
    if (atTable) presence.beat(campaignId, socket.id, now);
    if (watching) presence.beat(campaignId, watchKey(socket.id), now);
  }

  function leaveAll(socket: Socket) {
    const sub = socket.data.live;
    if (sub) for (const r of roomsOf(sub.campaignId)) void socket.leave(r);
    socket.data.live = undefined;
  }

  function evict(
    socket: Socket,
    campaignId: string,
    reason: AccessChangedEvent['reason'] = 'membership_changed',
  ) {
    leaveAll(socket);
    socket.emit('campaign.access_changed', { campaignId, reason } satisfies AccessChangedEvent);
  }

  /** May this person play in this campaign right now? (true for non-players/non-members.) */
  async function mayPlay(campaignId: string, profileId: string): Promise<boolean> {
    if (!deps.playable) return true;
    return (await deps.playable(campaignId, profileId)).get(profileId) ?? true;
  }

  /**
   * Re-check every subscribed PLAYER (T2.15): catches what has no event of its own — a
   * waiver expiring, the DM changing the campaign's character rules. One query per campaign.
   */
  async function recheckPlayers(): Promise<void> {
    if (!deps.playable) return;
    const byCampaign = new Map<string, Socket[]>();
    for (const socket of io.sockets.sockets.values()) {
      const sub = socket.data.live;
      if (!sub?.access || sub.access.role !== 'player' || !subscribed(socket, sub.campaignId))
        continue;
      byCampaign.set(sub.campaignId, [...(byCampaign.get(sub.campaignId) ?? []), socket]);
    }
    for (const [campaignId, sockets] of byCampaign) {
      const ok = await deps.playable(campaignId);
      for (const socket of sockets) {
        const who = socket.data.live?.profileId ?? '';
        if (ok.get(who) === false) evict(socket, campaignId, 'play_eligibility');
      }
    }
  }

  /** Adopt a freshly loaded snapshot as this socket's view. */
  function adopt(
    socket: Socket,
    sub: Sub,
    r: { snapshot: Snapshot; stateVersion: number; manager: boolean; access: CampaignAccess },
  ) {
    sub.access = r.access;
    sub.manager = r.manager;
    sub.sceneId = r.snapshot.scene?.id ?? null;
    sub.activeSceneId =
      r.snapshot.view === 'manager' ? r.snapshot.activeSceneId : (r.snapshot.scene?.id ?? null);
    sub.seen = r.stateVersion;
    if (r.manager) void socket.join(dmRoomOf(sub.campaignId));
    else void socket.leave(dmRoomOf(sub.campaignId));
  }

  /** Deliver one commit to one live (not syncing) socket. Runs on the output chain. */
  async function deliver(socket: Socket, sub: Sub, p: Pending): Promise<void> {
    if (p.version <= sub.seen || !subscribed(socket, sub.campaignId) || !sub.access) return;
    const e = p.project({
      profileId: sub.profileId,
      access: sub.access,
      manager: sub.manager,
      sceneId: sub.sceneId,
      activeSceneId: sub.activeSceneId,
    });
    sub.seen = p.version;
    if (!e) return;
    if (e.kind === 'event') {
      socket.emit(e.name, e.payload);
      for (const x of e.also ?? []) socket.emit(x.name, x.payload);
      return;
    }
    const r = await deps.snapshots.load(sub.campaignId, sub.profileId, null);
    if (!subscribed(socket, sub.campaignId)) return;
    if (r.kind !== 'ok') return evict(socket, sub.campaignId);
    adopt(socket, sub, r);
    socket.emit(e.name, { protocolVersion: 1, campaignId: sub.campaignId, snapshot: r.snapshot });
  }

  const chain = (sub: Sub, fn: () => Promise<void>) => {
    sub.out = sub.out.then(fn).catch((e: unknown) => {
      deps.log.error({ err: e }, 'live delivery failed');
    });
    return sub.out;
  };

  function publish(campaignId: string, committedVersion: number, project: Projector): void {
    for (const id of io.sockets.adapter.rooms.get(roomOf(campaignId)) ?? []) {
      const socket = io.sockets.sockets.get(id);
      const sub = socket?.data.live;
      if (!socket || !sub || sub.campaignId !== campaignId) continue;
      sub.previews.clear(); // any commit may change who may preview what
      const p = { version: committedVersion, project };
      if (sub.syncing) sub.buffer.push(p);
      else void chain(sub, () => deliver(socket, sub, p));
    }
  }

  /**
   * (Re)build this socket's view: buffer new commits, drain in-flight deliveries, load the
   * snapshot, ACK it, then deliver only newer buffered commits (projected on the new view).
   */
  async function sync(
    socket: Socket,
    sub: Sub,
    sceneId: string | null,
    mode: 'join' | 'view',
    ack: (r: SnapshotAck) => void,
  ): Promise<void> {
    sub.syncing = true;
    sub.buffer = [];
    await sub.out;
    const r = await deps.snapshots.load(sub.campaignId, sub.profileId, sceneId);
    const flush = () => {
      const later = sub.buffer.sort((a, b) => a.version - b.version);
      sub.buffer = [];
      sub.syncing = false;
      for (const p of later) void chain(sub, () => deliver(socket, sub, p));
    };
    if (!subscribed(socket, sub.campaignId)) {
      leaveAll(socket); // evicted while the snapshot was being read
      ack({ ok: false, error: err('NOT_FOUND', 'Not found.') });
      return;
    }
    if (r.kind !== 'ok') {
      if (mode === 'join') leaveAll(socket);
      else flush(); // a refused scene.view keeps the current subscription and view
      ack({ ok: false, error: err('NOT_FOUND', 'Not found.') });
      return;
    }
    adopt(socket, sub, r);
    ack({ ok: true, snapshot: r.snapshot });
    if (mode === 'join') presenceJoined(socket, sub);
    flush();
  }

  async function sessionOk(socket: Socket): Promise<boolean> {
    const p = socket.data.principal;
    if (!p || p.expiresAt <= Date.now()) return false;
    if (!deps.activeSessions) return true;
    const active = await deps.activeSessions([
      { sessionId: p.sessionId, authUserId: p.authUserId },
    ]);
    return active.has(p.sessionId);
  }

  function queued<T>(socket: Socket, fn: () => Promise<T>): Promise<T> {
    const run = (socket.data.liveQueue ?? Promise.resolve()).then(fn, fn);
    socket.data.liveQueue = run.catch(() => undefined);
    return run;
  }

  /** Refuse (and log, rate-limited) when `limiter` has no token for `key`. */
  function allowed(socket: Socket, limit: LimitName, key: string, event: string): boolean {
    const now = Date.now();
    if (limiters[limit].take(key, now)) return true;
    if (refusals.shouldLog(`${limit}:${key}`, now)) {
      deps.log.warn(
        { event, limit, socketId: socket.id, profileId: socket.data.principal?.profileId },
        'live rate limit exceeded',
      );
    }
    return false;
  }

  function on<T>(
    socket: Socket,
    name: string,
    handler: (payload: unknown, ack: (r: T) => void) => Promise<void>,
    fail: (e: LiveError) => T,
    limit?: LimitName,
  ) {
    socket.on(name, (payload: unknown, ack?: unknown) => {
      if (typeof ack !== 'function') return; // every live request needs an answer channel
      const reply = ack as (r: T) => void;
      // Checked BEFORE queuing, so a flood costs neither memory nor database work (§11.2).
      const pending = socket.data.livePending ?? 0;
      if (pending >= limits.maxPendingPerSocket) {
        if (refusals.shouldLog(`pending:${socket.id}`, Date.now())) {
          deps.log.warn({ event: name, socketId: socket.id }, 'live request queue full');
        }
        reply(fail(RATE_LIMITED));
        return;
      }
      const who = socket.data.principal?.profileId ?? socket.id;
      // Every campaign page watches presence: that must not use up the person's table joins.
      const key = name === PRESENCE_EVENTS.watch ? `watch:${who}` : who;
      if (limit && !allowed(socket, limit, key, name)) {
        reply(fail(RATE_LIMITED));
        return;
      }
      socket.data.livePending = pending + 1;
      void queued(socket, async () => {
        try {
          await run();
        } finally {
          socket.data.livePending = (socket.data.livePending ?? 1) - 1;
        }
      });
      async function run() {
        try {
          if (otherProtocol(payload)) {
            reply(fail(err('UNSUPPORTED_PROTOCOL', 'Unsupported protocol version.')));
            return;
          }
          if (!(await sessionOk(socket))) {
            reply(fail(err('UNAUTHENTICATED', 'Sign in to continue.')));
            socket.emit('session.revoked', { reason: 'SESSION_ENDED' });
            socket.disconnect(true);
            return;
          }
          await handler(payload, reply);
        } catch (e: unknown) {
          deps.log.error({ err: e, event: name, socketId: socket.id }, 'live request failed');
          reply(fail(err('INTERNAL_ERROR', 'Something went wrong.', true)));
        }
      }
    });
  }

  /**
   * `token.dragPreview` (REALTIME_PROTOCOL.md §6.4, MAP_ENGINE.md §8): only from a socket
   * subscribed to the campaign and viewing the token's scene, only for a token it may move,
   * throttled; sent volatile to the OTHER sockets viewing that scene who may see the token.
   */
  async function preview(socket: Socket, payload: unknown): Promise<void> {
    if (!deps.previews) return;
    const req = TokenDragPreview.safeParse(payload);
    if (!req.success) return;
    const sub = socket.data.live;
    const { campaignId, tokenId, position } = req.data;
    if (!sub?.access || !subscribed(socket, campaignId) || sub.syncing) return;
    const now = Date.now();
    // Throttle synchronously, so dropped packets never queue up.
    if (position !== null && now - sub.lastPreviewAt < PREVIEW_MIN_INTERVAL_MS) return;
    // Per person across all their tabs (T2.38). The end-of-drag `null` is never dropped,
    // or a ghost would stay on other screens.
    if (position !== null && !allowed(socket, 'preview', sub.profileId, TOKEN_EVENTS_IN.preview)) {
      return;
    }
    sub.lastPreviewAt = now;
    // One drag's packets must leave in order (the final `null` last), even when the first
    // one waits for the permission lookup: run them on a per-socket chain.
    sub.previewChain = sub.previewChain
      .then(() => sendPreview(socket, sub, campaignId, tokenId, position))
      .catch((e: unknown) =>
        deps.log.error({ err: e, socketId: socket.id }, 'drag preview failed'),
      );
    return sub.previewChain;
  }

  async function sendPreview(
    socket: Socket,
    sub: Sub,
    campaignId: string,
    tokenId: string,
    position: TokenPreviewEvent['position'],
  ): Promise<void> {
    if (!deps.previews || !sub.access || !subscribed(socket, campaignId)) return;
    const now = Date.now();
    const key = tokenId.toLowerCase();
    let cached = sub.previews.get(key);
    if (!cached || cached.until <= now) {
      cached = {
        until: now + PREVIEW_CACHE_MS,
        target: await deps.previews(sub.access, campaignId, key),
      };
      sub.previews.set(key, cached);
    }
    const target = cached.target;
    if (!target || target.sceneId !== sub.sceneId) return;
    const event: TokenPreviewEvent = {
      protocolVersion: 1,
      campaignId,
      sceneId: target.sceneId,
      tokenId: key,
      position,
    };
    for (const id of io.sockets.adapter.rooms.get(roomOf(campaignId)) ?? []) {
      if (id === socket.id) continue;
      const other = io.sockets.sockets.get(id);
      const o = other?.data.live;
      if (!other || !o || o.campaignId !== campaignId || o.syncing) continue;
      if (o.sceneId !== target.sceneId) continue;
      if (!o.manager && !(target.memberVisible && o.activeSceneId === target.sceneId)) continue;
      // Intermediate positions may be dropped when a client is slow (volatile); the
      // end-of-drag `null` must arrive, or a ghost would stay on that screen.
      if (position === null) other.emit(TOKEN_EVENTS.preview, event);
      else other.volatile.emit(TOKEN_EVENTS.preview, event);
    }
  }

  /**
   * Map ping (MVP-5): to everyone looking at that scene, the sender included. Players and
   * co-DMs may ping only the scene in play; spectators never. Burst 10, then 1 per 2 s.
   */
  function ping(socket: Socket, payload: unknown): void {
    const req = MapPingRequest.safeParse(payload);
    if (!req.success) return;
    const sub = socket.data.live;
    const { campaignId, sceneId, position } = req.data;
    if (!sub?.access || !subscribed(socket, campaignId) || sub.syncing) return;
    if (sub.access.role === 'spectator') return;
    const scene = sceneId.toLowerCase();
    if (sub.sceneId !== scene || (!sub.manager && sub.activeSceneId !== scene)) return;
    if (!allowed(socket, 'join', `ping:${sub.profileId}`, PING_EVENTS.ping)) return;
    const event: MapPingEvent = {
      protocolVersion: 1,
      campaignId,
      sceneId: scene,
      position,
      fromProfileId: sub.profileId,
    };
    for (const id of io.sockets.adapter.rooms.get(roomOf(campaignId)) ?? []) {
      const other = io.sockets.sockets.get(id);
      const o = other?.data.live;
      if (!other || !o || o.campaignId !== campaignId || o.syncing || o.sceneId !== scene) continue;
      if (!o.manager && o.activeSceneId !== scene) continue;
      other.volatile.emit(PING_EVENTS.ping, event);
    }
  }

  /**
   * Map tracer (owner request 2026-12-19): the DM's glowing line, to everyone else looking at
   * that scene. Scene managers only; never stored; shares the drag-preview rate limit.
   */
  function trace(socket: Socket, payload: unknown): void {
    const req = MapTraceRequest.safeParse(payload);
    if (!req.success) return;
    const sub = socket.data.live;
    const { campaignId, sceneId, traceId, points } = req.data;
    if (!sub?.access || !subscribed(socket, campaignId) || sub.syncing || !sub.manager) return;
    const scene = sceneId.toLowerCase();
    if (sub.sceneId !== scene) return;
    if (!allowed(socket, 'preview', `trace:${sub.profileId}`, TRACE_EVENTS.trace)) return;
    const event: MapTraceEvent = {
      protocolVersion: 1,
      campaignId,
      sceneId: scene,
      traceId,
      points,
      fromProfileId: sub.profileId,
    };
    for (const id of io.sockets.adapter.rooms.get(roomOf(campaignId)) ?? []) {
      if (id === socket.id) continue; // the sender draws its own line
      const other = io.sockets.sockets.get(id);
      const o = other?.data.live;
      if (!other || !o || o.campaignId !== campaignId || o.syncing || o.sceneId !== scene) continue;
      if (!o.manager && o.activeSceneId !== scene) continue;
      other.volatile.emit(TRACE_EVENTS.trace, event);
    }
  }

  const snapFail = (e: LiveError): SnapshotAck => ({ ok: false, error: e });

  return {
    publish,

    close() {
      clearInterval(sweeper);
      clearInterval(rechecker);
    },

    register(socket) {
      const profileId = () => socket.data.principal?.profileId ?? '';

      // Presence (T2.37): heartbeats carry no ACK and are never stored.
      socket.on(PRESENCE_EVENTS.heartbeat, (payload: unknown) => heartbeat(socket, payload));
      socket.on('disconnecting', () => {
        const now = Date.now();
        presence.disconnect(socket.id, now);
        presence.disconnect(watchKey(socket.id), now);
      });

      // Presence watch (owner request 2026-12-18): who is online, on every campaign page.
      const watchFail = (e: LiveError): PresenceWatchAck => ({ ok: false, error: e });
      on<PresenceWatchAck>(
        socket,
        PRESENCE_EVENTS.watch,
        async (payload, ack) => {
          const req = PresenceWatchRequest.safeParse(payload);
          if (!req.success) return ack(watchFail(INVALID));
          const { campaignId } = req.data;
          const prev = socket.data.watch;
          if (prev && prev.campaignId !== campaignId) {
            await socket.leave(presenceRoomOf(prev.campaignId));
          }
          const member = deps.presence?.member;
          if (!member || !(await member(campaignId, profileId()))) {
            if (socket.data.watch?.campaignId === campaignId) {
              await socket.leave(presenceRoomOf(campaignId));
            }
            return ack(watchFail(err('NOT_FOUND', 'Not found.')));
          }
          socket.data.watch = { campaignId, profileId: profileId() };
          await socket.join(presenceRoomOf(campaignId));
          presence.connect(campaignId, profileId(), watchKey(socket.id), Date.now());
          ack({ ok: true, members: presence.list(campaignId) });
        },
        watchFail,
        'join',
      );
      on<LeaveAck>(
        socket,
        PRESENCE_EVENTS.unwatch,
        async (payload, ack) => {
          const req = PresenceWatchRequest.safeParse(payload);
          if (!req.success) return ack({ ok: false, error: INVALID });
          if (socket.data.watch?.campaignId === req.data.campaignId) {
            await socket.leave(presenceRoomOf(req.data.campaignId));
          }
          ack({ ok: true });
        },
        (e) => ({ ok: false, error: e }),
      );

      on<SnapshotAck>(
        socket,
        'campaign.join',
        async (payload, ack) => {
          const req = CampaignJoinRequest.safeParse(payload);
          if (!req.success) return ack(snapFail(INVALID));
          const { campaignId } = req.data;
          if (socket.data.live && socket.data.live.campaignId !== campaignId) leaveAll(socket);
          // The play gate (T2.15): no subscription, no snapshot without an eligible character.
          if (!(await mayPlay(campaignId, profileId()))) {
            if (socket.data.live?.campaignId === campaignId) leaveAll(socket);
            return ack(snapFail(CHARACTER_REQUIRED));
          }
          const sub: Sub = socket.data.live ?? {
            campaignId,
            profileId: profileId(),
            access: null,
            manager: false,
            sceneId: null,
            activeSceneId: null,
            seen: 0,
            syncing: true,
            buffer: [],
            out: Promise.resolve(),
            lastPreviewAt: 0,
            previewChain: Promise.resolve(),
            previews: new Map(),
          };
          socket.data.live = sub;
          await socket.join(roomOf(campaignId));
          await sync(socket, sub, req.data.sceneId ?? null, 'join', ack);
        },
        snapFail,
        'join',
      );

      on<SnapshotAck>(
        socket,
        'scene.view',
        async (payload, ack) => {
          const req = SceneViewRequest.safeParse(payload);
          if (!req.success) return ack(snapFail(INVALID));
          const sub = socket.data.live;
          if (!sub || !subscribed(socket, req.data.campaignId)) {
            return ack(snapFail(err('NOT_SUBSCRIBED', 'Join the campaign first.', true)));
          }
          if (!(await mayPlay(req.data.campaignId, sub.profileId))) {
            evict(socket, req.data.campaignId, 'play_eligibility');
            return ack(snapFail(CHARACTER_REQUIRED));
          }
          await sync(socket, sub, req.data.sceneId, 'view', ack);
        },
        snapFail,
        'join',
      );

      on<LeaveAck>(
        socket,
        'campaign.leave',
        async (payload, ack) => {
          const req = CampaignLeaveRequest.safeParse(payload);
          if (!req.success) return ack({ ok: false, error: INVALID });
          if (socket.data.live?.campaignId === req.data.campaignId) leaveAll(socket);
          ack({ ok: true });
        },
        (e) => ({ ok: false, error: e }),
      );

      socket.on(PING_EVENTS.ping, (payload: unknown) => ping(socket, payload));
      socket.on(TRACE_EVENTS.trace, (payload: unknown) => trace(socket, payload));

      // Ephemeral drag preview: no ACK, never stored, dropped when slow (volatile).
      socket.on(TOKEN_EVENTS_IN.preview, (payload: unknown) => {
        void preview(socket, payload).catch((e: unknown) =>
          deps.log.error({ err: e, socketId: socket.id }, 'drag preview failed'),
        );
      });

      for (const command of commands) {
        on<GameAck>(
          socket,
          command.event,
          async (payload, ack) => {
            const { ack: answer, fanout } = await command.run(deps.pipeline, profileId(), payload);
            ack(answer); // only after commit (the pipeline has returned)
            fanout?.({ publish });
          },
          (e) => ({ ok: false, error: e }),
          // Refused before the pipeline: nothing is committed, so the same commandId may
          // be sent again later and applies once.
          command.event === 'token.move' ? 'move' : 'command',
        );
      }
    },
  };
}
