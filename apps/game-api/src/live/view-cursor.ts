import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { canonicalJson } from '../campaigns/campaign-routes.js';
import type { CampaignAccess } from '../security/capabilities.js';

/**
 * Opaque, viewer-scoped view cursors (ADR-029; API_CONTRACTS.md §6.1; REALTIME_PROTOCOL.md
 * §6 "privacy consideration", §10) — T2.31.
 *
 * A cursor tells the server "this viewer last saw commit N of scene S under view epoch E".
 * Players must not learn N (it would count hidden DM actions), so the cursor is sealed with
 * AES-256-GCM: unreadable and unforgeable by clients.
 *
 * - **Bound to the viewer:** campaign + profile are the GCM associated data, so a cursor
 *   copied to another person or campaign does not open.
 * - **View epoch:** a digest of the viewer's current role, ownership and grants. Any
 *   permission change gives a new epoch, so an old cursor is refused and the client must
 *   take a fresh full snapshot (REALTIME_PROTOCOL.md §10.2, RT-025).
 * - **Key:** random per process by default. After an API restart old cursors simply stop
 *   opening, which means "take a full snapshot" — the baseline recovery path anyway at our
 *   scale. A cursor is a hint for resuming, never authority.
 */

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type CursorState = { stateVersion: number; sceneId: string | null };

export type ViewCursorCodec = {
  issue(access: CampaignAccess, state: CursorState): string;
  /** The sealed state, or null if forged, foreign, from an old epoch or another key. */
  open(access: CampaignAccess, cursor: string): CursorState | null;
};

/** Changes whenever what this viewer may see could have changed. */
export function viewEpoch(access: CampaignAccess): string {
  return createHash('sha256')
    .update(
      canonicalJson({
        role: access.role,
        owner: access.isOwner,
        permissions: access.permissions ?? null,
      }),
    )
    .digest('base64url')
    .slice(0, 22);
}

const aad = (a: CampaignAccess) => Buffer.from(`vc${VERSION}|${a.campaignId}|${a.profileId}`);

export function createViewCursorCodec(key: Buffer = randomBytes(32)): ViewCursorCodec {
  if (key.length !== 32) throw new Error('view cursor key must be 32 bytes');
  return {
    issue(access, state) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad(access));
      const body = Buffer.from(
        JSON.stringify({ e: viewEpoch(access), s: state.stateVersion, c: state.sceneId }),
      );
      const sealed = Buffer.concat([cipher.update(body), cipher.final()]);
      return `v${VERSION}.${Buffer.concat([iv, sealed, cipher.getAuthTag()]).toString('base64url')}`;
    },

    open(access, cursor) {
      const m = /^v1\.([A-Za-z0-9_-]{40,500})$/.exec(cursor);
      if (!m?.[1]) return null;
      const raw = Buffer.from(m[1], 'base64url');
      if (raw.length <= IV_BYTES + TAG_BYTES) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
        decipher.setAAD(aad(access));
        decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
        const plain = Buffer.concat([
          decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
          decipher.final(),
        ]);
        const v = JSON.parse(plain.toString('utf8')) as { e?: unknown; s?: unknown; c?: unknown };
        if (v.e !== viewEpoch(access)) return null;
        if (typeof v.s !== 'number' || !Number.isSafeInteger(v.s) || v.s < 0) return null;
        if (v.c !== null && typeof v.c !== 'string') return null;
        return { stateVersion: v.s, sceneId: v.c };
      } catch {
        return null;
      }
    },
  };
}
