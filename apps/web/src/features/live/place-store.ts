'use client';

import { useSyncExternalStore } from 'react';

/**
 * Where the viewer is at the table (owner request 2026-11-20): the Table page reports its
 * scene name and connection state here, so the site header can show "Campaign · Scene ●"
 * without the page needing its own title bar. Browser memory only.
 */
export type Place = {
  campaignId: string;
  sceneName: string | null;
  /** Connected and up to date. */
  live: boolean;
  /** Short words for the connection ("Live", "Reconnecting…"). */
  statusText: string;
  /** The connection state itself ("live", "reconnecting", …), for the header dot. */
  status: string;
};

let place: Place | null = null;
const listeners = new Set<() => void>();

export function setPlace(next: Place | null): void {
  const same =
    place === next ||
    (place !== null &&
      next !== null &&
      place.campaignId === next.campaignId &&
      place.sceneName === next.sceneName &&
      place.live === next.live &&
      place.statusText === next.statusText &&
      place.status === next.status);
  if (same) return;
  place = next;
  for (const l of listeners) l();
}

export function usePlace(): Place | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => place,
    () => null,
  );
}
