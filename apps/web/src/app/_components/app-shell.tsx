import Link from 'next/link';
import type { ReactNode } from 'react';
import { getServerSession } from '../../lib/session';
import { SignOutButton } from './sign-out-button';

/**
 * Global shell (UI_UX_SPEC.md §3.1): product name, main navigation and the account
 * menu. Which links show depends on the SERVER-validated session; this is presentation
 * only — every page and API call still checks access itself.
 *
 * Campaign-level navigation (Overview, Characters, Players & Invites …) is role-aware
 * and appears with the campaign pages; only implemented destinations are linked here.
 */
export async function AppShell({ children }: { children: ReactNode }) {
  const session = await getServerSession();
  return (
    <>
      <header className="app-header">
        <Link href="/" className="brand">
          Tabletop
        </Link>
        {session ? (
          <nav aria-label="Main" className="app-nav">
            <Link href="/campaigns">Campaigns</Link>
            <Link href="/profile">Account</Link>
            <SignOutButton />
          </nav>
        ) : (
          <nav aria-label="Main" className="app-nav">
            <Link href="/login">Sign in</Link>
            <Link href="/register">Create account</Link>
          </nav>
        )}
      </header>
      {children}
    </>
  );
}
