import Link from 'next/link';
import type { ReactNode } from 'react';
import { getServerSession } from '../../lib/session';
import { MainNav } from './main-nav';
import { SiteNav } from './site-nav';

/**
 * Global shell (UI_UX_SPEC.md §3.1): brand, main tabs (Campaigns, Characters, Account) and
 * the account area. Which links show depends on the SERVER-validated session; this is
 * presentation only — every page and API call still checks access itself.
 *
 * Signed in, the header is "where you are" plus one ☰ Menu with everything else
 * (site-nav.tsx, owner request 2026-11-20).
 */
export async function AppShell({ children }: { children: ReactNode }) {
  const session = await getServerSession();
  const name = session?.user.name?.trim() || session?.user.email || '';
  return (
    <>
      <header className="site-header">
        <div className="app-header">
          <Link href="/" className="brand" aria-label="Dice and Daggers, home">
            <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
              <path
                d="M16 2 L29 9.5 V22.5 L16 30 L3 22.5 V9.5 Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              />
              <path
                d="M16 2 L16 11 M3 9.5 L9 13 M29 9.5 L23 13 M9 13 L16 11 L23 13 L20 22 L12 22 Z M12 22 L3 22.5 M20 22 L29 22.5 M12 22 L16 30 M20 22 L16 30"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
            </svg>
            <span>Dice &amp; Daggers</span>
          </Link>
          {session ? (
            <SiteNav name={name} />
          ) : (
            <nav aria-label="Main" className="app-nav">
              <MainNav signedIn={false} />
            </nav>
          )}
        </div>
      </header>
      {/* Desktop: the page never scrolls; this area (or panels inside it) does. */}
      <div className="app-content">{children}</div>
    </>
  );
}
