import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { LiveTable } from './live-table';

export const metadata: Metadata = { title: 'Table · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function PlayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/play`);
  return (
    <main className="table-wide">
      <LiveTable campaignId={id} />
    </main>
  );
}
