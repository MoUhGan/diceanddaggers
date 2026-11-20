'use client';

import { CampaignDetail } from '@vtt/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callGameApi } from '../../lib/game-api';

/**
 * The campaign menu in the site header (owner request 2026-11-19; replaces the campaign
 * tab bar that sat under the header). On a campaign page it shows the campaign's name;
 * hovering or clicking drops down Overview, Characters, Table, Scenes, Story, Homebrew.
 * Role-aware: Scenes for those who manage scenes, Story for the DM side. Presentation
 * only — each page and API still checks access itself.
 */
type Item = { href: string; label: string; exact?: boolean };

/** Leave time so moving the pointer down into the list doesn't close it. */
const CLOSE_DELAY_MS = 250;

function campaignIdFrom(path: string): string | null {
  const m = /^\/campaigns\/([^/]+)/.exec(path);
  const id = m?.[1];
  return id && id !== 'new' ? decodeURIComponent(id) : null;
}

export function CampaignMenu() {
  const path = usePathname() ?? '';
  const campaignId = campaignIdFrom(path);
  const [c, setC] = useState<CampaignDetail | null>(null);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!campaignId) return;
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}`)
      .then(({ json }) => {
        if (live) setC(CampaignDetail.parse((json as { data: unknown }).data));
      })
      .catch(() => {
        if (live) setC(null); // not a member / gone: the page itself explains
      });
    return () => {
      live = false;
    };
  }, [campaignId]);

  // A new page closes the menu.
  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  if (!campaignId || !c || c.id !== campaignId) return null;

  const base = `/campaigns/${c.id}`;
  const dmSide = c.myRole === 'dm' || c.myRole === 'co_dm';
  const items: Item[] = [
    { href: base, label: 'Overview', exact: true },
    { href: `${base}/characters`, label: 'Characters' },
    { href: `${base}/play`, label: 'Table' },
    ...(c.canManageScenes ? [{ href: `${base}/scenes`, label: 'Scenes' }] : []),
    ...(dmSide ? [{ href: `${base}/story`, label: 'Story' }] : []),
    { href: `${base}/homebrew`, label: 'Homebrew' },
    { href: `${base}/memorial`, label: 'Memorial' },
  ];
  const isActive = (t: Item) => (t.exact ? path === t.href : path.startsWith(t.href));
  const current = items.find(isActive);

  const show = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hideSoon = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };

  return (
    <div
      ref={boxRef}
      className={`campaign-menu${open ? ' is-open' : ''}`}
      onMouseEnter={show}
      onMouseLeave={hideSoon}
    >
      <button
        type="button"
        className="campaign-menu-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="campaign-menu-list"
        title={c.name}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="campaign-menu-name">{c.name}</span>
        {current && <span className="campaign-menu-page">· {current.label}</span>}
        <span aria-hidden="true" className="campaign-menu-caret">
          ▾
        </span>
      </button>
      {open && (
        <nav id="campaign-menu-list" aria-label="Campaign" className="campaign-menu-list">
          {items.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className="campaign-menu-item"
              aria-current={isActive(t) ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
