'use client';

import { Icon } from '../ui/icon';
import { AssetAccess } from '@vtt/shared';
import { useEffect, useRef, useState } from 'react';
import { callGameApi, describeFailure } from '../../lib/game-api';
import { uploadImage, UploadError } from '../../lib/upload';
import { ClassPortrait, type PortraitSize } from './class-portraits/ClassPortrait';

/**
 * A character's own picture (owner request 2026-11-18), falling back to its class portrait.
 * Uploaded portraits are private campaign assets: the image comes from a short-lived signed
 * link the server issues to campaign members.
 */

const cache = new Map<string, { url: string; until: number }>();

export async function portraitUrl(campaignId: string, assetId: string): Promise<string> {
  const hit = cache.get(assetId);
  if (hit && hit.until > Date.now()) return hit.url;
  const { json } = await callGameApi(
    `/api/campaigns/${encodeURIComponent(campaignId)}/assets/${encodeURIComponent(assetId)}/access`,
  );
  const a = AssetAccess.parse((json as { data: unknown }).data);
  // The link is good for about a minute; an <img> already loaded keeps its picture.
  cache.set(assetId, { url: a.url, until: Date.parse(a.expiresAt) - 10_000 });
  return a.url;
}

export function CharacterPortrait({
  campaignId,
  portraitAssetId,
  classLabel,
  size = 64,
  name,
}: {
  campaignId: string;
  portraitAssetId: string | null | undefined;
  classLabel?: string | null | undefined;
  size?: PortraitSize;
  name?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setUrl(null);
    setFailed(false);
    if (!portraitAssetId) return;
    portraitUrl(campaignId, portraitAssetId)
      .then((u) => live && setUrl(u))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [campaignId, portraitAssetId]);

  if (!portraitAssetId || failed || !url) {
    return <ClassPortrait className={classLabel} size={size} />;
  }
  return (
    <img
      className={`class-portrait class-portrait-${size} round character-photo`}
      src={url}
      width={size}
      height={size}
      alt={name ? `${name}’s portrait` : ''}
      onError={() => setFailed(true)}
    />
  );
}

/** Upload (or replace) the character's picture: its owner or the DM. */
export function PortraitUpload({
  campaignId,
  actorId,
  hasPortrait,
  onDone,
  compact = false,
}: {
  campaignId: string;
  actorId: string;
  hasPortrait: boolean;
  onDone: () => void;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = async (file: File) => {
    setError(null);
    setBusy('Uploading…');
    try {
      await uploadImage({
        campaignId,
        file,
        kind: 'portrait',
        intendedUse: { type: 'characterPortrait', actorId },
        idempotencyKey: crypto.randomUUID(),
        onStage: (s) => setBusy(s === 'verifying' ? 'Checking the image…' : 'Uploading…'),
        onProgress: (f) => setBusy(`Uploading… ${Math.round(f * 100)}%`),
      });
      onDone();
    } catch (err) {
      setError(err instanceof UploadError ? err.message : describeFailure(err));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className={`portrait-upload${compact ? ' compact' : ''}`}>
      <label className="button-link portrait-upload-btn">
        {busy ?? (
          <>
            <Icon name="camera" /> {hasPortrait ? 'Change picture' : 'Upload your own picture'}
          </>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="visually-hidden"
          disabled={busy !== null}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
      </label>
      {!compact && <span className="muted small">PNG, JPEG or WebP, up to 5 MB.</span>}
      {error && (
        <p role="alert" className="alert small">
          {error}
        </p>
      )}
    </div>
  );
}
