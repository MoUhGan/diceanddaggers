'use client';

import {
  CampaignDetail,
  CharacterReadinessResponse,
  CharacterResponse,
  Me,
  type CharacterListEntry,
  type CharacterSheet,
} from '@vtt/shared';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { SheetEditor } from '../../../../../features/characters/sheet-editor';
import { SheetPdfPanel } from '../../../../../features/characters/sheet-pdf-panel';
import { BuildSummary } from '../../../../../features/characters/build-summary';
import { PortraitUpload } from '../../../../../features/characters/character-portrait';
import { DeleteCharacter } from '../../../../../features/characters/delete-character';
import { LevelUpPanel } from '../../../../../features/characters/level-up-panel';
import { WaiverPanel } from '../../../../../features/characters/waiver-panel';
import { callGameApi, GameApiError } from '../../../../../lib/game-api';

/**
 * One character (T2.03/T2.04). Owners and the DM get the editor (read-only when the sheet is
 * locked for them); everyone else gets the summary. The server enforces all of it again.
 */

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | {
      kind: 'ready';
      entry: CharacterListEntry;
      me: string;
      campaign: CampaignDetail;
      /** Profiles that are PLAYERS (owner view only): waivers are only ever for players. */
      players: ReadonlySet<string>;
    };

const HEALTH_TEXT = { healthy: 'Healthy', wounded: 'Wounded', down: 'Down' } as const;
const OWNER_LOCK: Partial<Record<CharacterSheet['status'], string>> = {
  pending_review: 'Waiting for the DM’s review. You can edit it again after that.',
  rejected: 'The DM rejected this character. It can no longer be edited.',
  retired: 'This character is retired and can no longer be edited.',
};

/** Why this viewer cannot edit the sheet, or null (mirrors API_CONTRACTS §8.0 D). */
function lockReason(s: CharacterSheet, me: string, c: CampaignDetail): string | null {
  if (c.status === 'archived') return 'This campaign is archived, so characters are read-only.';
  const dm = c.isOwner || s.ownerProfileId !== me; // a full sheet of someone else = a manager
  return dm ? null : (OWNER_LOCK[s.status] ?? null);
}

export function CharacterView({ campaignId, actorId }: { campaignId: string; actorId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}`;
  const url = `${base}/actors/${encodeURIComponent(actorId)}`;
  const load = useCallback(async () => {
    try {
      const [a, me, c] = await Promise.all([
        callGameApi(url),
        callGameApi('/api/me'),
        callGameApi(base),
      ]);
      const campaign = CampaignDetail.parse((c.json as { data: unknown }).data);
      // Only the owner issues waivers; their roster says who is a player (T2.16).
      let players: ReadonlySet<string> = new Set();
      if (campaign.isOwner) {
        const r = CharacterReadinessResponse.parse(
          (await callGameApi(`${base}/character-readiness`)).json,
        ).data;
        if (r.view === 'manager') players = new Set(r.players.map((x) => x.profileId));
      }
      setState({
        kind: 'ready',
        entry: CharacterResponse.parse(a.json).data,
        me: Me.parse((me.json as { data: unknown }).data).profileId,
        campaign,
        players,
      });
    } catch (err) {
      setState(
        err instanceof GameApiError && err.failure.status === 404
          ? { kind: 'missing' }
          : { kind: 'error' },
      );
    }
  }, [url, base]);
  useEffect(() => {
    void load();
  }, [load]);

  const back = (
    <nav aria-label="Breadcrumb" className="breadcrumbs">
      <Link href={`/campaigns/${encodeURIComponent(campaignId)}/characters`}>Characters</Link>
    </nav>
  );
  if (state.kind === 'loading') return <p className="muted">Loading character…</p>;
  if (state.kind === 'missing') {
    return (
      <div>
        {back}
        <h1>Character not found</h1>
        <p>It may not exist, or you cannot see it.</p>
      </div>
    );
  }
  if (state.kind === 'error') {
    return (
      <div>
        {back}
        <p role="alert" className="alert">
          Could not load this character. Try again shortly.
        </p>
      </div>
    );
  }
  const e = state.entry;
  if (e.view === 'summary') {
    return (
      <div data-testid="character-summary">
        {back}
        <h1>{e.summary.name}</h1>
        <p className="muted">Played by {e.summary.ownerDisplayName}</p>
        <p>
          Condition: <strong>{HEALTH_TEXT[e.summary.healthBand]}</strong>
        </p>
      </div>
    );
  }
  // The campaign owner may let a player play an unfinished character for a while (T2.12).
  const waivable =
    state.campaign.isOwner &&
    state.campaign.status !== 'archived' &&
    e.sheet.ownerProfileId !== state.me &&
    ['draft', 'changes_requested', 'pending_review'].includes(e.sheet.status) &&
    state.players.has(e.sheet.ownerProfileId); // never for a co-DM's own character
  return (
    <>
      {back}
      {waivable && (
        <WaiverPanel
          campaignId={campaignId}
          actorId={e.sheet.id}
          profileId={e.sheet.ownerProfileId}
          playerName={e.sheet.ownerDisplayName}
          allowed={state.campaign.settings.characters.allowTemporaryIncompleteOverride}
        />
      )}
      <SheetEditor
        key={e.sheet.version}
        url={url}
        sheet={e.sheet}
        lockFor={(s) => lockReason(s, state.me, state.campaign)}
        profile={state.campaign.settings.characters.completenessProfile}
        canReview={
          state.campaign.canReviewCharacters &&
          (e.sheet.ownerProfileId !== state.me || state.campaign.isOwner)
        }
        submitAs={
          e.sheet.ownerProfileId !== state.me
            ? null
            : state.campaign.settings.characters.approvalRequired
              ? 'review'
              : 'ready'
        }
        portraitAction={
          state.campaign.status !== 'archived' &&
          (e.sheet.ownerProfileId === state.me || state.campaign.isOwner) &&
          e.sheet.status !== 'retired' &&
          e.sheet.status !== 'rejected' ? (
            <PortraitUpload
              campaignId={campaignId}
              actorId={e.sheet.id}
              hasPortrait={!!e.sheet.portraitAssetId}
              onDone={() => void load()}
              compact
            />
          ) : undefined
        }
        tools={
          <>
            <LevelUpPanel
              campaignId={campaignId}
              sheet={e.sheet}
              canLevel={
                state.campaign.status !== 'archived' &&
                (e.sheet.ownerProfileId === state.me || state.campaign.isOwner)
              }
              onDone={() => void load()}
            />
            <BuildSummary
              sheet={e.sheet}
              builderHref={`/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(e.sheet.id)}/builder`}
              canBuild={
                lockReason(e.sheet, state.me, state.campaign) === null &&
                e.sheet.status !== 'retired' &&
                e.sheet.status !== 'rejected'
              }
            />
            <SheetPdfPanel
              campaignId={campaignId}
              actorId={e.sheet.id}
              initial={e.sheet.sheetPdf}
              canChange={
                state.campaign.status !== 'archived' &&
                (e.sheet.ownerProfileId === state.me
                  ? e.sheet.status !== 'retired' && e.sheet.status !== 'rejected'
                  : state.campaign.isOwner)
              }
              version={e.sheet.version}
              canFill={lockReason(e.sheet, state.me, state.campaign) === null}
              onFilled={() => void load()}
            />
          </>
        }
      />
      {state.campaign.status !== 'archived' &&
        (e.sheet.ownerProfileId === state.me || state.campaign.isOwner) && (
          <DeleteCharacter
            campaignId={campaignId}
            actorId={e.sheet.id}
            name={e.sheet.name}
            version={e.sheet.version}
          />
        )}
    </>
  );
}
