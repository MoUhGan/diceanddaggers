import type { Metadata } from 'next';
import { requireSession } from '../../lib/session';
import { CampaignDashboard } from './campaign-dashboard';

export const metadata: Metadata = { title: 'Campaigns · Tabletop' };
// Personal data: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

export default async function CampaignsPage() {
  await requireSession('/campaigns');
  return (
    <main className="wide">
      <h1>Campaigns</h1>
      <CampaignDashboard />
    </main>
  );
}
