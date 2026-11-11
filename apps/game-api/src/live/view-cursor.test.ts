import { randomBytes, randomUUID } from 'node:crypto';
import { noGrants } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import type { CampaignAccess } from '../security/capabilities.js';
import { createViewCursorCodec, viewEpoch } from './view-cursor.js';

/** T2.31 — opaque, viewer-bound, epoch-checked view cursors. */

const base = (over: Partial<CampaignAccess> = {}): CampaignAccess => ({
  campaignId: randomUUID(),
  profileId: randomUUID(),
  status: 'active',
  isOwner: false,
  role: 'player',
  permissions: { schemaVersion: 1, grants: noGrants() },
  ...over,
});

describe('view cursor (T2.31)', () => {
  const codec = createViewCursorCodec();

  it('round-trips for the same viewer and hides the version', () => {
    const a = base();
    const sceneId = randomUUID();
    const c = codec.issue(a, { stateVersion: 123456789, sceneId });
    expect(c).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(c).not.toContain('123456789');
    expect(Buffer.from(c.slice(3), 'base64url').toString('latin1')).not.toContain('123456789');
    expect(codec.open(a, c)).toEqual({ stateVersion: 123456789, sceneId });
    expect(codec.open(a, codec.issue(a, { stateVersion: 0, sceneId: null }))).toEqual({
      stateVersion: 0,
      sceneId: null,
    });
  });

  it('two cursors for the same state differ (random IV), so they do not reveal sameness', () => {
    const a = base();
    const s = { stateVersion: 5, sceneId: null };
    expect(codec.issue(a, s)).not.toBe(codec.issue(a, s));
  });

  it('refuses another person, another campaign, a changed role or grants, another key', () => {
    const a = base();
    const c = codec.issue(a, { stateVersion: 9, sceneId: null });
    expect(codec.open({ ...a, profileId: randomUUID() }, c)).toBeNull();
    expect(codec.open({ ...a, campaignId: randomUUID() }, c)).toBeNull();
    expect(codec.open({ ...a, role: 'spectator' }, c)).toBeNull();
    expect(
      codec.open(
        { ...a, permissions: { schemaVersion: 1, grants: { ...noGrants(), 'fog.manage': true } } },
        c,
      ),
    ).toBeNull();
    expect(createViewCursorCodec().open(a, c)).toBeNull(); // e.g. after an API restart
  });

  it('refuses tampering and junk', () => {
    const a = base();
    const c = codec.issue(a, { stateVersion: 9, sceneId: null });
    const raw = Buffer.from(c.slice(3), 'base64url');
    for (let i = 0; i < raw.length; i += 7) {
      const t = Buffer.from(raw);
      t[i] = (t[i] ?? 0) ^ 1;
      expect(codec.open(a, `v1.${t.toString('base64url')}`), `byte ${i}`).toBeNull();
    }
    for (const junk of ['', 'v1.', 'v2.' + c.slice(3), c + 'A', 'v1.' + 'A'.repeat(600), '{}']) {
      expect(codec.open(a, junk)).toBeNull();
    }
  });

  it('epoch depends on role/owner/grants only, and key length is enforced', () => {
    const a = base();
    expect(viewEpoch(a)).toBe(viewEpoch({ ...a, status: 'archived' }));
    expect(viewEpoch(a)).not.toBe(viewEpoch({ ...a, isOwner: true }));
    expect(() => createViewCursorCodec(randomBytes(16))).toThrow();
  });
});
