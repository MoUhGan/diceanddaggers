import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { CharactersHome } from './characters-home';

export const metadata: Metadata = { title: 'Characters · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function CharactersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ deleted?: string }>;
}) {
  const { id } = await params;
  const { deleted } = await searchParams;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/characters`);
  return (
    <main className="home-wide">
      <CharactersHome campaignId={id} deleted={deleted === '1'} />
    </main>
  );
}
