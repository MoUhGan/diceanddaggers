import { describe, expect, it } from 'vitest';
import { decideEligibility, type EligibilityInput } from './eligibility.js';

/** API_CONTRACTS.md §8.0 F, branch by branch (T2.13; reused by the play gate). */

const base: EligibilityInput = {
  role: 'player',
  requiredBeforePlay: true,
  approvalRequired: false,
  ownCharacters: 1,
  selected: { status: 'ready', ownedByMember: true },
  waiver: false,
};
const decide = (o: Partial<EligibilityInput>) => decideEligibility({ ...base, ...o });

describe('play eligibility (§8.0 F)', () => {
  it('DM, co-DM and spectators never need a character', () => {
    for (const role of ['dm', 'co_dm', 'spectator'] as const) {
      expect(decide({ role, selected: null, ownCharacters: 0 })).toEqual({
        eligible: true,
        blocker: null,
        viaWaiver: false,
      });
    }
  });

  it('with characters not required, every player may play', () => {
    expect(decide({ requiredBeforePlay: false, selected: null, ownCharacters: 0 }).eligible).toBe(
      true,
    );
  });

  it('no character / none chosen', () => {
    expect(decide({ selected: null, ownCharacters: 0 }).blocker).toBe('no_character');
    expect(decide({ selected: null, ownCharacters: 2 }).blocker).toBe('not_selected');
  });

  it('ready plays only while approval is off; approved always plays', () => {
    expect(decide({}).eligible).toBe(true);
    expect(decide({ approvalRequired: true })).toMatchObject({
      eligible: false,
      blocker: 'needs_approval',
    });
    expect(
      decide({ approvalRequired: true, selected: { status: 'approved', ownedByMember: true } })
        .eligible,
    ).toBe(true);
  });

  it('drafts and changes requested need to be marked ready; awaiting review needs the DM', () => {
    for (const status of ['draft', 'changes_requested'] as const) {
      expect(decide({ selected: { status, ownedByMember: true } }).blocker).toBe('needs_ready');
    }
    expect(decide({ selected: { status: 'pending_review', ownedByMember: true } }).blocker).toBe(
      'needs_approval',
    );
  });

  it('a waiver lets an unfinished character play, and says so', () => {
    for (const status of ['draft', 'changes_requested', 'pending_review'] as const) {
      expect(decide({ selected: { status, ownedByMember: true }, waiver: true })).toEqual({
        eligible: true,
        blocker: null,
        viaWaiver: true,
      });
    }
  });

  it('rejected, retired or not-owned characters never play — not even with a waiver', () => {
    for (const status of ['rejected', 'retired'] as const) {
      expect(decide({ selected: { status, ownedByMember: true }, waiver: true })).toMatchObject({
        eligible: false,
        blocker: 'unplayable',
      });
    }
    expect(
      decide({ selected: { status: 'approved', ownedByMember: false }, waiver: true }).blocker,
    ).toBe('unplayable');
  });
});
