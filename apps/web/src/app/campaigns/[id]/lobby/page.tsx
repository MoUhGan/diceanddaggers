import type { Metadata } from 'next';
import { requireSession } from '../../../../lib/session';
import { Lobby } from './lobby';

export const metadata: Metadata = { title: 'Lobby · Tabletop' };
export const dynamic = 'force-dynamic';

export default async function LobbyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession(`/campaigns/${encodeURIComponent(id)}/lobby`);
  return (
    <main className="wide">
      <Lobby campaignId={id} />
    </main>
  );
}
