import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { StoryEditor } from './story-editor';

export const metadata: Metadata = { title: 'Story · Tabletop' };
export const dynamic = 'force-dynamic';

export default async function StoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/story`);
  return (
    <main className="wide">
      <StoryEditor campaignId={id} />
    </main>
  );
}
