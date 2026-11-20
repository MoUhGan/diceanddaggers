import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { MemorialList } from './memorial-list';

export const metadata: Metadata = { title: 'Memorial · Tabletop' };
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
