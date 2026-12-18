import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import { getServerSession } from '../lib/session';
import { FrontStage } from './front-stage';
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
      <FrontStage>
        <header className="home-hero">
          <h1 className="home-hero-title">
            {/* The logo falls into place, then dust puffs out (owner request 2026-12-18). */}
            <span className="front-sign">
              <GameLogo variant="hero" fullSize />
            </span>
            <span className="front-dust" aria-hidden="true">
              {DUST.map((d, i) => (
                <span key={i} style={d as CSSProperties} />
              ))}
            </span>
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
      </FrontStage>
      <ServerStatus />
    </main>
  );
}

/**
 * Dust puffs kicked out from under the sign's two ends when it lands: where each starts
 * (--x across the sign), where it drifts (--dx, --dy), how big it grows (--s) and when.
 */
const DUST = [
  { '--x': '6%', '--dx': '-5.5rem', '--dy': '-1.6rem', '--s': '2.6', '--d': '0ms' },
  { '--x': '10%', '--dx': '-3.5rem', '--dy': '-2.8rem', '--s': '2', '--d': '40ms' },
  { '--x': '16%', '--dx': '-2rem', '--dy': '-0.8rem', '--s': '1.6', '--d': '90ms' },
  { '--x': '3%', '--dx': '-7rem', '--dy': '-0.4rem', '--s': '1.8', '--d': '60ms' },
  { '--x': '94%', '--dx': '5.5rem', '--dy': '-1.6rem', '--s': '2.6', '--d': '0ms' },
  { '--x': '90%', '--dx': '3.5rem', '--dy': '-2.8rem', '--s': '2', '--d': '40ms' },
  { '--x': '84%', '--dx': '2rem', '--dy': '-0.8rem', '--s': '1.6', '--d': '90ms' },
  { '--x': '97%', '--dx': '7rem', '--dy': '-0.4rem', '--s': '1.8', '--d': '60ms' },
];

/** A quiet line so a down game server says so instead of loading forever. */
function ServerStatus() {
  return (
    <footer className="server-status muted">
      <ApiStatus />
      <RealtimeStatus />
    </footer>
  );
}
