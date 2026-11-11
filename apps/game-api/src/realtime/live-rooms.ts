import {
  CampaignJoinRequest,
  CampaignLeaveRequest,
  SceneViewRequest,
  TOKEN_EVENTS,
  TokenDragPreview,
  type AccessChangedEvent,
  type GameAck,
  type LeaveAck,
  type LiveError,
  type LiveErrorCode,
  type Snapshot,
  type SnapshotAck,
  type TokenPreviewEvent,
} from '@vtt/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Server, Socket } from 'socket.io';
import type { ZodType } from 'zod';
import type { BaseCommand, CommandPipeline, CommandSpec } from '../live/command-pipeline.js';
import type { SnapshotStore } from '../live/snapshot-store.js';
import type { PreviewTarget } from '../live/token-commands.js';
import type { CampaignAccess } from '../security/capabilities.js';
import type { ActiveSessionsQuery } from '../security/session-lookup.js';
import { roomsOf } from './revocation-hub.js';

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
  | { kind: 'event'; name: string; payload: unknown }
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
    liveQueue?: Promise<unknown>;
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
  log: FastifyBaseLogger;
};

const err = (code: LiveErrorCode, message: string, retryable = false): LiveError => ({
  code,
  message,
  retryable,
});
const INVALID = err('INVALID_PAYLOAD', 'The request was not valid.');

const otherProtocol = (p: unknown) =>
  typeof p === 'object' && p !== null && 'protocolVersion' in p && p.protocolVersion !== 1;

export type LiveRooms = Publisher & {
  /** Attach the live handlers to one authenticated socket. */
  register(socket: Socket): void;
};

export function createLiveRooms(io: Server, deps: LiveDeps): LiveRooms {
  const commands = deps.commands;
  const roomOf = (id: string) => roomsOf(id)[0] as string;
  const dmRoomOf = (id: string) => roomsOf(id)[1] as string;

  const subscribed = (socket: Socket, campaignId: string) =>
    socket.data.live?.campaignId === campaignId && socket.rooms.has(roomOf(campaignId));

  function leaveAll(socket: Socket) {
    const sub = socket.data.live;
    if (sub) for (const r of roomsOf(sub.campaignId)) void socket.leave(r);
    socket.data.live = undefined;
  }

  function evict(socket: Socket, campaignId: string) {
    leaveAll(socket);
    socket.emit('campaign.access_changed', {
      campaignId,
      reason: 'membership_changed',
    } satisfies AccessChangedEvent);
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

  function on<T>(
    socket: Socket,
    name: string,
    handler: (payload: unknown, ack: (r: T) => void) => Promise<void>,
    fail: (e: LiveError) => T,
  ) {
    socket.on(name, (payload: unknown, ack?: unknown) => {
      if (typeof ack !== 'function') return; // every live request needs an answer channel
      const reply = ack as (r: T) => void;
      void queued(socket, async () => {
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
      });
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

  const snapFail = (e: LiveError): SnapshotAck => ({ ok: false, error: e });

  return {
    publish,

    register(socket) {
      const profileId = () => socket.data.principal?.profileId ?? '';

      on<SnapshotAck>(
        socket,
        'campaign.join',
        async (payload, ack) => {
          const req = CampaignJoinRequest.safeParse(payload);
          if (!req.success) return ack(snapFail(INVALID));
          const { campaignId } = req.data;
          if (socket.data.live && socket.data.live.campaignId !== campaignId) leaveAll(socket);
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
          await sync(socket, sub, req.data.sceneId, 'view', ack);
        },
        snapFail,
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
        );
      }
    },
  };
}
