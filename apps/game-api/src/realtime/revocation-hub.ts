import type { Server } from 'socket.io';

/**
 * Post-commit revocation fan-out (T1.17, AUTH_AND_PERMISSIONS.md §6.3/§9,
 * REALTIME_PROTOCOL.md §4).
 *
 * REST mutations call this AFTER their transaction commits. It removes the affected
 * sockets from that campaign's rooms and tells them to resynchronize; the client then
 * re-reads what it may see through the normal, fully authorized REST/`campaign.join`
 * paths. The notice carries no role, grant or other campaign data.
 *
 * Campaign rooms (`campaign:<id>`, `campaign:<id>:dm`) are joined from Phase 2
 * (`campaign.join`); eviction is wired now so it is in force from the first room.
 * Each socket is in `profile:<id>` and `session:<sid>` from its handshake.
 */

export type AccessChangeReason =
  'membership_changed' | 'campaign_archived' | 'campaign_deleted' | 'play_eligibility';

export type AccessChanged = { campaignId: string; reason: AccessChangeReason };

export interface RevocationHub {
  /** The listed people's access to the campaign changed (role, grants, removal, leave). */
  membersChanged(campaignId: string, profileIds: readonly string[]): void;
  /** Everyone's access changed (archive / delete). */
  campaignClosed(campaignId: string, reason: 'campaign_archived' | 'campaign_deleted'): void;
  /**
   * These people's ability to PLAY may have changed (review, selection, waiver — T2.15).
   * Their sockets leave the campaign rooms and re-join through the gated `campaign.join`.
   */
  playChanged(campaignId: string, profileIds: readonly string[]): void;
}

export const roomsOf = (campaignId: string) => [
  `campaign:${campaignId}`,
  `campaign:${campaignId}:dm`,
];

export class SocketRevocationHub implements RevocationHub {
  #io: Server | null = null;

  /** Attach once the Socket.IO server exists (it needs the HTTP server first). */
  bind(io: Server): void {
    this.#io = io;
  }

  membersChanged(campaignId: string, profileIds: readonly string[]): void {
    const io = this.#io;
    if (!io) return;
    for (const p of profileIds) {
      const sockets = io.in(`profile:${p}`);
      sockets.socketsLeave(roomsOf(campaignId));
      io.to(`profile:${p}`).emit('campaign.access_changed', {
        campaignId,
        reason: 'membership_changed',
      } satisfies AccessChanged);
    }
  }

  playChanged(campaignId: string, profileIds: readonly string[]): void {
    const io = this.#io;
    if (!io) return;
    for (const p of profileIds) {
      io.in(`profile:${p}`).socketsLeave(roomsOf(campaignId));
      io.to(`profile:${p}`).emit('campaign.access_changed', {
        campaignId,
        reason: 'play_eligibility',
      } satisfies AccessChanged);
    }
  }

  campaignClosed(campaignId: string, reason: 'campaign_archived' | 'campaign_deleted'): void {
    const io = this.#io;
    if (!io) return;
    const [room] = roomsOf(campaignId);
    // Tell everyone currently in the campaign room, then empty both rooms.
    io.to(room as string).emit('campaign.access_changed', {
      campaignId,
      reason,
    } satisfies AccessChanged);
    io.in(roomsOf(campaignId)).socketsLeave(roomsOf(campaignId));
  }
}

/** For apps built without a socket server (most tests). */
export const noRevocations: RevocationHub = {
  membersChanged: () => undefined,
  campaignClosed: () => undefined,
  playChanged: () => undefined,
};
