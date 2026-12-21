'use client';

import type { Point } from '@vtt/game-engine';
import {
  AccessChangedEvent,
  GameAck,
  LayerUpdatedEvent,
  OBJECT_EVENTS,
  PRESENCE_EVENTS,
  PresenceStateEvent,
  PresenceUpdatedEvent,
  FOG_EVENTS,
  MapPingEvent,
  MapTraceEvent,
  PING_EVENTS,
  TRACE_EVENTS,
  TRACE_MAX_POINTS,
  FogChangedEvent,
  COMBAT_EVENTS,
  CombatResponse,
  CombatUpdatedEvent,
  type CombatView,
  CHAT_EVENTS,
  ChatListResponse,
  ChatMessageEvent,
  type ChatMessage,
  ROLL_EVENTS,
  RollListResponse,
  RollRecordedEvent,
  type RollEntry,
  SceneObjectEvent,
  SceneObjectRemovedEvent,
  SceneActivatedEvent,
  SnapshotAck,
  TOKEN_EVENTS,
  TokenEvent,
  TokenPreviewEvent,
  TokenRemovedEvent,
  type LiveErrorCode,
  type ManagerSceneObject,
  type MemberSceneObject,
  type ManagerToken,
  type MemberToken,
  type PresenceStatus,
  type Snapshot,
} from '@vtt/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { authClient } from '../../lib/auth-client';
import { throwInitiative } from '../dice/dice-overlay';
import { callGameApi } from '../../lib/game-api';
import { gameAccess, NotSignedInError } from '../../lib/game-access-client';
import { connectGameSocket } from '../../lib/game-socket';
import { publicConfig } from '../../lib/public-config';
import { JOIN_TIMEOUT_MS, retryDelayMs } from './reconnect-timing';
import { sendReliably, type Ack, type Transport } from './reliable-command';

/**
 * Live campaign view (T2.32, tokens T2.34; REALTIME_PROTOCOL.md §4.2, §10.2).
 *
 * - Joins the campaign room on every (re)connect and REPLACES the whole view with each
 *   snapshot — never merges — so nothing from an older, more privileged view lingers.
 * - Token events patch the current scene's token list; they are already projected for us.
 * - When access changes, or a command is refused as stale, the view is re-fetched.
 * - Drag previews are ephemeral: sent throttled, received as "ghosts".
 * - Presence (T2.37) is ephemeral too: heartbeats while visible; the list is replaced on
 *   every join and cleared whenever the connection or access is lost.
 */

/**
 * Connection state machine (T2.36):
 *   connecting → syncing → live
 *   live → reconnecting (socket dropped; it re-authenticates with a fresh token) → syncing → live
 *   any → gone (no longer a member) | signed-out (session ended) | error (retrying)
 * "syncing" = joined, waiting for the full projected snapshot that REPLACES the view.
 */
export type LiveStatus =
  | 'connecting'
  | 'syncing'
  | 'live'
  | 'reconnecting'
  | 'gone'
  | 'signed-out'
  | 'error'
  /** A player whose character cannot play yet (T2.15 play gate): see the lobby. */
  | 'not-ready';
export type AnyToken = ManagerToken | MemberToken;
export type AnyObject = ManagerSceneObject | MemberSceneObject;
export type CommandResult =
  | { ok: true; resourceVersion: number | null; wasDuplicate: boolean }
  | { ok: false; code: LiveErrorCode | 'TIMEOUT'; message: string };

const PREVIEW_EVERY_MS = 70;
/** Presence heartbeat (T2.37): only while this tab is visible, so a hidden tab turns "away". */
const HEARTBEAT_EVERY_MS = 15_000;
/** Who is at the table: profileId → status. Anyone missing is offline. */
export type Presence = ReadonlyMap<string, PresenceStatus>;

function withTokens(s: Snapshot, f: (ts: AnyToken[]) => AnyToken[]): Snapshot {
  return s.view === 'manager'
    ? { ...s, tokens: f(s.tokens) as ManagerToken[] }
    : { ...s, tokens: f(s.tokens) as MemberToken[] };
}

function withObjects(s: Snapshot, f: (os: AnyObject[]) => AnyObject[]): Snapshot {
  return s.view === 'manager'
    ? { ...s, objects: f(s.objects) as ManagerSceneObject[] }
    : { ...s, objects: f(s.objects) as MemberSceneObject[] };
}

export function useCampaignLive(campaignId: string) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [ghosts, setGhosts] = useState<ReadonlyMap<string, Point>>(new Map());
  const [presence, setPresence] = useState<Presence>(new Map());
  /** Rolls this viewer may see, newest first (MVP-1). */
  const [rolls, setRolls] = useState<RollEntry[]>([]);
  /** Chat this viewer may read, newest first (MVP-2). */
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  /** The running combat as this viewer may see it (MVP-3). */
  const [combat, setCombat] = useState<CombatView | null>(null);
  const combatNow = useRef(combat);
  combatNow.current = combat;
  /** Pings on screen right now (MVP-5); each fades after a few seconds. */
  const [pings, setPings] = useState<{ id: number; sceneId: string; position: Point }[]>([]);
  const pingSeq = useRef(0);
  // Tracer (owner request 2026-12-19): other people's traced points go straight to whoever
  // listens (the map), never through React state; ours are sent in small batches.
  const traceListeners = useRef(new Set<(traceId: string, points: Point[]) => void>());
  const traceOut = useRef<{ sceneId: string; traceId: string; points: Point[] } | null>(null);
  const traceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const joinRef = useRef<() => Promise<void>>(async () => undefined);
  const lastPreview = useRef(0);
  /** Resolvers waiting for the next successful (re)sync. */
  const liveWaiters = useRef<(() => void)[]>([]);

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    // A failed join or start is tried again, a little later each time, until it works. (A
    // dropped connection is socket.io's to retry; its 'connect' joins again.)
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    const retryLater = (again: () => void) => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(again, retryDelayMs(failures));
      failures += 1;
    };

    const join = async () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      if (!socket?.connected || cancelled) return;
      setStatus((s) => (s === 'gone' || s === 'signed-out' ? s : 'syncing'));
      try {
        const raw: unknown = await socket
          .timeout(JOIN_TIMEOUT_MS)
          .emitWithAck('campaign.join', { protocolVersion: 1, campaignId });
        if (cancelled) return;
        const ack = SnapshotAck.parse(raw);
        setGhosts(new Map());
        if (ack.ok) {
          failures = 0;
          setSnapshot(ack.snapshot); // replaces the whole view
          setStatus('live');
          // The roll log is read separately; live events then add to it.
          callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/rolls`)
            .then(({ json }) => {
              if (!cancelled) setRolls((cur) => mergeRolls(RollListResponse.parse(json).data, cur));
            })
            .catch(() => undefined);
          callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/combat`)
            .then(({ json }) => {
              if (!cancelled) setCombat(CombatResponse.parse(json).data);
            })
            .catch(() => undefined);
          callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/chat`)
            .then(({ json }) => {
              if (!cancelled)
                setMessages((cur) => mergeById(ChatListResponse.parse(json).data, cur));
            })
            .catch(() => undefined);
          const waiting = liveWaiters.current;
          liveWaiters.current = [];
          for (const resolve of waiting) resolve();
        } else {
          setSnapshot(null);
          setStatus(
            ack.error.code === 'NOT_FOUND'
              ? 'gone'
              : ack.error.code === 'CHARACTER_REQUIRED'
                ? 'not-ready'
                : 'error',
          );
          if (ack.error.retryable) retryLater(() => void join());
        }
      } catch {
        if (cancelled || !socket.connected) return; // reconnecting: joins again by itself
        setStatus('error');
        retryLater(() => void join());
      }
    };
    joinRef.current = join;

    const onToken = (kind: 'upsert' | 'remove') => (e: unknown) => {
      if (cancelled) return;
      if (kind === 'upsert') {
        const ev = TokenEvent.safeParse(e);
        if (!ev.success || ev.data.campaignId !== campaignId) return;
        const t = ev.data.token;
        setSnapshot((s) =>
          s && s.scene?.id === ev.data.sceneId
            ? withTokens(s, (ts) =>
                ts.some((x) => x.id === t.id) ? ts.map((x) => (x.id === t.id ? t : x)) : [...ts, t],
              )
            : s,
        );
        clearGhost(t.id);
      } else {
        const ev = TokenRemovedEvent.safeParse(e);
        if (!ev.success || ev.data.campaignId !== campaignId) return;
        setSnapshot((s) =>
          s && s.scene?.id === ev.data.sceneId
            ? withTokens(s, (ts) => ts.filter((x) => x.id !== ev.data.tokenId))
            : s,
        );
        clearGhost(ev.data.tokenId);
      }
    };
    const clearGhost = (id: string) =>
      setGhosts((g) => {
        if (!g.has(id)) return g;
        const next = new Map(g);
        next.delete(id);
        return next;
      });

    const start = () =>
      authClient
        .getSession()
        .then(({ data }) => {
          if (!data) throw new NotSignedInError();
          return gameAccess.getToken();
        })
        .then(() => {
          if (cancelled) return;
          socket = connectGameSocket(publicConfig.gameApiUrl);
          socketRef.current = socket;
          socket.on('connect', () => void join());
          socket.on('disconnect', () => {
            if (cancelled) return;
            setGhosts(new Map());
            setPresence(new Map()); // unknown until the next join sends the full list
            setStatus((s) => (s === 'signed-out' || s === 'gone' ? s : 'reconnecting'));
          });
          socket.on('scene.activated', (e: unknown) => {
            const ev = SceneActivatedEvent.safeParse(e);
            if (!cancelled && ev.success && ev.data.campaignId === campaignId) {
              setGhosts(new Map());
              setSnapshot(ev.data.snapshot);
            }
          });
          socket.on(ROLL_EVENTS.recorded, (e: unknown) => {
            const ev = RollRecordedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setRolls((cur) => mergeRolls([ev.data.roll], cur));
          });
          // Players: a fresh filtered view after a fog change. Managers: just the new fog.
          socket.on(FOG_EVENTS.refreshed, (e: unknown) => {
            const ev = SceneActivatedEvent.safeParse(e);
            if (!cancelled && ev.success && ev.data.campaignId === campaignId) {
              setGhosts(new Map());
              setSnapshot(ev.data.snapshot);
            }
          });
          socket.on(FOG_EVENTS.changed, (e: unknown) => {
            const ev = FogChangedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setSnapshot((s) =>
              s?.scene && s.scene.id === ev.data.sceneId
                ? ({ ...s, scene: { ...s.scene, fog: ev.data.fog } } as Snapshot)
                : s,
            );
          });
          socket.on(TRACE_EVENTS.trace, (e: unknown) => {
            const ev = MapTraceEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            for (const fn of traceListeners.current) fn(ev.data.traceId, ev.data.points);
          });
          socket.on(PING_EVENTS.ping, (e: unknown) => {
            const ev = MapPingEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            const id = ++pingSeq.current;
            setPings((cur) => [
              ...cur.slice(-9),
              { id, sceneId: ev.data.sceneId, position: ev.data.position },
            ]);
            setTimeout(() => setPings((cur) => cur.filter((p) => p.id !== id)), 3000);
          });
          socket.on(COMBAT_EVENTS.updated, (e: unknown) => {
            const ev = CombatUpdatedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            const was = combatNow.current;
            setCombat(ev.data.combat);
            // The fight ended: the server keeps defeated creatures down; show them so at once.
            if (was && !ev.data.combat) {
              const down = new Set(
                was.combatants.flatMap((c) =>
                  c.tokenId &&
                  c.movement === null &&
                  c.deathSaves === null &&
                  (c.hp ? c.hp.current <= 0 : c.health === 'down')
                    ? [c.tokenId]
                    : [],
                ),
              );
              setSnapshot((s) =>
                s && down.size
                  ? ({
                      ...s,
                      tokens: s.tokens.map((t) => (down.has(t.id) ? { ...t, down: true } : t)),
                    } as Snapshot)
                  : s,
              );
            }
            if (ev.data.initiativeThrow?.length) throwInitiative(ev.data.initiativeThrow);
          });
          socket.on(CHAT_EVENTS.message, (e: unknown) => {
            const ev = ChatMessageEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setMessages((cur) => mergeById([ev.data.message], cur));
          });
          socket.on(TOKEN_EVENTS.created, onToken('upsert'));
          socket.on(TOKEN_EVENTS.moved, onToken('upsert'));
          socket.on(TOKEN_EVENTS.updated, onToken('upsert'));
          socket.on(TOKEN_EVENTS.deleted, onToken('remove'));
          // Map objects and layer locks (T2.35): already projected for us.
          const upsertObject = (e: unknown) => {
            const ev = SceneObjectEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            const o = ev.data.object;
            setSnapshot((s) =>
              s && s.scene?.id === ev.data.sceneId
                ? withObjects(s, (os) =>
                    os.some((x) => x.id === o.id)
                      ? os.map((x) => (x.id === o.id ? o : x))
                      : [...os, o],
                  )
                : s,
            );
          };
          socket.on(OBJECT_EVENTS.created, upsertObject);
          socket.on(OBJECT_EVENTS.updated, upsertObject);
          socket.on(OBJECT_EVENTS.deleted, (e: unknown) => {
            const ev = SceneObjectRemovedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setSnapshot((s) =>
              s && s.scene?.id === ev.data.sceneId
                ? withObjects(s, (os) => os.filter((x) => x.id !== ev.data.objectId))
                : s,
            );
          });
          socket.on(OBJECT_EVENTS.layerUpdated, (e: unknown) => {
            const ev = LayerUpdatedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setSnapshot((s) =>
              s?.scene && s.scene.id === ev.data.sceneId
                ? {
                    ...s,
                    scene: {
                      ...s.scene,
                      layers: s.scene.layers.map((l) =>
                        l.id === ev.data.layerId ? { ...l, isLocked: ev.data.isLocked } : l,
                      ),
                    },
                  }
                : s,
            );
          });
          socket.on(TOKEN_EVENTS.preview, (e: unknown) => {
            const ev = TokenPreviewEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            const { tokenId, position } = ev.data;
            if (position === null) clearGhost(tokenId);
            else setGhosts((g) => new Map(g).set(tokenId, position));
          });
          // Presence (T2.37): the full list after each join, then single changes.
          socket.on(PRESENCE_EVENTS.state, (e: unknown) => {
            const ev = PresenceStateEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setPresence(new Map(ev.data.members.map((m) => [m.profileId, m.status])));
          });
          socket.on(PRESENCE_EVENTS.updated, (e: unknown) => {
            const ev = PresenceUpdatedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            const { profileId, status } = ev.data;
            setPresence((p) => {
              const next = new Map(p);
              if (status === 'offline') next.delete(profileId);
              else next.set(profileId, status);
              return next;
            });
          });
          socket.on('campaign.access_changed', (e: unknown) => {
            const ev = AccessChangedEvent.safeParse(e);
            if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
            setSnapshot(null); // drop any privileged view first
            setGhosts(new Map());
            setPresence(new Map());
            setStatus('connecting');
            void join();
          });
          socket.on('session.revoked', () => {
            if (cancelled) return;
            setSnapshot(null);
            setStatus('signed-out');
          });
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          if (e instanceof NotSignedInError) {
            setStatus('signed-out');
            return;
          }
          setStatus('error');
          if (!socket) retryLater(() => void start());
        });
    void start();

    // Heartbeat only while the tab is visible; coming back sends one at once.
    const heartbeat = () => {
      if (cancelled || !socket?.connected || document.visibilityState !== 'visible') return;
      socket.emit(PRESENCE_EVENTS.heartbeat, { protocolVersion: 1, campaignId });
    };
    const beatTimer = setInterval(heartbeat, HEARTBEAT_EVERY_MS);
    document.addEventListener('visibilitychange', heartbeat);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(beatTimer);
      document.removeEventListener('visibilitychange', heartbeat);
      socketRef.current = null;
      socket?.close();
    };
  }, [campaignId]);

  /**
   * Send a durable command reliably (T2.36): one commandId per call; a lost answer is
   * retried with the SAME id after the view re-syncs, so it applies at most once.
   * STALE_VERSION or an unknown outcome re-fetch the view.
   */
  const command = useCallback(
    async (type: string, payload: unknown, expectedVersion?: number): Promise<CommandResult> => {
      const transport: Transport = {
        async send(t, envelope) {
          const socket = socketRef.current;
          if (!socket?.connected) throw new Error('offline'); // never buffer: wait, then resend
          return GameAck.parse(await socket.timeout(8_000).emitWithAck(t, envelope)) as Ack;
        },
        waitUntilLive: (ms) =>
          new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
              liveWaiters.current = liveWaiters.current.filter((f) => f !== done);
              reject(new Error('still offline'));
            }, ms);
            const done = () => {
              clearTimeout(timer);
              resolve();
            };
            liveWaiters.current.push(done);
          }),
        newId: () => crypto.randomUUID(),
      };
      const r = await sendReliably(transport, type, {
        campaignId,
        payload,
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      });
      if (r.ok)
        return { ok: true, resourceVersion: r.resourceVersion, wasDuplicate: r.wasDuplicate };
      if (r.code === 'STALE_VERSION' || r.unknown) void joinRef.current();
      return { ok: false, code: r.code as LiveErrorCode | 'TIMEOUT', message: r.message };
    },
    [campaignId],
  );

  /** DM: put a scene in play (or clear the table with null). Resolves to an error message or null. */
  const activate = useCallback(
    async (sceneId: string | null): Promise<string | null> => {
      const r = await command('scene.activate', { sceneId });
      return r.ok ? null : r.message;
    },
    [command],
  );

  /** Throttled ephemeral drag preview; `null` (drag ended) is always sent. */
  const preview = useCallback(
    (tokenId: string, position: Point | null) => {
      const socket = socketRef.current;
      if (!socket?.connected) return;
      const now = Date.now();
      if (position !== null && now - lastPreview.current < PREVIEW_EVERY_MS) return;
      lastPreview.current = now;
      socket.emit('token.dragPreview', { protocolVersion: 1, campaignId, tokenId, position });
    },
    [campaignId],
  );

  /** Point at a spot for everyone looking at this scene (no answer; may be rate-limited). */
  const ping = useCallback(
    (sceneId: string, position: Point) => {
      socketRef.current?.emit(PING_EVENTS.ping, {
        protocolVersion: 1,
        campaignId,
        sceneId,
        position,
      });
    },
    [campaignId],
  );

  /** Apply a confirmed change locally right away (the matching event confirms it again). */
  const patchToken = useCallback((id: string, patch: Partial<AnyToken>) => {
    setSnapshot((s) =>
      s
        ? withTokens(s, (ts) => ts.map((x) => (x.id === id ? ({ ...x, ...patch } as AnyToken) : x)))
        : s,
    );
  }, []);

  /** Send traced points: gathered for 80 ms, so a quick drag is a handful of messages. */
  const flushTrace = useCallback(() => {
    traceTimer.current = null;
    const out = traceOut.current;
    traceOut.current = null;
    if (!out?.points.length) return;
    socketRef.current?.volatile.emit(TRACE_EVENTS.trace, {
      protocolVersion: 1,
      campaignId,
      sceneId: out.sceneId,
      traceId: out.traceId,
      points: out.points.slice(-TRACE_MAX_POINTS),
    });
  }, [campaignId]);
  const sendTrace = useCallback(
    (sceneId: string, traceId: string, points: readonly Point[]) => {
      const cur = traceOut.current;
      if (cur && (cur.traceId !== traceId || cur.sceneId !== sceneId)) flushTrace();
      const next = traceOut.current ?? { sceneId, traceId, points: [] };
      next.points.push(...points);
      traceOut.current = next;
      if (next.points.length >= TRACE_MAX_POINTS) flushTrace();
      else traceTimer.current ??= setTimeout(flushTrace, 80);
    },
    [flushTrace],
  );
  /** Listen for other people's traces; returns the way to stop listening. */
  const onTrace = useCallback((fn: (traceId: string, points: Point[]) => void) => {
    traceListeners.current.add(fn);
    return () => {
      traceListeners.current.delete(fn);
    };
  }, []);

  return {
    status,
    snapshot,
    sendTrace,
    onTrace,
    ghosts,
    presence,
    rolls,
    messages,
    combat,
    pings,
    ping,
    activate,
    command,
    preview,
    patchToken,
  };
}

const mergeRolls = (a: RollEntry[], b: RollEntry[]) => mergeById(a, b);

/** Union by id, newest first, capped at 100. */
function mergeById<T extends { id: string; createdAt: string }>(a: T[], b: T[]): T[] {
  const byId = new Map<string, T>();
  for (const r of [...a, ...b]) byId.set(r.id, r);
  return [...byId.values()]
    .sort((x, y) => (x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : 0))
    .slice(0, 100);
}
