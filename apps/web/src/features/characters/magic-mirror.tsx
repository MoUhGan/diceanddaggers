'use client';

import { backgroundById, classById, speciesById } from '@vtt/game-engine';
import {
  ForgeVoiceResponse,
  MIRROR_OPENING,
  MIRROR_QUESTIONS,
  MirrorTurnResponse,
  type ForgeVoice,
  type MirrorHero,
  type MirrorLine,
} from '@vtt/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';
import { Icon } from '../ui/icon';

/**
 * The Magic Mirror (owner request 2026-12-16): an optional guide in the character builder. An
 * old enchanted mirror asks a few plain questions; its mist clears as you answer, and at the
 * end it shows the hero it sees (class, background, species, name, look, backstory). Nothing is
 * kept until the player presses "Keep this hero", and every builder step can still be changed.
 * It speaks with its own voice when the server has one set up (each device can mute it).
 */

type Saved = { lines: MirrorLine[]; choices: string[]; hero: MirrorHero | null };
const storeKey = (actorId: string) => `vtt:mirror:${actorId}`;
const VOICE_KEY = 'vtt:mirror-voice';
const fresh = (): Saved => ({
  lines: [{ who: 'mirror', text: MIRROR_OPENING }],
  choices: ['Wren Ashdown', 'Brakka the Bold', 'Choose a name for me'],
  hero: null,
});

function load(actorId: string): Saved | null {
  try {
    const j = JSON.parse(localStorage.getItem(storeKey(actorId)) ?? 'null') as Saved | null;
    return j && Array.isArray(j.lines) && j.lines.length ? j : null;
  } catch {
    return null;
  }
}

/** How many characters of the line have been spoken by `t` seconds. */
function spokenBy(v: ForgeVoice, length: number, t: number): number {
  if (v.starts.length === length) {
    let n = 0;
    while (n < length && (v.starts[n] ?? Infinity) <= t) n += 1;
    return n;
  }
  return v.duration > 0 ? Math.floor((length * t) / v.duration) : length;
}

export function MagicMirror({
  campaignId,
  actorId,
  onKeep,
  onClose,
}: {
  campaignId: string;
  actorId: string;
  /** Apply the hero to the character (and builder); throws a user-facing failure. */
  onKeep: (hero: MirrorHero) => Promise<void>;
  onClose: () => void;
}) {
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/actors/${encodeURIComponent(actorId)}/mirror`;
  const [state, setState] = useState<Saved>(() => load(actorId) ?? fresh());
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState<null | 'think' | 'keep'>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState(Infinity);
  const [voiceOn, setVoiceOn] = useState(() => {
    try {
      return localStorage.getItem(VOICE_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const [voiceless, setVoiceless] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);

  const answers = state.lines.filter((l) => l.who === 'player').length;
  // The mist thins with every answer and is gone when the hero is shown.
  const mist = state.hero ? 0 : Math.max(0.15, 1 - answers / (MIRROR_QUESTIONS.length + 1));
  const last = state.lines[state.lines.length - 1];
  const lastMirror = last?.who === 'mirror' ? last.text : '';

  const hush = useCallback((stopSound: boolean) => {
    seqRef.current += 1;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    if (stopSound && audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setSpeaking(false);
  }, []);
  useEffect(() => () => hush(true), [hush]);

  /** Show a new Mirror line: spoken with the words following the voice, or typed out. */
  const present = useCallback(
    async (text: string) => {
      hush(true);
      setTyped(0);
      if (!voiceOn || voiceless) return;
      const seq = seqRef.current;
      try {
        const { json } = await callGameApi(`${base}/voice`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 1500) }),
        });
        if (seq !== seqRef.current) return;
        const v = ForgeVoiceResponse.parse(json).data;
        const audio = new Audio(`data:audio/mpeg;base64,${v.audio}`);
        audioRef.current = audio;
        await audio.play();
        if (seq !== seqRef.current) return;
        setSpeaking(true);
        const follow = () => {
          if (seq !== seqRef.current) return;
          if (audio.ended) {
            setTyped(Infinity);
            setSpeaking(false);
            frameRef.current = null;
            return;
          }
          setTyped(spokenBy(v, text.length, audio.currentTime));
          frameRef.current = requestAnimationFrame(follow);
        };
        frameRef.current = requestAnimationFrame(follow);
      } catch (err) {
        if (err instanceof GameApiError && err.failure.status === 503) setVoiceless(true);
        if (seq === seqRef.current) setSpeaking(false);
      }
    },
    [base, hush, voiceOn, voiceless],
  );

  // A fresh mirror speaks its opening line once.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (state.lines.length === 1) void present(MIRROR_OPENING);
  }, [present, state.lines.length]);

  // Typing (when the voice is not leading the words).
  useEffect(() => {
    if (speaking || typed >= lastMirror.length) return;
    const t = window.setTimeout(() => setTyped((n) => n + 2), 18);
    return () => window.clearTimeout(t);
  }, [typed, lastMirror, speaking]);

  useEffect(() => {
    try {
      localStorage.setItem(storeKey(actorId), JSON.stringify(state));
    } catch {
      /* not remembered: fine for this visit */
    }
  }, [actorId, state]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [state.lines.length, typed]);

  const answer = async (text: string) => {
    const said = text.trim();
    if (!said || busy || state.hero) return;
    const lines: MirrorLine[] = [...state.lines, { who: 'player', text: said.slice(0, 1000) }];
    setState((s) => ({ ...s, lines, choices: [] }));
    setInput('');
    setError(null);
    setBusy('think');
    hush(true);
    setTyped(Infinity);
    try {
      const { json } = await callGameApi(base, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lines }),
      });
      const turn = MirrorTurnResponse.parse(json).data;
      setState({
        lines: [...lines, { who: 'mirror', text: turn.say }],
        choices: turn.choices,
        hero: turn.hero,
      });
      void present(turn.say);
    } catch (err) {
      // Put the answer back so it can be sent again.
      setState((s) => ({ ...s, lines: s.lines.slice(0, -1) }));
      setInput(said);
      setError(describeFailure(err));
    } finally {
      setBusy(null);
    }
  };

  const restart = () => {
    hush(true);
    setError(null);
    opened.current = true;
    setState(fresh());
    void present(MIRROR_OPENING);
  };

  const keep = async () => {
    if (!state.hero) return;
    setBusy('keep');
    setError(null);
    try {
      await onKeep(state.hero);
      try {
        localStorage.removeItem(storeKey(actorId));
      } catch {
        /* fine */
      }
    } catch (err) {
      setError(describeFailure(err));
      setBusy(null);
    }
  };

  const toggleVoice = () => {
    const on = !voiceOn;
    setVoiceOn(on);
    try {
      localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');
    } catch {
      /* fine */
    }
    if (!on) {
      hush(true);
      setTyped(Infinity);
    }
  };

  const hero = state.hero;
  const cls = hero ? classById(hero.classId) : undefined;
  const bg = hero ? backgroundById(hero.backgroundId) : undefined;
  const sp = hero ? speciesById(hero.speciesId) : undefined;

  return (
    <div className="mirror-backdrop" role="dialog" aria-modal="true" aria-label="The Magic Mirror">
      <div className="mirror-room">
        <div className="mirror-top">
          <button
            type="button"
            className="link-button small"
            aria-pressed={voiceOn && !voiceless}
            disabled={voiceless}
            title={voiceless ? 'The Mirror has no voice on this server' : 'Mirror voice on or off'}
            onClick={toggleVoice}
          >
            <Icon name={voiceOn && !voiceless ? 'volume' : 'volume-off'} />{' '}
            {voiceless ? 'No voice' : voiceOn ? 'Voice on' : 'Voice off'}
          </button>
          <button type="button" className="link-button small" onClick={restart}>
            Start over
          </button>
          <button type="button" className="link-button small" onClick={onClose}>
            <Icon name="x" /> Close
          </button>
        </div>

        <div className="mirror-frame" aria-hidden="true">
          <div className="mirror-glass">
            {hero && cls && (
              <div className="mirror-reveal">
                <strong>{hero.name}</strong>
                <span>
                  {sp?.name ?? hero.speciesId} {cls.name}
                </span>
              </div>
            )}
            <div className="mirror-mist" style={{ opacity: mist }} />
          </div>
        </div>

        <div className="mirror-log" ref={logRef} aria-live="polite">
          {state.lines.map((l, i) => {
            const isLast = i === state.lines.length - 1 && l.who === 'mirror';
            return (
              <p key={i} className={l.who === 'mirror' ? 'mirror-says' : 'mirror-you'}>
                {isLast ? l.text.slice(0, typed) : l.text}
              </p>
            );
          })}
          {busy === 'think' && <p className="mirror-says muted">The glass ripples…</p>}
        </div>

        {error && (
          <p role="alert" className="error small">
            {error}
          </p>
        )}

        {hero ? (
          <div className="mirror-hero stack">
            <dl className="small">
              <dt>Name</dt>
              <dd>{hero.name}</dd>
              <dt>Class</dt>
              <dd>
                {cls?.name ?? hero.classId}
                {hero.why && <span className="muted"> · {hero.why}</span>}
              </dd>
              <dt>Background</dt>
              <dd>{bg?.name ?? hero.backgroundId}</dd>
              <dt>Species</dt>
              <dd>{sp?.name ?? hero.speciesId}</dd>
              <dt>Looks</dt>
              <dd>{hero.appearance}</dd>
              <dt>Story</dt>
              <dd>{hero.backstory}</dd>
            </dl>
            <p className="muted small">
              Keeping it fills in the name, looks and story, and picks this class, background and
              species in the builder. You still choose the rest, and you can change anything.
            </p>
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={busy !== null}
                onClick={() => void keep()}
              >
                {busy === 'keep' ? 'Keeping…' : 'Keep this hero'}
              </button>
              <button type="button" disabled={busy !== null} onClick={restart}>
                Ask again
              </button>
            </div>
          </div>
        ) : (
          <form
            className="mirror-answer"
            onSubmit={(e) => {
              e.preventDefault();
              void answer(input);
            }}
          >
            {state.choices.length > 0 && (
              <div className="mirror-choices" aria-label="Ideas">
                {state.choices.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="chip small"
                    disabled={busy !== null}
                    onClick={() => setInput(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
            <div className="row">
              <input
                aria-label="Your answer"
                value={input}
                maxLength={1000}
                placeholder="Answer the Mirror…"
                disabled={busy !== null}
                onChange={(e) => setInput(e.target.value)}
              />
              <button type="submit" className="primary" disabled={busy !== null || !input.trim()}>
                Answer
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void answer('You choose for me.')}
              >
                You choose
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
