import type { Metadata } from 'next';
import { HomebrewGate } from '../../../../../features/homebrew/homebrew-gate';
import { requireSession } from '../../../../../lib/session';
import { CharacterView } from './character-view';

export const metadata: Metadata = { title: 'Character · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function CharacterPage({
  params,
}: {
  params: Promise<{ id: string; actorId: string }>;
}) {
  const { id, actorId } = await params;
  await requireSession(
    `/campaigns/${encodeURIComponent(id)}/characters/${encodeURIComponent(actorId)}`,
  );
  return (
    <main className="sheet-wide">
      <HomebrewGate campaignId={id}>
        <CharacterView campaignId={id} actorId={actorId} />
      </HomebrewGate>
    </main>
  );
}
