/**
 * Reliable durable commands (REALTIME_PROTOCOL.md §6.2, §9.2 "unknown outcome", §10) — T2.36.
 *
 * One user intent = ONE commandId, generated once. If the answer is lost (timeout, or the
 * connection drops), the outcome is UNKNOWN — the server may or may not have committed. We
 * then wait until the connection is back and the view re-synced, and send the SAME command
 * (same id, same body) again. The server either applies it now, or recognizes it and
 * answers with the stored result (`wasDuplicate`) — never applying it twice.
 *
 * Pure logic with injected transport, so it is unit-tested without a socket.
 */
import { WAIT_FOR_LIVE_MS } from './reconnect-timing';

export type AckOk = {
  ok: true;
  committedVersion: string;
  resourceVersion?: string;
  wasDuplicate: boolean;
};
export type AckFail = { ok: false; error: { code: string; message: string; retryable: boolean } };
export type Ack = AckOk | AckFail;

export type Transport = {
  /** Send once; resolves with the server's answer, or rejects on timeout / disconnect. */
  send(type: string, envelope: Record<string, unknown>): Promise<Ack>;
  /** Resolves when connected AND re-synced (live), or rejects after `ms`. */
  waitUntilLive(ms: number): Promise<void>;
  newId(): string;
};

export type ReliableResult =
  | { ok: true; resourceVersion: number | null; wasDuplicate: boolean; attempts: number }
  | {
      ok: false;
      code: string;
      message: string;
      /** True when we never learned whether it applied (caller should re-sync). */
      unknown: boolean;
      attempts: number;
    };

export const MAX_ATTEMPTS = 3;
export { WAIT_FOR_LIVE_MS };

export async function sendReliably(
  t: Transport,
  type: string,
  body: { campaignId: string; payload: unknown; expectedVersion?: number },
): Promise<ReliableResult> {
  const envelope: Record<string, unknown> = {
    protocolVersion: 1,
    commandId: t.newId(), // once per intent; reused on every retry
    campaignId: body.campaignId,
    ...(body.expectedVersion !== undefined
      ? { expectedVersion: String(body.expectedVersion) }
      : {}),
    payload: body.payload,
  };
  for (let attempt = 1; ; attempt += 1) {
    try {
      const ack = await t.send(type, envelope);
      if (ack.ok) {
        return {
          ok: true,
          resourceVersion: ack.resourceVersion !== undefined ? Number(ack.resourceVersion) : null,
          wasDuplicate: ack.wasDuplicate,
          attempts: attempt,
        };
      }
      return {
        ok: false,
        code: ack.error.code,
        message: ack.error.message,
        unknown: false,
        attempts: attempt,
      };
    } catch {
      // Outcome unknown. Retry the SAME command once we are live again.
      if (attempt >= MAX_ATTEMPTS) break;
      try {
        await t.waitUntilLive(WAIT_FOR_LIVE_MS);
      } catch {
        return {
          ok: false,
          code: 'TIMEOUT',
          message: 'Lost connection to the game. Your view will refresh when it is back.',
          unknown: true,
          attempts: attempt,
        };
      }
    }
  }
  return {
    ok: false,
    code: 'TIMEOUT',
    message: 'The server did not answer. Your view has been refreshed; check before trying again.',
    unknown: true,
    attempts: MAX_ATTEMPTS,
  };
}
