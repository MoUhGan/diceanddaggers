import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { MemorialList } from './memorial-list';

export const metadata: Metadata = { title: 'Memorial · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function MemorialPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/memorial`);
  return (
    <main className="wide">
      <MemorialList campaignId={id} />
    </main>
  );
}
