'use client';

import { Icon, type IconName } from '../../features/ui/icon';
import { CampaignDetail } from '@vtt/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { usePlace } from '../../features/live/place-store';
import { SlidingPill } from '../../features/ui/sliding-pill';
import { callGameApi } from '../../lib/game-api';
import { SignOutButton } from './sign-out-button';
import { useReviewCount } from '../../features/characters/use-review-count';

/**
 * The signed-in header (owner request 2026-11-20: "one place"): where you are in the middle
 * ("Campaign · Scene ●"), and ONE ☰ Menu on the right with everything else: this campaign's
 * pages, all campaigns, characters, account and sign out. Hover or click opens it.
 * Role-aware (Scenes for those who manage scenes, Story for the DM side); presentation only:
 * every page and API still checks access itself.
 */

type Item = { href: string; label: string; icon?: IconName; exact?: boolean; badge?: number };

/** Leave time so moving the pointer down into the menu does not close it. */
const CLOSE_DELAY_MS = 250;
/** Let the pill finish sliding to the picked page before going there (owner request). */
const SLIDE_MS = 340;

function campaignIdFrom(path: string): string | null {
  const m = /^\/campaigns\/([^/]+)/.exec(path);
  const id = m?.[1];
  return id && id !== 'new' ? decodeURIComponent(id) : null;
}

export function SiteNav({ name }: { name: string }) {
  const path = usePathname() ?? '';
  const campaignId = campaignIdFrom(path);
  const [c, setC] = useState<CampaignDetail | null>(null);
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  /** Opened by the pointer arriving: the click that follows must not close it again. */
  const openedByHover = useRef(false);
  const place = usePlace();
  const router = useRouter();
  /** The page just picked: the pill slides to it, then we go there. */
  const [picked, setPicked] = useState<string | null>(null);
  const goTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  useEffect(() => {
    setOpen(false);
    setPicked(null);
  }, [path]);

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
      if (goTimer.current) clearTimeout(goTimer.current);
    },
    [],
  );

  const campaign = campaignId && c && c.id === campaignId ? c : null;
  const base = campaign ? `/campaigns/${campaign.id}` : '';
  const dmSide = campaign?.myRole === 'dm' || campaign?.myRole === 'co_dm';
  /** Characters waiting for this person's review. */
  const toReview = useReviewCount(campaign, path);
  // The character library is not a table: no campaign tabs, just back to Your characters.
  const campaignItems: Item[] = campaign?.isLibrary
    ? [{ href: '/characters', label: 'Your characters', icon: 'shield' }]
    : campaign
      ? [
          // The DM's campaign page is the Story (owner request 2026-12-21); players have no Story.
          dmSide
            ? { href: `${base}/story`, label: 'Story' }
            : { href: base, label: 'Overview', exact: true },
          { href: `${base}/characters`, label: 'Characters', badge: toReview },
          { href: `${base}/play`, label: 'Table' },
          ...(campaign.canManageScenes ? [{ href: `${base}/scenes`, label: 'Scenes' }] : []),
          { href: `${base}/homebrew`, label: 'Homebrew' },
          { href: `${base}/memorial`, label: 'Memorial' },
        ]
      : [];
  // One "Characters": inside a campaign it is that campaign's (above); outside, all yours.
  const general: Item[] = [
    { href: '/campaigns', label: 'All campaigns', icon: 'swords', exact: true },
    ...(campaign ? [] : [{ href: '/characters', label: 'Characters', icon: 'shield' as const }]),
  ];
  const isActive = (t: Item) => (t.exact ? path === t.href : path.startsWith(t.href));
  const scene =
    place && campaign && place.campaignId === campaign.id && path.startsWith(`${base}/play`)
      ? place
      : null;

  const show = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (!open) openedByHover.current = true;
    setOpen(true);
  };
  const hideSoon = () => {
    if (picked) return; // on its way to the picked page
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };
  const link = (t: Item) => (
    <Link
      key={t.href}
      href={t.href}
      className="site-menu-item"
      aria-current={(picked ? picked === t.href : isActive(t)) ? 'page' : undefined}
      onClick={(e) => {
        // New tab / window clicks behave as usual.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (isActive(t)) {
          setOpen(false);
          return;
        }
        setPicked(t.href);
        router.prefetch(t.href);
        const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (goTimer.current) clearTimeout(goTimer.current);
        goTimer.current = setTimeout(() => router.push(t.href), calm ? 0 : SLIDE_MS);
      }}
    >
      {t.icon && <Icon name={t.icon} />}
      {t.label}
      {!!t.badge && (
        <span
          className="review-badge"
          title={`${t.badge} waiting for your review`}
          aria-label={`${t.badge} waiting for your review`}
        >
          {t.badge}
        </span>
      )}
    </Link>
  );

  return (
    <>
      <div className="site-place" aria-live="polite">
        {campaign && (
          <>
            <span className="site-place-campaign" title={campaign.name}>
              {campaign.name}
            </span>
            {scene?.sceneName && (
              <>
                <span className="site-place-sep" aria-hidden="true">
                  ·
                </span>
                <span className="site-place-scene" data-testid="live-scene-name">
                  {scene.sceneName}
                </span>
              </>
            )}
            {scene && (
              <span
                className={`site-place-dot${scene.live ? ' live' : ''}`}
                data-testid="live-status"
                data-status={scene.status}
                title={scene.statusText}
                aria-label={scene.statusText}
                role="img"
              />
            )}
          </>
        )}
      </div>
      <div
        ref={boxRef}
        className={`site-menu${open ? ' is-open' : ''}`}
        onMouseEnter={show}
        onMouseLeave={hideSoon}
      >
        <button
          type="button"
          className="site-menu-button"
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls="site-menu-list"
          onClick={() => {
            if (openedByHover.current) {
              openedByHover.current = false; // hover just opened it: keep it open
              setOpen(true);
              return;
            }
            setOpen((o) => !o);
          }}
        >
          <span aria-hidden="true">
            <Icon name="menu" />
          </span>{' '}
          Menu
          {toReview > 0 && (
            <span
              className="review-badge"
              data-testid="review-badge"
              title={`${toReview} character${toReview === 1 ? '' : 's'} waiting for your review`}
              aria-label={`${toReview} character${toReview === 1 ? '' : 's'} waiting for your review`}
            >
              {toReview}
            </span>
          )}
        </button>
        {open && (
          <nav id="site-menu-list" aria-label="Main" className="site-menu-list">
            <SlidingPill />
            {campaign && (
              <>
                <span className="site-menu-heading" title={campaign.name}>
                  {campaign.name}
                </span>
                {campaignItems.map(link)}
                <hr />
              </>
            )}
            {general.map(link)}
            <hr />
            <div className="site-menu-account">
              <span className="avatar" aria-hidden="true">
                {name.charAt(0).toUpperCase() || '?'}
              </span>
              <Link href="/profile" className="site-menu-item" onClick={() => setOpen(false)}>
                {name} · Account
              </Link>
            </div>
            <SignOutButton />
          </nav>
        )}
      </div>
    </>
  );
}
