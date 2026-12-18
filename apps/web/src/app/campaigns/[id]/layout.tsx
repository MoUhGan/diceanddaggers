import type { ReactNode } from 'react';
import { CampaignPresenceProvider } from '../../../features/live/campaign-presence';

/**
 * Campaign pages: navigation lives in the site header's campaign menu (campaign-menu.tsx).
 * One presence watch for every page of the campaign (owner request 2026-12-18), so the
 * online dots stay put while moving between them.
 */
export default async function CampaignLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CampaignPresenceProvider campaignId={id}>{children}</CampaignPresenceProvider>;
}
