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
      // "Continue Character" / "Enter Lobby" replace this once characters and the lobby
      // exist (Phase 2/3); until then it opens the campaign overview.
      return 'Open Campaign';
    case 'spectator':
      return 'View Campaign';
  }
}
