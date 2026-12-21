/**
 * Reconnect timing for the game socket (T2.36; tightened in T2.37).
 *
 * A held command (made while offline) waits `WAIT_FOR_LIVE_MS` for the view to be live
 * again. That must outlast the client's own worst case for getting back: one hanging
 * connection attempt (`CONNECT_TIMEOUT_MS`), the longest back-off before the next one
 * (`RECONNECT_DELAY_MAX_MS`), then the join and its snapshot (`JOIN_TIMEOUT_MS`).
 * Otherwise a move made just before the network returns is dropped with "Lost connection"
 * even though the connection comes back (found by the reconnect E2E under repetition).
 */
export const CONNECT_TIMEOUT_MS = 8_000;
export const RECONNECT_DELAY_MAX_MS = 10_000;
export const JOIN_TIMEOUT_MS = 10_000;
export const WAIT_FOR_LIVE_MS = 45_000;

/**
 * How long to wait before asking to join again after `failures` refusals in a row. The first
 * wait outlasts the server's join limit (one more every 2 s, REALTIME_PROTOCOL.md §11.2).
 */
export const retryDelayMs = (failures: number): number => Math.min(15_000, 2_500 * 2 ** failures);
