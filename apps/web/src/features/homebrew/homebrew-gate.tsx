'use client';

import { setHomebrew, type HomebrewContent } from '@vtt/game-engine';
import { HomebrewResponse } from '@vtt/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { callGameApi } from '../../lib/game-api';

/**
 * Loads the campaign's homebrew classes/species into the rules engine before rendering
 * its children (the builder, the character page). If it cannot be loaded, the page still
 * works with the standard content.
 */
export function HomebrewGate({
  campaignId,
  children,
}: {
  campaignId: string;
  children: ReactNode;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/homebrew`)
      .then(({ json }) => {
        if (live) setHomebrew(HomebrewResponse.parse(json).data.homebrew as HomebrewContent);
      })
      .catch(() => {
        if (live) setHomebrew(null);
      })
      .finally(() => {
        if (live) setReady(true);
      });
    return () => {
      live = false;
      setHomebrew(null);
    };
  }, [campaignId]);
  return ready ? <>{children}</> : <p className="muted">Loading…</p>;
}
