import { describe, expect, it } from 'vitest';
import { CAMPAIGN_ROLES, PROTOCOL_VERSION, isCampaignRole } from './index.js';

describe('@vtt/shared baseline', () => {
  it('pins protocol version 1', () => {
    expect(PROTOCOL_VERSION).toBe(1);
  });

  it('defines exactly the four campaign roles', () => {
    expect([...CAMPAIGN_ROLES]).toEqual(['dm', 'co_dm', 'player', 'spectator']);
  });

  it('rejects non-roles, including a global "admin" flag', () => {
    expect(isCampaignRole('player')).toBe(true);
    expect(isCampaignRole('admin')).toBe(false);
    expect(isCampaignRole(undefined)).toBe(false);
    expect(isCampaignRole(1)).toBe(false);
  });
});
