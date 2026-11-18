'use client';

import { CampaignDetail } from '@vtt/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { callGameApi } from '../../../lib/game-api';

/**
 * The campaign's tab bar on EVERY campaign page (owner request 2026-11-18), so moving
 * between Overview, Characters, Table, Story … never needs the Back button. Role-aware:
 * Scenes for those who manage scenes, Story for the DM side. Presentation only — each
 * page and API still checks access itself.
 */
type Tab = { href: string; label: string; exact?: boolean };

export function CampaignTabs({ campaignId }: { campaignId: string }) {
  const path = usePathname() ?? '';
  const [c, setC] = useState<CampaignDetail | null>(null);

  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`)
      .then(({ json }) => {
        if (live) setC(CampaignDetail.parse((json as { data: unknown }).data));
      })
      .catch(() => undefined); // not a member / gone: the page itself explains
    return () => {
      live = false;
    };
  }, [campaignId]);

  if (!c) return <div className="campaign-bar campaign-bar-loading" aria-hidden="true" />;

  const base = `/campaigns/${c.id}`;
  const dmSide = c.myRole === 'dm' || c.myRole === 'co_dm';
  const tabs: Tab[] = [
    { href: base, label: 'Overview', exact: true },
    { href: `${base}/lobby`, label: 'Lobby' },
    { href: `${base}/characters`, label: 'Characters' },
    { href: `${base}/play`, label: 'Table' },
    ...(c.canManageScenes ? [{ href: `${base}/scenes`, label: 'Scenes' }] : []),
    ...(dmSide ? [{ href: `${base}/story`, label: 'Story' }] : []),
    { href: `${base}/homebrew`, label: 'Homebrew' },
  ];
  const active = (t: Tab) => (t.exact ? path === t.href : path.startsWith(t.href));

  return (
    <div className="campaign-bar">
      <Link href={base} className="campaign-bar-name" title={c.name}>
        {c.name}
      </Link>
      <nav aria-label="Campaign" className="campaign-tabs">
        {tabs.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="campaign-tab"
            aria-current={active(t) ? 'page' : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
