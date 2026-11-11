import { describe, expect, it } from 'vitest';
import {
  CampaignDescription,
  CampaignSettingsPatch,
  CampaignName,
  canTransition,
  CreateCampaignRequest,
  DEFAULT_CAMPAIGN_SETTINGS,
  mergeCampaignSettings,
  sanitizeCampaignSettings,
  UpdateCampaignRequest,
} from './campaigns';

describe('campaign name and description (T1.12)', () => {
  it('normalizes names and enforces 1-120 code points without spoofing characters', () => {
    expect(CampaignName.parse('  The   Worst Heroes ')).toBe('The Worst Heroes');
    expect(CampaignName.safeParse('x'.repeat(120)).success).toBe(true);
    expect(CampaignName.safeParse('x'.repeat(121)).success).toBe(false);
    expect(CampaignName.safeParse('   ').success).toBe(false);
    expect(CampaignName.safeParse(`a${String.fromCharCode(0x202e)}b`).success).toBe(false);
  });

  it('keeps line breaks in descriptions, normalizes CRLF and trailing spaces', () => {
    expect(CampaignDescription.parse('One  \r\nTwo\r\n\r\n\r\n\r\n\r\nThree ')).toBe(
      'One\nTwo\n\n\nThree',
    );
    expect(CampaignDescription.parse('')).toBe('');
    expect(CampaignDescription.safeParse('x'.repeat(5001)).success).toBe(false);
    expect(CampaignDescription.safeParse(`a${String.fromCharCode(0)}b`).success).toBe(false);
  });
});

describe('campaign settings v1 (T1.12)', () => {
  it('sanitizes stored data and merges partial patches', () => {
    expect(sanitizeCampaignSettings(null)).toEqual({
      schemaVersion: 1,
      ...DEFAULT_CAMPAIGN_SETTINGS,
    });
    const s = sanitizeCampaignSettings({
      gridDistanceUnit: 'parsec',
      characters: { approvalRequired: true, creationAllowed: 'no', godMode: true },
      rulesEngine: { evil: true },
    });
    expect(s.gridDistanceUnit).toBe('ft');
    expect(s.characters.approvalRequired).toBe(true);
    expect(s.characters.creationAllowed).toBe(true);
    expect(s).not.toHaveProperty('rulesEngine');
    expect(s.characters).not.toHaveProperty('godMode');

    const merged = mergeCampaignSettings(s, { characters: { requiredBeforePlay: false } });
    expect(merged.characters).toMatchObject({ requiredBeforePlay: false, approvalRequired: true });
  });

  it('create/update bodies are strict allowlists', () => {
    expect(CreateCampaignRequest.safeParse({ name: 'A', status: 'active' }).success).toBe(false);
    expect(CreateCampaignRequest.safeParse({ name: 'A', ownerProfileId: 'x' }).success).toBe(false);
    expect(UpdateCampaignRequest.safeParse({}).success).toBe(false);
    expect(UpdateCampaignRequest.safeParse({ version: 2 }).success).toBe(false);
    expect(UpdateCampaignRequest.safeParse({ settings: { characters: {} } }).success).toBe(true);
  });
});

describe('status transitions (T1.12)', () => {
  it('allows draft→active, active↔archived; nothing back to draft; draft cannot archive', () => {
    expect(canTransition('draft', 'active')).toBe(true);
    expect(canTransition('active', 'archived')).toBe(true);
    expect(canTransition('archived', 'active')).toBe(true);
    expect(canTransition('active', 'draft')).toBe(false);
    expect(canTransition('archived', 'draft')).toBe(false);
    expect(canTransition('draft', 'archived')).toBe(false);
    expect(canTransition('active', 'active')).toBe(true);
  });
});

describe('readiness profile setting (T2.08)', () => {
  it('defaults to tabletop-basic-v1; an unknown stored value falls back to the default', () => {
    expect(sanitizeCampaignSettings({}).characters.completenessProfile).toBe('tabletop-basic-v1');
    expect(
      sanitizeCampaignSettings({ characters: { completenessProfile: 'anything-goes' } }).characters
        .completenessProfile,
    ).toBe('tabletop-basic-v1');
    expect(
      sanitizeCampaignSettings({ characters: { completenessProfile: 'freeform-minimal-v1' } })
        .characters.completenessProfile,
    ).toBe('freeform-minimal-v1');
  });

  it('a patch can change it alone, leaving the toggles; unknown profiles are refused', () => {
    const current = sanitizeCampaignSettings({ characters: { approvalRequired: true } });
    const patch = CampaignSettingsPatch.parse({
      characters: { completenessProfile: 'freeform-minimal-v1' },
    });
    const merged = mergeCampaignSettings(current, patch);
    expect(merged.characters).toMatchObject({
      completenessProfile: 'freeform-minimal-v1',
      approvalRequired: true,
    });
    expect(
      CampaignSettingsPatch.safeParse({ characters: { completenessProfile: 'nope' } }).success,
    ).toBe(false);
  });
});
