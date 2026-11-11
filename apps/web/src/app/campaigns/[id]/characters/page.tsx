import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { CharactersHome } from './characters-home';

export const metadata: Metadata = { title: 'Characters · Tabletop' };
export const dynamic = 'force-dynamic';

export default async function CharactersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/characters`);
  return (
    <main className="wide">
      <CharactersHome campaignId={id} />
    </main>
  );
}
