'use client';

import { AssetAccess } from '@vtt/shared';
import { useEffect, useId, useState } from 'react';
import { callGameApi } from '../../../../lib/game-api';

/**
 * Setup preview of a scene: its private map image (fetched through a 60-second
 * authorized URL, never stored) with the square grid drawn on top, so the DM can line
 * the grid up with the art. The live play map is PixiJS (T2.30); this is only a preview.
 */
export function MapPreview({
  campaignId,
  assetId,
  width,
  height,
  cellPixels,
  originX,
  originY,
}: {
  campaignId: string;
  assetId: string | null;
  width: number;
  height: number;
  cellPixels: number;
  originX: number;
  originY: number;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const patternId = useId().replace(/:/g, '');

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setFailed(false);
    if (!assetId) return;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/assets/${assetId}/access`)
      .then(({ json }) => {
        if (!cancelled) setUrl(AssetAccess.parse((json as { data: unknown }).data).url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [campaignId, assetId]);

  // Offsets wrap within one cell so the pattern starts where the grid really starts.
  const ox = ((originX % cellPixels) + cellPixels) % cellPixels;
  const oy = ((originY % cellPixels) + cellPixels) % cellPixels;

  return (
    <div className="map-preview" data-testid="map-preview">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Map preview with grid"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <pattern
            id={patternId}
            width={cellPixels}
            height={cellPixels}
            x={ox}
            y={oy}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${cellPixels} 0 L 0 0 0 ${cellPixels}`}
              fill="none"
              stroke="rgba(255,255,255,0.55)"
              strokeWidth={Math.max(1, width / 800)}
            />
          </pattern>
        </defs>
        {url ? (
          <image
            href={url}
            x="0"
            y="0"
            width={width}
            height={height}
            preserveAspectRatio="none"
            onError={() => setFailed(true)}
          />
        ) : (
          <rect x="0" y="0" width={width} height={height} fill="#2a3138" />
        )}
        <rect x="0" y="0" width={width} height={height} fill={`url(#${patternId})`} />
      </svg>
      {failed && <p className="muted small">The map image could not be loaded right now.</p>}
    </div>
  );
}
