import type { CampaignSummary } from '@vtt/shared';
import { primaryAction, roleLabel } from '../../lib/campaign-labels';

/**
 * Campaign card per role (UI_UX_SPEC.md §5.2). Labels and the call to action come from
 * the role the SERVER reported for this viewer; nothing here grants access.
 */

const STATUS_LABEL: Record<CampaignSummary['status'], string | null> = {
  active: null,
  draft: 'Draft',
  archived: 'Archived',
};

export function CampaignCard({ campaign, recent }: { campaign: CampaignSummary; recent: boolean }) {
  const status = STATUS_LABEL[campaign.status];
  const hintId = `cta-hint-${campaign.id}`;
  const updated = new Date(campaign.updatedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  return (
    <article
      className="campaign-card"
      aria-labelledby={`campaign-${campaign.id}`}
      data-testid="campaign-card"
    >
      <h3 id={`campaign-${campaign.id}`}>{campaign.name}</h3>
      <p className="chips">
        <span className="chip" data-testid="campaign-role">
          {roleLabel(campaign)}
        </span>
        {status && <span className="chip chip-muted">{status}</span>}
        {recent && <span className="chip chip-accent">Most recent</span>}
      </p>
      {campaign.description && <p className="campaign-description">{campaign.description}</p>}
      <p className="muted small">Updated {updated}</p>
      {/* Campaign pages arrive with T1.12+; a disabled action is shown honestly rather than
          a link to a page that does not exist yet (UI_UX_SPEC.md §3). */}
      <button type="button" disabled aria-describedby={hintId}>
        {primaryAction(campaign)}
      </button>
      <span id={hintId} className="hint">
        {' '}
        Campaign pages arrive in the next update.
      </span>
    </article>
  );
}
