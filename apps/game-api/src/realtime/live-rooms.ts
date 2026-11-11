import {
  CampaignJoinRequest,
  CampaignLeaveRequest,
  SceneActivateCommand,
  SceneViewRequest,
  type AccessChangedEvent,
  type GameAck,
  type LeaveAck,
  type LiveError,
  type LiveErrorCode,
  type SceneActivatedEvent,
  type SnapshotAck,
} from '@vtt/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Server, Socket } from 'socket.io';
import type { SceneCommands } from '../live/scene-commands.js';
import type { SnapshotStore } from '../live/snapshot-store.js';
import type { ActiveSessionsQuery } from '../security/session-lookup.js';
import { roomsOf } from './revocation-hub.js';

/**
 * Campaign rooms (REALTIME_PROTOCOL.md §4.2, §5, §8.1; MAP_ENGINE.md §7.2) — T2.32.
 *
 * - A socket subscribes to ONE campaign at a time (`campaign.join`; joining another
 *   leaves the first). It is then in `campaign:<id>`, and managers also in
 *   `campaign:<id>:dm`. Room membership is the subscription marker: the revocation hub
 *   (T1.17) removes sockets from these rooms after a membership change, which silently
 *   stops delivery and makes later `scene.view` calls fail with NOT_SUBSCRIBED.
 * - Every request re-checks the Better Auth session and resolves campaign access from the
 *   database (inside the snapshot loader / command transaction). Rooms are transport,
 *   never authorization.
 * - **Race-free join:** the socket enters the room and starts BUFFERING before the
 *   snapshot is read; after sending the snapshot, buffered deliveries newer than the
 *   snapshot's commit are sent and older ones dropped. A commit landing during the read
 *   is therefore either in the snapshot or delivered after it — never lost.
 * - Requests on one socket run strictly in order (per-socket queue).
 * - Single API process (one replica, ARCHITECTURE): room iteration uses the local adapter.
 */

export const LIVE_EVENTS = [
  'campaign.join',
  'campaign.leave',
  'scene.view',
  'scene.activate',
] as const;

type Pending = { version: number; send: () => void };

type Sub = {
  campaignId: string;
  profileId: string;
  /** Commit order of what this socket has been sent (snapshot or event). */
  seen: number;
  syncing: boolean;
  buffer: Pending[];
};

declare module 'socket.io' {
  interface SocketData {
    live?: Sub;
    liveQueue?: Promise<unknown>;
  }
}

export type LiveDeps = {
  snapshots: SnapshotStore;
  commands: SceneCommands;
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

const hasVersion = (p: unknown) =>
  typeof p === 'object' && p !== null && 'protocolVersion' in p && p.protocolVersion !== 1;

export type LiveRooms = {
  /** Attach the live handlers to one authenticated socket. */
  register(socket: Socket): void;
  /** After a committed scene change: a fresh projected snapshot to every subscriber. */
  sceneActivated(campaignId: string): Promise<void>;
};

export function createLiveRooms(io: Server, deps: LiveDeps): LiveRooms {
  const [roomOf, dmRoomOf] = [
    (id: string) => roomsOf(id)[0] as string,
    (id: string) => roomsOf(id)[1] as string,
  ];

  const subscribed = (socket: Socket, campaignId: string) =>
    socket.data.live?.campaignId === campaignId && socket.rooms.has(roomOf(campaignId));

  function leaveAll(socket: Socket) {
    const sub = socket.data.live;
    if (sub) for (const r of roomsOf(sub.campaignId)) void socket.leave(r);
    socket.data.live = undefined;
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

  /** Run socket requests one at a time, in arrival order. */
  function queued<T>(socket: Socket, fn: () => Promise<T>): Promise<T> {
    const run = (socket.data.liveQueue ?? Promise.resolve()).then(fn, fn);
    socket.data.liveQueue = run.catch(() => undefined);
    return run;
  }

  /**
   * Load a snapshot for this socket with buffering in force, send it via `ack`, then
   * flush newer buffered deliveries. The socket must already be in the campaign room.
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
    const r = await deps.snapshots.load(sub.campaignId, sub.profileId, sceneId);
    const flush = () => {
      const later = sub.buffer.filter((p) => p.version > sub.seen);
      sub.buffer = [];
      sub.syncing = false;
      for (const p of later) {
        sub.seen = Math.max(sub.seen, p.version);
        p.send();
      }
    };
    if (!subscribed(socket, sub.campaignId)) {
      // Evicted while the snapshot was being read: no view at all.
      leaveAll(socket);
      ack({ ok: false, error: err('NOT_FOUND', 'Not found.') });
      return;
    }
    if (r.kind !== 'ok') {
      if (mode === 'join') leaveAll(socket);
      else flush(); // a refused scene.view keeps the current subscription and view
      ack({ ok: false, error: err('NOT_FOUND', 'Not found.') });
      return;
    }
    if (r.manager) void socket.join(dmRoomOf(sub.campaignId));
    else void socket.leave(dmRoomOf(sub.campaignId));
    // The snapshot REPLACES the client's view, so it defines what this socket has seen.
    sub.seen = r.stateVersion;
    ack({ ok: true, snapshot: r.snapshot });
    flush();
  }

  function guard<T>(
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
          if (hasVersion(payload)) {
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

  const snapFail = (e: LiveError): SnapshotAck => ({ ok: false, error: e });

  async function sceneActivated(campaignId: string): Promise<void> {
    const ids = [...(io.sockets.adapter.rooms.get(roomOf(campaignId)) ?? [])];
    await Promise.all(
      ids.map(async (id) => {
        const socket = io.sockets.sockets.get(id);
        const sub = socket?.data.live;
        if (!socket || !sub || sub.campaignId !== campaignId) return;
        // Each viewer gets a fresh snapshot of the NEW active scene under CURRENT access.
        const r = await deps.snapshots.load(campaignId, sub.profileId, null);
        if (r.kind !== 'ok') {
          leaveAll(socket);
          socket.emit('campaign.access_changed', {
            campaignId,
            reason: 'membership_changed',
          } satisfies AccessChangedEvent);
          return;
        }
        const send = () => {
          if (!subscribed(socket, campaignId)) return;
          if (r.manager) void socket.join(dmRoomOf(campaignId));
          else void socket.leave(dmRoomOf(campaignId));
          socket.emit('scene.activated', {
            protocolVersion: 1,
            campaignId,
            snapshot: r.snapshot,
          } satisfies SceneActivatedEvent);
        };
        if (sub.syncing) {
          sub.buffer.push({ version: r.stateVersion, send });
        } else if (r.stateVersion > sub.seen) {
          sub.seen = r.stateVersion;
          send();
        }
      }),
    );
  }

  return {
    register(socket) {
      const profileId = () => socket.data.principal?.profileId ?? '';

      guard<SnapshotAck>(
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
            seen: 0,
            syncing: true,
            buffer: [],
          };
          // Fresh view: forget what was sent before (a reconnect may follow a role change).
          sub.seen = 0;
          socket.data.live = sub;
          await socket.join(roomOf(campaignId));
          await sync(socket, sub, req.data.sceneId ?? null, 'join', ack);
        },
        snapFail,
      );

      guard<SnapshotAck>(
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

      guard<LeaveAck>(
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

      guard<GameAck>(
        socket,
        'scene.activate',
        async (payload, ack) => {
          const cmd = SceneActivateCommand.safeParse(payload);
          if (!cmd.success) return ack({ ok: false, error: INVALID });
          const r = await deps.commands.activate(profileId(), cmd.data);
          if (r.kind === 'rejected') {
            return ack({
              ok: false,
              commandId: cmd.data.commandId,
              error: err(r.code, r.message, r.code === 'STALE_VERSION'),
            });
          }
          ack({
            ok: true,
            commandId: cmd.data.commandId,
            committedVersion: String(r.committedVersion),
            wasDuplicate: r.wasDuplicate,
          });
          // Post-commit fan-out; a duplicate already fanned out the first time.
          if (!r.wasDuplicate) await sceneActivated(cmd.data.campaignId);
        },
        (e) => ({ ok: false, error: e }),
      );
    },

    sceneActivated,
  };
}
