import { Scene, ScenePaintReply } from '@vtt/shared';
import { callGameApi } from '../../lib/game-api';
import { uploadImage } from '../../lib/upload';
import { pngFile } from './map-generator';

/** The painter's picture size, and the squares a built scene has across and down. */
const PAINT = { widthPixels: 1536, heightPixels: 1024 } as const;
const GRID = { cols: 30, rows: 20 } as const;

/**
 * Paint a picture for each scene and make it the scene's map (owner request 2026-12-01: building
 * scenes from the story should give real maps, not empty grids). Three at a time; a scene that
 * fails is skipped and counted, so one refusal does not stop the rest.
 */
export async function paintScenes(
  campaignId: string,
  sceneIds: readonly string[],
  onProgress: (done: number, total: number) => void,
): Promise<{ painted: number; failed: number; firstError: unknown }> {
  let painted = 0;
  let failed = 0;
  let firstError: unknown = null;
  let next = 0;
  onProgress(0, sceneIds.length);
  const worker = async () => {
    while (next < sceneIds.length) {
      const id = sceneIds[next++] as string;
      try {
        await paintOne(campaignId, id);
        painted++;
      } catch (err) {
        failed++;
        firstError ??= err;
      }
      onProgress(painted + failed, sceneIds.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, sceneIds.length) }, worker));
  return { painted, failed, firstError };
}

async function paintOne(campaignId: string, sceneId: string): Promise<void> {
  const url = `/api/campaigns/${encodeURIComponent(campaignId)}/scenes/${encodeURIComponent(sceneId)}`;
  const { json: paintJson } = await callGameApi(`${url}/paint`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ask: '' }),
  });
  const png = ScenePaintReply.parse(paintJson).data.pngBase64;
  const asset = await uploadImage({
    campaignId,
    file: pngFile(png, 'painted-map'),
    kind: 'map',
    intendedUse: { type: 'sceneBackground' },
    idempotencyKey: crypto.randomUUID(),
  });
  // Read the version just before writing, so the change lands on the current scene.
  const { json: sceneJson } = await callGameApi(url);
  const scene = Scene.parse((sceneJson as { data: unknown }).data);
  const cell = Math.min(PAINT.widthPixels / GRID.cols, PAINT.heightPixels / GRID.rows);
  await callGameApi(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'if-match': `"${scene.version}"` },
    body: JSON.stringify({
      backgroundAssetId: asset.id,
      dimensions: PAINT,
      grid: { cellPixels: Math.round(cell * 100) / 100 },
    }),
  });
}
