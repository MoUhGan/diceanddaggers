import Link from 'next/link';
import type { ReactNode } from 'react';
import { getServerSession } from '../../lib/session';
import { GameLogo } from './game-logo';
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
            <GameLogo variant="header" />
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
