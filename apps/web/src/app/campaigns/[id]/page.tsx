import type { Metadata } from 'next';
import { requireSession } from '../../../lib/session';
import { CampaignHome } from './campaign-home';

export const metadata: Metadata = { title: 'Campaign · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}`);
  // All campaign data (and the decision whether this viewer may see it) comes from
  // game-api in the browser; this page only renders the shell.
  return (
    <main className="home-wide">
      <CampaignHome campaignId={id} />
    </main>
  );
}
