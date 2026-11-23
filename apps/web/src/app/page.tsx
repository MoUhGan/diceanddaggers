import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from '../lib/session';
import { HomeScreen } from './home-screen';

export const metadata: Metadata = { title: 'Dice & Daggers' };
// Personal data when signed in: rendered per request, never cached.
export const dynamic = 'force-dynamic';

/** The home screen when signed in (owner request 2026-11-22); a front door otherwise. */
export default async function HomePage() {
  const session = await getServerSession();
  if (session) {
    return (
      <main className="home-screen-main">
        <HomeScreen name={session.user.name} />
      </main>
    );
  }
  return (
    <main className="home-screen-main">
      <div className="home-screen">
        <header className="home-hero">
          <span className="home-hero-mark" aria-hidden="true">
            ⚔
          </span>
          <h1 className="home-hero-title">Dice &amp; Daggers</h1>
          <p className="home-hero-welcome">A private tabletop for you and your party</p>
        </header>
        <div className="home-front-actions">
          <Link href="/login" className="button-link primary">
            Sign in
          </Link>
          <Link href="/register" className="button-link">
            Create account
          </Link>
        </div>
      </div>
    </main>
  );
}
