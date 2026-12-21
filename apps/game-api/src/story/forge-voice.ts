import type { FastifyInstance } from 'fastify';
import { ERROR_CODES, ForgeVoiceRequest, type ForgeVoice } from '@vtt/shared';
import { ApiError } from '../http/api-error.js';
import { uuidParam } from '../http/params.js';
import {
  forbidden,
  loadCampaignAccess,
  notFound,
  requirePrincipal,
  type Queryable,
} from '../security/campaign-access.js';
import { can } from '../security/capabilities.js';
import { createDailyCap } from './story-ai.js';

/**
 * The Keeper of Tales' voice (owner request 2026-12-01): ElevenLabs reads one of the Keeper's
 * lines aloud and says when each character is spoken, so the screen prints the words at the
 * speed he talks.
 *
 *   POST /api/campaigns/:id/story/forge/voice  { text } → { audio (mp3, base64), starts, duration }
 *
 * DM only (the same rule as the Forge itself). The key stays on the server; only the Keeper's
 * line is sent to ElevenLabs. Never logs the text.
 */

export type VoiceConfig = { apiKey: string; voiceId: string; model: string };

/** Spoken lines per campaign per day (cost control; a conversation is about ten lines). */
const VOICE_DAILY_LIMIT = 200;

export type SpeakResult =
  | { kind: 'ok'; voice: ForgeVoice }
  | { kind: 'unavailable'; message: string }
  | { kind: 'failed'; message: string };

/**
 * The line as sent to the voice (owner request 2026-12-20: he spoke too slowly). Line breaks and
 * "..." each cost him up to a second of silence, so they become spaces and a comma. The length
 * stays the same, so the timings still match the text on screen.
 */
export const spokenText = (text: string): string =>
  text.replace(/\.{2,}/g, (d) => ','.padEnd(d.length, ' ')).replace(/\s/g, ' ');

/** Ask ElevenLabs to speak `text`; the timings line up with `text` character by character. */
export async function speakKeeper(
  cfg: VoiceConfig,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SpeakResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetchImpl(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}/with-timestamps?output_format=mp3_44100_128`,
      {
        method: 'POST',
        signal: controller.signal,
        headers: { 'xi-api-key': cfg.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ text: spokenText(text), model_id: cfg.model }),
      },
    );
    if (res.status === 401 || res.status === 403) {
      return {
        kind: 'unavailable',
        message: 'The voice key was refused. Check the server settings.',
      };
    }
    if (res.status === 429) {
      return { kind: 'failed', message: 'The voice service is busy or out of credit.' };
    }
    if (!res.ok) return { kind: 'failed', message: 'The voice service had a problem.' };
    const j = (await res.json()) as {
      audio_base64?: unknown;
      alignment?: {
        characters?: unknown;
        character_start_times_seconds?: unknown;
        character_end_times_seconds?: unknown;
      } | null;
    };
    const audio = typeof j.audio_base64 === 'string' ? j.audio_base64 : '';
    const a = j.alignment ?? {};
    const starts = Array.isArray(a.character_start_times_seconds)
      ? a.character_start_times_seconds.filter((n): n is number => typeof n === 'number')
      : [];
    const ends = Array.isArray(a.character_end_times_seconds)
      ? a.character_end_times_seconds.filter((n): n is number => typeof n === 'number')
      : [];
    if (!audio) return { kind: 'failed', message: 'The voice service sent no audio.' };
    // Timings that do not match the text are dropped; the screen then paces by the audio length.
    const aligned = starts.length === text.length ? starts : [];
    return { kind: 'ok', voice: { audio, starts: aligned, duration: ends.at(-1) ?? 0 } };
  } catch {
    return { kind: 'failed', message: 'The voice service did not answer.' };
  } finally {
    clearTimeout(timer);
  }
}

export function registerForgeVoiceRoute(
  app: FastifyInstance,
  db: Queryable,
  voice: VoiceConfig | null,
  speak: typeof speakKeeper = speakKeeper,
): void {
  const cap = createDailyCap(VOICE_DAILY_LIMIT);
  app.post(
    '/api/campaigns/:campaignId/story/forge/voice',
    { config: { access: { campaign: 'campaign.read' } } },
    async (req, reply) => {
      const campaignId = uuidParam(req, 'campaignId');
      const a = await loadCampaignAccess(db, campaignId, requirePrincipal(req.principal).profileId);
      if (!a) throw notFound();
      if (!can(a, 'story.write')) throw forbidden('Only the DM can hear the Keeper.');
      if (!voice) throw new ApiError(503, 'VOICE_UNAVAILABLE', 'The Keeper has no voice set up.');
      const parsed = ForgeVoiceRequest.safeParse(req.body);
      if (!parsed.success) {
        throw new ApiError(422, ERROR_CODES.VALIDATION_FAILED, 'Nothing to say.');
      }
      if (!cap.take(campaignId)) {
        throw new ApiError(429, ERROR_CODES.RATE_LIMITED, 'The Keeper is hoarse for today.');
      }
      const r = await speak(voice, parsed.data.text);
      if (r.kind === 'unavailable') throw new ApiError(503, 'VOICE_UNAVAILABLE', r.message);
      if (r.kind === 'failed') throw new ApiError(502, 'VOICE_FAILED', r.message);
      reply.header('cache-control', 'private, no-store');
      return { data: r.voice, meta: { requestId: req.id } };
    },
  );
}
