import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { SceneLibrary } from './scene-library';

export const metadata: Metadata = { title: 'Scenes · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function ScenesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/scenes`);
  return (
    <main className="home-wide">
      <SceneLibrary campaignId={id} />
    </main>
  );
}
