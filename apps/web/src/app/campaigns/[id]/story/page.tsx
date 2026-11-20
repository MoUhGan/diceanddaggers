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
  searchParams: Promise<{ ai?: string; theme?: string; tone?: string; chapters?: string }>;
}) {
  const { id } = await params;
  const q = await searchParams;
  // Coming from Create Campaign with a theme: pre-fill the AI form and start writing.
  const aiStart =
    q.ai === '1' && q.theme
      ? {
          theme: q.theme.slice(0, 200),
          tone: (q.tone ?? '').slice(0, 400),
          chapters: Math.max(1, Math.min(8, Number(q.chapters) || 4)),
        }
      : null;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/story`);
  return (
    <main className="home-wide">
      <StoryEditor campaignId={id} aiStart={aiStart} />
    </main>
  );
}
