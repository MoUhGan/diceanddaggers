'use client';

import { Icon } from '../features/ui/icon';
import {
  CampaignListResponse,
  MyCharactersResponse,
  type CampaignSummary,
  type MyCharacter,
} from '@vtt/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { callGameApi } from '../lib/game-api';
import { GameLogo } from './_components/game-logo';

const ROLE_TEXT: Record<CampaignSummary['myRole'], string> = {
  dm: 'You are the DM',
  co_dm: 'You are a co-DM',
  player: 'You are a player',
  spectator: 'You are watching',
};

type Data = { campaigns: CampaignSummary[]; characters: MyCharacter[] };

/**
 * The home screen after signing in (owner request 2026-11-22): the game's title and a
 * welcome, one big card back into the most recent campaign, and four doors (campaigns,
 * characters, a new campaign, joining with an invite).
 */
export function HomeScreen({ name }: { name: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([callGameApi('/api/campaigns'), callGameApi('/api/me/characters')])
      .then(([c, ch]) => {
        if (!live) return;
        setData({
          campaigns: CampaignListResponse.parse(c.json).data,
          characters: MyCharactersResponse.parse(ch.json).data,
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const open = (data?.campaigns ?? []).filter((c) => c.status !== 'archived');
  // The list comes most recently changed first.
  const last = open[0] ?? null;
  const hero =
    last?.myRole === 'player'
      ? (data?.characters.find((ch) => ch.campaign.id === last.id && ch.isSelected) ??
        data?.characters.find((ch) => ch.campaign.id === last.id) ??
        null)
      : null;
  const asDm = open.filter((c) => c.myRole === 'dm' || c.myRole === 'co_dm').length;
  const newestHero = [...(data?.characters ?? [])].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  )[0];

  return (
    <div className="home-screen">
      <header className="home-hero">
        <h1 className="home-hero-title">
          <GameLogo variant="hero" />
        </h1>
        <p className="home-hero-welcome">Welcome back, {name}</p>
      </header>

      {failed && (
        <p role="alert" className="alert">
          Could not load your campaigns. Try again shortly.
        </p>
      )}

      {!data && !failed ? (
        <div className="home-continue home-continue-loading" aria-busy="true">
          <p className="muted">Loading your adventures…</p>
        </div>
      ) : last ? (
        <section className="home-continue" aria-labelledby="continue-heading">
          <div className="home-continue-icon" aria-hidden="true">
            <Icon name="sword" />
          </div>
          <div className="home-continue-text">
            <p className="home-continue-kicker">Continue where you left off</p>
            <h2 id="continue-heading">{last.name}</h2>
            <p className="muted">
              {ROLE_TEXT[last.myRole]}
              {hero
                ? ` · playing ${hero.name}${hero.level ? `, level ${hero.level}` : ''}${
                    hero.classLabel ? ` ${hero.classLabel}` : ''
                  }`
                : ''}
              {last.status === 'draft' ? ' · draft' : ''}
            </p>
          </div>
          <div className="home-continue-actions">
            <Link
              href={`/campaigns/${encodeURIComponent(last.id)}/play`}
              className="button-link primary"
            >
              <Icon name="play" /> Join the table
            </Link>
            <Link href={`/campaigns/${encodeURIComponent(last.id)}`} className="button-link">
              Campaign page
            </Link>
          </div>
        </section>
      ) : data ? (
        <section className="home-continue" aria-labelledby="continue-heading">
          <div className="home-continue-icon" aria-hidden="true">
            <Icon name="map" />
          </div>
          <div className="home-continue-text">
            <p className="home-continue-kicker">Your first adventure</p>
            <h2 id="continue-heading">Start a campaign or join one</h2>
            <p className="muted">
              Run your own story as the DM, or use the invite link a DM sent you.
            </p>
          </div>
          <div className="home-continue-actions">
            <Link href="/campaigns/new" className="button-link primary">
              <Icon name="plus" /> New campaign
            </Link>
            <Link href="/join" className="button-link">
              <Icon name="ticket" /> Join with invite
            </Link>
          </div>
        </section>
      ) : null}

      <nav className="home-doors" aria-label="Main menu">
        <Link href="/campaigns" className="home-door">
          <span className="home-door-icon" aria-hidden="true">
            <Icon name="map" />
          </span>
          <strong>Your campaigns</strong>
          <small>
            {data
              ? open.length
                ? `${open.length} open${asDm ? ` · ${asDm} as DM` : ''}`
                : 'None yet'
              : ' '}
          </small>
        </Link>
        <Link href="/characters" className="home-door">
          <span className="home-door-icon" aria-hidden="true">
            <Icon name="shield" />
          </span>
          <strong>Your characters</strong>
          <small>
            {data
              ? newestHero
                ? `${data.characters.length} · latest ${newestHero.name}`
                : 'None yet'
              : ' '}
          </small>
        </Link>
        <Link href="/campaigns/new" className="home-door">
          <span className="home-door-icon" aria-hidden="true">
            <Icon name="plus" />
          </span>
          <strong>New campaign</strong>
          <small>Be the Dungeon Master</small>
        </Link>
        <Link href="/join" className="home-door">
          <span className="home-door-icon" aria-hidden="true">
            <Icon name="ticket" />
          </span>
          <strong>Join with invite</strong>
          <small>Use a DM&rsquo;s link</small>
        </Link>
      </nav>

      <p className="home-footer">
        <Link href="/profile">
          <Icon name="settings" /> Account
        </Link>
      </p>
    </div>
  );
}
