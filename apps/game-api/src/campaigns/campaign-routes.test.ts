import { CampaignListQuery, CampaignSummary } from '@vtt/shared';
import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, toSummary, type CampaignRow } from './campaign-routes.js';

const ID = '9f6d6bb0-bdb7-4dda-99ab-8bc0132eb603';

describe('campaign list cursor (T1.11)', () => {
  it('round-trips and is opaque base64url', () => {
    const c = encodeCursor({ updatedMicros: '1762819200123456', id: ID });
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(c)).toEqual({ updatedMicros: '1762819200123456', id: ID });
  });

  it('rejects anything malformed', () => {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    for (const bad of [
      'x',
      b64({ updatedMicros: '1', id: ID }),
      b64(['1']),
      b64([1, ID]),
      b64(['-1', ID]),
      b64(['1', 'not-a-uuid']),
      b64(['1', ID, 'extra']),
      b64(['1; DROP TABLE campaigns', ID]),
    ]) {
      expect(decodeCursor(bad), bad).toBeNull();
    }
  });
});

describe('campaign summary (T1.11)', () => {
  const row: CampaignRow = {
    id: ID,
    name: 'The Worst Heroes',
    description: 'A comedy of errors.',
    status: 'active',
    rulesetId: null,
    updatedAt: new Date('2026-11-11T00:00:00Z'),
    updatedMicros: '1',
    myRole: 'co_dm',
    isOwner: false,
    deletedAt: null,
  };

  it('co-DMs cannot edit until explicit grants exist; only the owner can', () => {
    expect(toSummary(row).canEdit).toBe(false);
    expect(toSummary({ ...row, myRole: 'dm', isOwner: true }).canEdit).toBe(true);
  });

  it('the summary shape is strict (no internal fields such as the cursor position)', () => {
    const s = toSummary(row);
    expect(s).not.toHaveProperty('updatedMicros');
    expect(CampaignSummary.safeParse({ ...s, settings: {} }).success).toBe(false);
  });

  it('query: defaults limit to 25 and refuses unknown keys like role', () => {
    expect(CampaignListQuery.parse({})).toEqual({ limit: 25, view: 'current' });
    expect(CampaignListQuery.parse({ limit: '100' }).limit).toBe(100);
    expect(CampaignListQuery.safeParse({ role: 'dm' }).success).toBe(false);
    expect(CampaignListQuery.safeParse({ limit: '101' }).success).toBe(false);
  });
});
