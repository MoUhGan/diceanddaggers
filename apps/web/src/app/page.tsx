import type { Metadata } from 'next';
import Link from 'next/link';
import { getServerSession } from '../lib/session';
import { HomeScreen } from './home-screen';
import { GameLogo } from './_components/game-logo';
import { ApiStatus } from './api-status';
import { RealtimeStatus } from './realtime-status';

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
        <ServerStatus />
      </main>
    );
  }
  return (
    <main className="home-screen-main">
      <div className="home-screen">
        <header className="home-hero">
          <h1 className="home-hero-title">
            <GameLogo variant="hero" />
          </h1>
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
      <ServerStatus />
    </main>
  );
}

/** A quiet line so a down game server says so instead of loading forever. */
function ServerStatus() {
  return (
    <footer className="server-status muted">
      <ApiStatus />
      <RealtimeStatus />
      {/* The SRD's CC-BY-4.0 licence requires this credit somewhere in the app; it lives only here. */}
      <span className="srd-credit">
        Includes material from the System Reference Document 5.2.1 by Wizards of the Coast LLC
        (CC-BY-4.0).
      </span>
    </footer>
  );
}
