import type { Metadata } from 'next';
import { requireSession } from '../../lib/session';
import { CampaignDashboard } from './campaign-dashboard';

export const metadata: Metadata = { title: 'Campaigns · Dice & Daggers' };
// Personal data: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession('/campaigns');
  const { deleted } = await searchParams;
  return (
    <main className="wide">
      <h1>Campaigns</h1>
      <CampaignDashboard justDeleted={deleted === '1'} />
    </main>
  );
}
