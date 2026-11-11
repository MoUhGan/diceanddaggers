import type { CampaignSummary } from '@vtt/shared';
import Link from 'next/link';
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

export function CampaignCard({
  campaign,
  recent,
  children,
}: {
  campaign: CampaignSummary;
  recent: boolean;
  children?: React.ReactNode;
}) {
  const status = STATUS_LABEL[campaign.status];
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
      {campaign.deletedAt ? null : (
        <Link href={`/campaigns/${campaign.id}`} className="button-link">
          {primaryAction(campaign)}
        </Link>
      )}
      {children}
    </article>
  );
}
