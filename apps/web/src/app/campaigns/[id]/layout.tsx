import type { ReactNode } from 'react';
import { CampaignTabs } from './campaign-tabs';

/** Every campaign page gets the campaign's tab bar above its content. */
export default async function CampaignLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <>
      <CampaignTabs campaignId={id} />
      {children}
    </>
  );
}
