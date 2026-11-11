'use client';

import type { Point } from '@vtt/game-engine';
import {
  AccessChangedEvent,
  GameAck,
  LayerUpdatedEvent,
  OBJECT_EVENTS,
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
  type Snapshot,
} from '@vtt/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { authClient } from '../../lib/auth-client';
import { gameAccess, NotSignedInError } from '../../lib/game-access-client';
import { connectGameSocket } from '../../lib/game-socket';
import { publicConfig } from '../../lib/public-config';

/**
 * Live campaign view (T2.32, tokens T2.34; REALTIME_PROTOCOL.md §4.2, §10.2).
 *
 * - Joins the campaign room on every (re)connect and REPLACES the whole view with each
 *   snapshot — never merges — so nothing from an older, more privileged view lingers.
 * - Token events patch the current scene's token list; they are already projected for us.
 * - When access changes, or a command is refused as stale, the view is re-fetched.
 * - Drag previews are ephemeral: sent throttled, received as "ghosts".
 */

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'gone' | 'signed-out' | 'error';
export type AnyToken = ManagerToken | MemberToken;
export type AnyObject = ManagerSceneObject | MemberSceneObject;
export type CommandResult =
  | { ok: true; resourceVersion: number | null }
  | { ok: false; code: LiveErrorCode | 'TIMEOUT'; message: string };

const PREVIEW_EVERY_MS = 70;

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
  const socketRef = useRef<Socket | null>(null);
  const joinRef = useRef<() => Promise<void>>(async () => undefined);
  const lastPreview = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;

    const join = async () => {
      if (!socket || cancelled) return;
      try {
        const raw: unknown = await socket
          .timeout(10_000)
          .emitWithAck('campaign.join', { protocolVersion: 1, campaignId });
        if (cancelled) return;
        const ack = SnapshotAck.parse(raw);
        setGhosts(new Map());
        if (ack.ok) {
          setSnapshot(ack.snapshot);
          setStatus('live');
        } else {
          setSnapshot(null);
          setStatus(ack.error.code === 'NOT_FOUND' ? 'gone' : 'error');
        }
      } catch {
        if (!cancelled) setStatus('error');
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
          setStatus((s) => (s === 'signed-out' || s === 'gone' ? s : 'reconnecting'));
        });
        socket.on('scene.activated', (e: unknown) => {
          const ev = SceneActivatedEvent.safeParse(e);
          if (!cancelled && ev.success && ev.data.campaignId === campaignId) {
            setGhosts(new Map());
            setSnapshot(ev.data.snapshot);
          }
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
        socket.on('campaign.access_changed', (e: unknown) => {
          const ev = AccessChangedEvent.safeParse(e);
          if (cancelled || !ev.success || ev.data.campaignId !== campaignId) return;
          setSnapshot(null); // drop any privileged view first
          setGhosts(new Map());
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
        if (!cancelled) setStatus(e instanceof NotSignedInError ? 'signed-out' : 'error');
      });

    return () => {
      cancelled = true;
      socketRef.current = null;
      socket?.close();
    };
  }, [campaignId]);

  /** Send a durable command. A STALE_VERSION answer re-fetches the view automatically. */
  const command = useCallback(
    async (type: string, payload: unknown, expectedVersion?: number): Promise<CommandResult> => {
      const socket = socketRef.current;
      if (!socket?.connected) {
        return { ok: false, code: 'TIMEOUT', message: 'Not connected. Try again in a moment.' };
      }
      try {
        const raw: unknown = await socket.timeout(10_000).emitWithAck(type, {
          protocolVersion: 1,
          commandId: crypto.randomUUID(),
          campaignId,
          ...(expectedVersion !== undefined ? { expectedVersion: String(expectedVersion) } : {}),
          payload,
        });
        const ack = GameAck.parse(raw);
        if (ack.ok) {
          return {
            ok: true,
            resourceVersion: ack.resourceVersion !== undefined ? Number(ack.resourceVersion) : null,
          };
        }
        if (ack.error.code === 'STALE_VERSION') void joinRef.current();
        return { ok: false, code: ack.error.code, message: ack.error.message };
      } catch {
        void joinRef.current(); // outcome unknown: re-read the truth
        return {
          ok: false,
          code: 'TIMEOUT',
          message: 'The server did not answer. Your view has been refreshed.',
        };
      }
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

  /** Apply a confirmed change locally right away (the matching event confirms it again). */
  const patchToken = useCallback((id: string, patch: Partial<AnyToken>) => {
    setSnapshot((s) =>
      s
        ? withTokens(s, (ts) => ts.map((x) => (x.id === id ? ({ ...x, ...patch } as AnyToken) : x)))
        : s,
    );
  }, []);

  return { status, snapshot, ghosts, activate, command, preview, patchToken };
}
