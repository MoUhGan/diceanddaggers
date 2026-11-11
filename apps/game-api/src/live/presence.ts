/**
 * Member presence (T2.37, REALTIME_PROTOCOL.md §10.4). Ephemeral and in memory: who is at
 * the table right now. Never part of a snapshot, never a durable game record.
 *
 * - One entry per (campaign, person), aggregating every socket (tab) of that person.
 * - online: some socket sent a heartbeat (or joined) within `awayAfterMs`.
 * - away:   still connected, but no socket has done so for `awayAfterMs`.
 * - offline (the entry is removed):
 *     - the last socket's transport closed and `graceMs` passed without a new one, or
 *     - the last socket left the campaign room while still connected (leave, eviction
 *       after an access change): at once, no grace.
 * - `last_seen_at` is touched rarely: when a person comes online, at most every
 *   `lastSeenEveryMs` while present, and when they go offline.
 *
 * Status changes go to `changed`; time-based ones are found by `tick(now)`, which the
 * owner calls on a timer (fake clocks in tests).
 */

export type PresenceStatus = 'online' | 'away';
export type PresenceChange = PresenceStatus | 'offline';

export type PresenceTiming = {
  awayAfterMs: number;
  graceMs: number;
  lastSeenEveryMs: number;
  /** How often the owner should call `tick`. */
  sweepEveryMs: number;
};

export const DEFAULT_PRESENCE_TIMING: PresenceTiming = {
  awayAfterMs: 45_000,
  graceMs: 10_000,
  lastSeenEveryMs: 60_000,
  sweepEveryMs: 5_000,
};

export type PresenceSink = {
  changed(campaignId: string, profileId: string, status: PresenceChange): void;
  /** Record `last_seen_at`; fire-and-forget, failures are the sink's to log. */
  touch(campaignId: string, profileId: string): void;
};

type Entry = {
  /** socketId → time of its last heartbeat (or join). */
  sockets: Map<string, number>;
  status: PresenceStatus;
  /** Set while no socket is connected: the entry goes offline at this time. */
  goneAt: number | null;
  lastTouchedAt: number;
};

export class PresenceTracker {
  readonly #timing: PresenceTiming;
  readonly #sink: PresenceSink;
  readonly #campaigns = new Map<string, Map<string, Entry>>();
  readonly #bySocket = new Map<string, { campaignId: string; profileId: string }>();

  constructor(timing: PresenceTiming, sink: PresenceSink) {
    this.#timing = timing;
    this.#sink = sink;
  }

  /** A socket finished joining the campaign (counts as a heartbeat). */
  connect(campaignId: string, profileId: string, socketId: string, now: number): void {
    const prev = this.#bySocket.get(socketId);
    if (prev && (prev.campaignId !== campaignId || prev.profileId !== profileId)) {
      this.leave(socketId, now);
    }
    this.#bySocket.set(socketId, { campaignId, profileId });
    let people = this.#campaigns.get(campaignId);
    if (!people) {
      people = new Map();
      this.#campaigns.set(campaignId, people);
    }
    let e = people.get(profileId);
    if (!e) {
      e = { sockets: new Map(), status: 'online', goneAt: null, lastTouchedAt: now };
      people.set(profileId, e);
      e.sockets.set(socketId, now);
      this.#sink.changed(campaignId, profileId, 'online');
      this.#sink.touch(campaignId, profileId);
      return;
    }
    e.sockets.set(socketId, now);
    e.goneAt = null;
    this.#refresh(campaignId, profileId, e, now);
  }

  /** A heartbeat from a joined socket. Returns false if the socket is not tracked there. */
  beat(campaignId: string, socketId: string, now: number): boolean {
    const at = this.#bySocket.get(socketId);
    if (!at || at.campaignId !== campaignId) return false;
    const e = this.#campaigns.get(campaignId)?.get(at.profileId);
    if (!e) return false;
    e.sockets.set(socketId, now);
    this.#refresh(campaignId, at.profileId, e, now);
    return true;
  }

  /** The socket's transport is closing: offline only after the grace period. */
  disconnect(socketId: string, now: number): void {
    this.#drop(socketId, now, false);
  }

  /**
   * The socket left the campaign room while connected (leave, eviction): no grace. With
   * `campaignId`, only if the socket is tracked in that campaign.
   */
  leave(socketId: string, now: number, campaignId?: string): void {
    if (campaignId !== undefined && this.#bySocket.get(socketId)?.campaignId !== campaignId) return;
    this.#drop(socketId, now, true);
  }

  /** Time-based transitions: online → away, and grace expiry → offline. */
  tick(now: number): void {
    for (const [campaignId, people] of this.#campaigns) {
      for (const [profileId, e] of people) this.#refresh(campaignId, profileId, e, now);
    }
  }

  /** Everyone currently present in a campaign. */
  list(campaignId: string): { profileId: string; status: PresenceStatus }[] {
    return [...(this.#campaigns.get(campaignId) ?? [])].map(([profileId, e]) => ({
      profileId,
      status: e.status,
    }));
  }

  #drop(socketId: string, now: number, immediately: boolean): void {
    const at = this.#bySocket.get(socketId);
    if (!at) return;
    this.#bySocket.delete(socketId);
    const e = this.#campaigns.get(at.campaignId)?.get(at.profileId);
    if (!e) return;
    e.sockets.delete(socketId);
    if (e.sockets.size > 0) return this.#refresh(at.campaignId, at.profileId, e, now);
    if (immediately) return this.#offline(at.campaignId, at.profileId);
    e.goneAt = now + this.#timing.graceMs;
  }

  #refresh(campaignId: string, profileId: string, e: Entry, now: number): void {
    if (e.sockets.size === 0) {
      if (e.goneAt !== null && e.goneAt <= now) this.#offline(campaignId, profileId);
      return; // within the grace period the last known status stands
    }
    const last = Math.max(...e.sockets.values());
    const status: PresenceStatus = now - last < this.#timing.awayAfterMs ? 'online' : 'away';
    if (status !== e.status) {
      e.status = status;
      this.#sink.changed(campaignId, profileId, status);
    }
    if (status === 'online' && now - e.lastTouchedAt >= this.#timing.lastSeenEveryMs) {
      e.lastTouchedAt = now;
      this.#sink.touch(campaignId, profileId);
    }
  }

  #offline(campaignId: string, profileId: string): void {
    const people = this.#campaigns.get(campaignId);
    if (!people?.delete(profileId)) return;
    if (people.size === 0) this.#campaigns.delete(campaignId);
    this.#sink.changed(campaignId, profileId, 'offline');
    this.#sink.touch(campaignId, profileId);
  }
}
