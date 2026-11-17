import type { Metadata } from 'next';
import { requireSession } from '../../../../../../lib/session';
import { CharacterBuilder } from './character-builder';

export const metadata: Metadata = { title: 'Character builder · Tabletop' };
export const dynamic = 'force-dynamic';

export default async function BuildPage({
  params,
}: {
  params: Promise<{ id: string; actorId: string }>;
}) {
  const { id, actorId } = await params;
  await requireSession(
    `/campaigns/${encodeURIComponent(id)}/characters/${encodeURIComponent(actorId)}/builder`,
  );
  return (
    <main className="wide">
      <CharacterBuilder campaignId={id} actorId={actorId} />
    </main>
  );
}
