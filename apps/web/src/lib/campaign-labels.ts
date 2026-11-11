import type { CampaignSummary } from '@vtt/shared';

/**
 * Role-aware dashboard wording (UI_UX_SPEC.md §5.2). Presentation only: the role comes
 * from the server's answer for this viewer and grants nothing by itself.
 */
export function roleLabel(c: Pick<CampaignSummary, 'myRole' | 'isOwner'>): string {
  switch (c.myRole) {
    case 'dm':
      return c.isOwner ? 'Owner DM' : 'DM';
    case 'co_dm':
      return 'Co-DM';
    case 'player':
      return 'Player';
    case 'spectator':
      return 'Spectator';
  }
}

export function primaryAction(c: Pick<CampaignSummary, 'myRole'>): string {
  switch (c.myRole) {
    case 'dm':
      return 'Manage Campaign';
    case 'co_dm':
      return 'Open Campaign';
    case 'player':
      // "Continue Character" replaces this once characters exist (Phase 3).
      return 'Enter Lobby';
    case 'spectator':
      return 'View Campaign';
  }
}
