import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { HomebrewEditor } from './homebrew-editor';

export const metadata: Metadata = { title: 'Homebrew · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function HomebrewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/homebrew`);
  return (
    <main className="wide">
      <HomebrewEditor campaignId={id} />
    </main>
  );
}
