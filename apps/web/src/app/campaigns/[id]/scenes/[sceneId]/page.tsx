import type { Metadata } from 'next';
import { requireSession } from '../../../../../lib/session';
import { SceneMapView } from './scene-map-view';

export const metadata: Metadata = { title: 'Map view · Dice & Daggers' };
export const dynamic = 'force-dynamic';

export default async function SceneMapPage({
  params,
}: {
  params: Promise<{ id: string; sceneId: string }>;
}) {
  const { id, sceneId } = await params;
  await requireSession(
    `/campaigns/${encodeURIComponent(id)}/scenes/${encodeURIComponent(sceneId)}`,
  );
  return (
    <main className="wide scene-wide">
      <SceneMapView campaignId={id} sceneId={sceneId} />
    </main>
  );
}
