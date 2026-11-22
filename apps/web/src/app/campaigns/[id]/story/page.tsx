import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { StoryEditor } from './story-editor';

export const metadata: Metadata = { title: 'Story · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function StoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ start?: string }>;
}) {
  const { id } = await params;
  const q = await searchParams;
  // Coming from New campaign: how the DM chose to start the story (the AI settings themselves
  // wait in session storage).
  const start = q.start === 'ai' || q.start === 'upload' || q.start === 'blank' ? q.start : null;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/story`);
  return (
    <main className="home-wide">
      <StoryEditor campaignId={id} start={start} />
    </main>
  );
}
