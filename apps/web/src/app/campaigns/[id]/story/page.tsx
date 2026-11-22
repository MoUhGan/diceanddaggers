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
  searchParams: Promise<{
    start?: string;
    ai?: string;
    theme?: string;
    tone?: string;
    chapters?: string;
  }>;
}) {
  const { id } = await params;
  const q = await searchParams;
  // Coming from New campaign: how the DM chose to start the story (the AI settings themselves
  // wait in session storage).
  // A tab still running the older New campaign page sends ?ai=1&theme=…: treat it the same.
  const legacyAi =
    q.ai === '1' && q.theme
      ? {
          theme: q.theme.slice(0, 200),
          tone: (q.tone ?? '').slice(0, 400),
          chapters: Math.max(1, Math.min(8, Number(q.chapters) || 4)),
          levelRange: '1-5',
          players: 4,
          ideas: '',
        }
      : null;
  const start =
    q.start === 'ai' || q.start === 'upload' || q.start === 'blank'
      ? q.start
      : legacyAi
        ? 'ai'
        : null;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/story`);
  return (
    <main className="home-wide">
      <StoryEditor campaignId={id} start={start} aiFromUrl={legacyAi} />
    </main>
  );
}
