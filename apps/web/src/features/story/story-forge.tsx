'use client';

import { Icon } from '../ui/icon';
import {
  CampaignWishesResponse,
  EMPTY_BRIEF,
  FORGE_DM_EXPERIENCE,
  FORGE_EXPERIENCE,
  FORGE_LENGTH_INFO,
  FORGE_LENGTHS,
  FORGE_PACE,
  FORGE_QUESTIONS,
  ForgeBrief,
  ForgeTurnResponse,
  ForgeVoiceResponse,
  StoryDoc,
  briefToGenerate,
  forgeLevels,
  forgePath,
  type ForgeLength,
  type ForgeLine,
  type ForgeVoice,
} from '@vtt/shared';
import { VT323 } from 'next/font/google';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';

const pixel = VT323({ weight: '400', subsets: ['latin'], display: 'swap' });

/**
 * The Story Forge (owner request 2026-11-24): the Keeper of Tales, an AI guide in a glowing
 * old terminal, asks the DM a few questions and fills in the brief beside the screen. "Write"
 * hands the brief to the story writer; the draft then shows in the usual preview (never saved
 * without the DM).
 *
 * Owner request 2026-12-01: the length (one-shot to long campaign), players, level, experience
 * and play style are picked with buttons first; a one-shot asks four questions, a campaign
 * seven, each in plain words. The Keeper speaks with a voice, and his words print as he says
 * them (the DM can turn the voice off).
 *
 * The conversation is kept in this browser (localStorage), so the DM can leave and return.
 */

type Shown = ForgeLine & { system?: boolean };
type Saved = {
  lines: ForgeLine[];
  brief: ForgeBrief;
  act: number;
  done: boolean;
  choices: string[];
};
type Setup = {
  length: ForgeLength | '';
  players: number;
  level: number;
  experience: keyof typeof FORGE_EXPERIENCE;
  dmExperience: keyof typeof FORGE_DM_EXPERIENCE;
  pace: keyof typeof FORGE_PACE;
};

const NL = String.fromCharCode(10);

/** Block letters for the title banner (5 rows each). */
const FONT: Record<string, string[]> = {
  D: ['██████ ', '██   ██', '██   ██', '██   ██', '██████ '],
  I: ['██', '██', '██', '██', '██'],
  C: [' ██████', '██     ', '██     ', '██     ', ' ██████'],
  E: ['███████', '██     ', '█████  ', '██     ', '███████'],
  A: [' █████ ', '██   ██', '███████', '██   ██', '██   ██'],
  G: [' ██████ ', '██      ', '██   ███', '██    ██', ' ██████ '],
  R: ['██████ ', '██   ██', '██████ ', '██   ██', '██   ██'],
  S: [' ██████', '██     ', ' █████ ', '     ██', '██████ '],
  '&': [' ████  ', '██  ██ ', ' ████ █', '██  ██ ', ' ████ █'],
  ' ': ['  ', '  ', '  ', '  ', '  '],
};
function banner(word: string): string {
  const glyphs = word.split('').map((ch) => FONT[ch] ?? ['', '', '', '', '']);
  return [0, 1, 2, 3, 4]
    .map((row) =>
      glyphs
        .map((g) => {
          const w = Math.max(...g.map((r) => r.length));
          return (g[row] ?? '').padEnd(w, ' ');
        })
        .join('  '),
    )
    .join(NL);
}
const LOGO_TOP = banner('DICE &');
const LOGO_BOTTOM = banner('DAGGERS');
const SWORDS = '<]::::::::::::::[]==o   *   o==[]::::::::::::::[>';
const BOOT = [
  '> kindling the lantern...',
  '> unrolling the old maps...',
  '> sharpening the quill...',
  '> the Keeper stirs.',
];

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

/** The Keeper's first words, after the setup: who the tale is for, then the first question. */
function greeting(b: ForgeBrief): string {
  const heroes = `${NUMBER_WORDS[b.players] ?? b.players} hero${b.players === 1 ? '' : 'es'}`;
  const table =
    b.length === 'oneshot'
      ? `A single night's tale for ${heroes} of level ${b.levelRange}. Short tales burn brightest.`
      : `A tale of ${NUMBER_WORDS[b.chapters] ?? b.chapters} chapters for ${heroes}, starting at level ${b.levelRange.split('-')[0]}.`;
  return [
    'Ah... a new hand at the table.',
    '',
    `Welcome, Traveler, to the Forge of Worlds. ${table}`,
    '',
    'First: what should this tale feel like to play? Name a book, movie or game with that feel.',
  ].join(NL);
}
const MOOD_CHOICES = [
  'Creepy and tense, like a ghost story',
  'Swashbuckling fun, like a pirate movie',
  'Grim and desperate, like a war story',
];
/** The DM hands this part to the Keeper (owner request 2026-11-24: answer it yourself, or not). */
const KEEPER_WRITES =
  'You write this part for me: invent something fitting and unexpected, and tell me what you chose.';
const HELP = [
  'Commands:',
  '  (type)     answer in your own words, then Enter',
  '  1-3        copy that example into your answer to change it',
  '  /keeper    let the Keeper write this part',
  '  /back      undo your last answer',
  '  /write     write it now',
  '  /restart   start over',
].join(NL);

const BRIEF_ROWS: { key: keyof ForgeBrief; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'premise', label: 'Premise' },
  { key: 'genre', label: 'Genre' },
  { key: 'tone', label: 'Tone' },
  { key: 'worldRule', label: 'World rule' },
  { key: 'villain', label: 'Villain' },
  { key: 'stakes', label: 'Stakes' },
  { key: 'clock', label: 'Countdown' },
  { key: 'heroHooks', label: 'The heroes' },
  { key: 'inspirations', label: 'Mood from' },
  { key: 'avoid', label: 'Avoid' },
  { key: 'extras', label: 'Also' },
];
/** Rows a shorter tale never asks about. */
const HIDDEN_ROWS: Partial<Record<ForgeLength, (keyof ForgeBrief)[]>> = {
  oneshot: ['worldRule', 'clock', 'avoid'],
  two: ['worldRule'],
  short: ['worldRule'],
};

const storeKey = (id: string) => `forge:${id}`;
const VOICE_KEY = 'forge:voice';
/** How fast the Keeper talks (1 = as recorded). Pitch is kept; the printed words follow along. */
const VOICE_SPEED = 1.1;
const fresh = (): Saved => ({ lines: [], brief: EMPTY_BRIEF, act: 1, done: false, choices: [] });
function readSaved(j: Partial<Saved> | null | undefined): Saved | null {
  if (!j) return null;
  const brief = ForgeBrief.safeParse(j.brief);
  if (!Array.isArray(j.lines) || !brief.success) return null;
  return {
    lines: j.lines.filter((l): l is ForgeLine => !!l && typeof l.text === 'string'),
    brief: brief.data,
    act: typeof j.act === 'number' ? j.act : 1,
    done: j.done === true,
    choices: Array.isArray(j.choices) ? j.choices.filter((c) => typeof c === 'string') : [],
  };
}
/** The saved conversation and its undo steps (so /back works after a reload too). */
function load(id: string): { state: Saved; history: Saved[] } | null {
  try {
    const raw = localStorage.getItem(storeKey(id));
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<Saved> & { history?: Partial<Saved>[] };
    const state = readSaved(j);
    if (!state) return null;
    const history = (Array.isArray(j.history) ? j.history : [])
      .map(readSaved)
      .filter((h): h is Saved => h !== null);
    return { state, history };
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

export function StoryForge({
  campaignId,
  onDraft,
  onClose,
}: {
  campaignId: string;
  onDraft: (story: StoryDoc) => void;
  onClose: () => void;
}) {
  // Read the saved conversation once, before anything can be written back (the Forge only
  // mounts in the browser, after the DM opens it). Conversations from before the setup buttons
  // (no length) start over.
  const [resumed] = useState(() => {
    const found = load(campaignId);
    return found && found.state.brief.length && found.state.lines.some((l) => l.who === 'dm')
      ? found
      : null;
  });
  const [state, setState] = useState<Saved>(() => resumed?.state ?? fresh());
  const [history, setHistory] = useState<Saved[]>(() => resumed?.history ?? []);
  const [setup, setSetup] = useState<Setup>({
    length: '',
    players: 4,
    level: 1,
    experience: 'mixed',
    dmExperience: 'first',
    pace: 'balanced',
  });
  const [boot, setBoot] = useState<string[] | null>(null);
  const [notes, setNotes] = useState<{ after: number; text: string }[]>(() => {
    if (!resumed) return [];
    const of = resumed.state.brief.title || resumed.state.brief.premise.slice(0, 60);
    return [
      {
        after: resumed.state.lines.length,
        text: `Ah... you return, Traveler.${of ? ` We were speaking of "${of}".` : ''}`,
      },
    ];
  });
  const [typed, setTyped] = useState<number>(Infinity);
  const [busy, setBusy] = useState<null | 'think' | 'write'>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [editing, setEditing] = useState<keyof ForgeBrief | null>(null);
  const [wishes, setWishes] = useState(0);
  const [useWishes, setUseWishes] = useState(true);
  // The voice: on unless the DM turned it off; `voiceless` once the server says it has none.
  const [voiceOn, setVoiceOn] = useState(() => {
    try {
      return localStorage.getItem(VOICE_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const [voiceless, setVoiceless] = useState(false);
  /** 'wait' while the voice is fetched, 'speak' while it plays (the words follow the voice). */
  const [voice, setVoice] = useState<null | 'wait' | 'speak'>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const speakSeq = useRef(0);
  const screenRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bootTimer = useRef<number | null>(null);

  /** Stop following the voice; with `silence`, also stop the sound. */
  const stopFollowing = useCallback((silence: boolean) => {
    speakSeq.current += 1;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    if (silence && audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setVoice(null);
  }, []);

  /** Any key or click: show everything at once (the voice keeps talking). */
  const skip = () => {
    if (bootTimer.current !== null) window.clearInterval(bootTimer.current);
    bootTimer.current = null;
    setBoot(null);
    stopFollowing(false);
    setTyped(Infinity);
  };

  /**
   * Show the Keeper's new line: spoken, with the words printed as he says them, or typed out
   * when the voice is off or not available.
   */
  const present = useCallback(
    async (text: string) => {
      stopFollowing(true);
      setTyped(0);
      if (!voiceOn || voiceless) return;
      const seq = speakSeq.current;
      setVoice('wait');
      try {
        const { json } = await callGameApi(
          `/api/campaigns/${encodeURIComponent(campaignId)}/story/forge/voice`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text }),
          },
        );
        if (seq !== speakSeq.current) return;
        const v = ForgeVoiceResponse.parse(json).data;
        const audio = new Audio(`data:audio/mpeg;base64,${v.audio}`);
        audio.playbackRate = VOICE_SPEED;
        audioRef.current = audio;
        await audio.play();
        if (seq !== speakSeq.current) return;
        setVoice('speak');
        const follow = () => {
          if (seq !== speakSeq.current) return;
          if (audio.ended) {
            setTyped(Infinity);
            setVoice(null);
            frameRef.current = null;
            return;
          }
          setTyped(spokenBy(v, text.length, audio.currentTime));
          frameRef.current = requestAnimationFrame(follow);
        };
        frameRef.current = requestAnimationFrame(follow);
      } catch (err) {
        if (err instanceof GameApiError && err.failure.status === 503) setVoiceless(true);
        // No voice this time: the words type out as before.
        if (seq === speakSeq.current) setVoice(null);
      }
    },
    [campaignId, stopFollowing, voiceOn, voiceless],
  );

  // Silence when the Forge closes.
  useEffect(() => () => stopFollowing(true), [stopFollowing]);

  const toggleVoice = () => {
    const on = !voiceOn;
    setVoiceOn(on);
    try {
      localStorage.setItem(VOICE_KEY, on ? 'on' : 'off');
    } catch {
      /* not remembered: fine */
    }
    if (!on) {
      stopFollowing(true);
      setTyped(Infinity);
    }
  };

  // A new conversation boots up; a resumed one just shows where it was.
  useEffect(() => {
    if (resumed) return;
    const quiet = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (quiet) return;
    setBoot([]);
    let i = 0;
    const t = window.setInterval(() => {
      i += 1;
      if (i > BOOT.length) {
        window.clearInterval(t);
        bootTimer.current = null;
        setBoot(null);
      } else setBoot(BOOT.slice(0, i));
    }, 450);
    bootTimer.current = t;
    return () => window.clearInterval(t);
  }, [resumed]);

  // Keep the conversation in this browser.
  useEffect(() => {
    try {
      localStorage.setItem(
        storeKey(campaignId),
        JSON.stringify({ ...state, history: history.slice(-12) }),
      );
    } catch {
      /* storage full or blocked: the forge still works for this visit */
    }
  }, [campaignId, state, history]);

  // The players' magic item wishes (count only), for the write step.
  useEffect(() => {
    let live = true;
    callGameApi(`/api/campaigns/${encodeURIComponent(campaignId)}/wishes`)
      .then(({ json }) => {
        if (!live) return;
        const n = CampaignWishesResponse.parse(json).data.characters.reduce(
          (t, c) => t + c.wishes.filter((w) => w.status !== 'declined').length,
          0,
        );
        setWishes(n);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [campaignId]);

  // Type out the Keeper's latest line (unless the voice is leading it).
  const last = state.lines[state.lines.length - 1];
  const lastKeeper = last?.who === 'keeper' ? last.text : '';
  useEffect(() => {
    if (voice || typed >= lastKeeper.length) return;
    const t = window.setTimeout(() => setTyped((n) => n + 2), 16);
    return () => window.clearTimeout(t);
  }, [typed, lastKeeper, voice]);
  const typing = boot !== null || typed < lastKeeper.length;

  const inSetup = !state.brief.length;

  // Follow the newest line once the talk has begun. The opening screen
  // (logo and table questions) stays at the top; the Traveler scrolls down.
  useEffect(() => {
    const el = screenRef.current;
    if (!el || inSetup) return;
    el.scrollTop = el.scrollHeight;
  }, [inSetup, state.lines.length, typed, boot, busy, error, notes]);
  useEffect(() => {
    if (!busy && !inSetup) inputRef.current?.focus();
  }, [busy, state.lines.length, inSetup]);

  const begin = () => {
    if (!setup.length || busy) return;
    const chapters = FORGE_LENGTH_INFO[setup.length].chapters;
    const brief: ForgeBrief = {
      ...EMPTY_BRIEF,
      length: setup.length,
      players: setup.players,
      chapters,
      levelRange: forgeLevels(setup.length, setup.level),
      experience: setup.experience,
      dmExperience: setup.dmExperience,
      pace: setup.pace,
    };
    const text = greeting(brief);
    skip();
    setHistory((h) => [...h, state]);
    setState({
      lines: [{ who: 'keeper', text }],
      brief,
      act: 1,
      done: false,
      choices: MOOD_CHOICES,
    });
    void present(text);
  };

  const say = useCallback(
    async (answer: string) => {
      if (busy) return;
      const before = state;
      const lines: ForgeLine[] = [...before.lines, { who: 'dm', text: answer.slice(0, 1500) }];
      stopFollowing(true);
      setTyped(Infinity);
      setHistory((h) => [...h, before]);
      setState({ ...before, lines, choices: [] });
      setBusy('think');
      setError(null);
      try {
        const { json } = await callGameApi(
          `/api/campaigns/${encodeURIComponent(campaignId)}/story/forge`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ act: before.act, lines: lines.slice(-80), brief: before.brief }),
          },
        );
        const turn = ForgeTurnResponse.parse(json).data;
        setState({
          lines: [...lines, { who: 'keeper', text: turn.say }],
          brief: turn.brief,
          act: turn.act,
          done: turn.done,
          choices: turn.choices,
        });
        void present(turn.say);
      } catch (err) {
        // Put the answer back so nothing is lost.
        setHistory((h) => h.slice(0, -1));
        setState(before);
        setInput(answer);
        setError(
          err instanceof GameApiError && err.failure.status === 503
            ? 'The lantern will not light: the AI helper is not set up on this server. Use Upload a story file or Write it myself instead.'
            : describeFailure(err),
        );
      } finally {
        setBusy(null);
      }
    },
    [busy, campaignId, state, present, stopFollowing],
  );

  const write = async () => {
    if (busy) return;
    stopFollowing(true);
    setTyped(Infinity);
    setBusy('write');
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/story/generate`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...briefToGenerate(state.brief, state.lines),
            useWishes: wishes > 0 && useWishes,
          }),
        },
      );
      const draft = StoryDoc.parse((json as { data: { draft: unknown } }).data.draft);
      onDraft(draft);
    } catch (err) {
      // The AI's own reason (502/503: "did not fit the story format", "busy"…) beats a generic line.
      setError(
        err instanceof GameApiError && (err.failure.status === 502 || err.failure.status === 503)
          ? `${err.failure.message} Your brief is kept: press [W] to try again.`
          : describeFailure(err),
      );
    } finally {
      setBusy(null);
    }
  };

  const back = () => {
    const prev = history[history.length - 1];
    if (!prev || busy) return;
    stopFollowing(true);
    setHistory((h) => h.slice(0, -1));
    setState(prev);
    setTyped(Infinity);
    setError(null);
  };

  const restart = () => {
    if (busy) return;
    if (!window.confirm('Start over? The conversation and the brief are cleared.')) return;
    stopFollowing(true);
    setHistory([]);
    setNotes([]);
    setState(fresh());
    setTyped(Infinity);
    setError(null);
  };

  const submit = (raw: string) => {
    const text = raw.trim();
    if (!text || busy || inSetup) return;
    if (typing) skip();
    const cmd = text.toLowerCase();
    setInput('');
    if (cmd === '/help') {
      setNotes((n) => [...n, { after: state.lines.length, text: HELP }]);
      return;
    }
    if (cmd === '/back') return back();
    if (cmd === '/restart') return restart();
    if (cmd === '/write' || (state.done && cmd === 'w')) return void write();
    if (cmd === '/keeper' || cmd === '/surprise' || cmd === '/skip') return void say(KEEPER_WRITES);
    if (cmd.startsWith('/')) {
      setNotes((n) => [...n, { after: state.lines.length, text: 'Unknown command. Try /help.' }]);
      return;
    }
    // A number copies that example into the answer line, to change before sending.
    const example = /^[1-4]$/.test(cmd) ? state.choices[Number(cmd) - 1] : undefined;
    if (example) {
      stopFollowing(true);
      setTyped(Infinity);
      setInput(example);
      inputRef.current?.focus();
      return;
    }
    void say(text);
  };

  // Escape closes; any key finishes the words on screen.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing) onClose();
      else if (typing && e.key !== 'Tab') skip();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose, typing, editing]);

  const path = forgePath(state.brief.length);
  const answers = state.lines.filter((l) => l.who === 'dm').length;
  const current = Math.min(answers, path.length - 1);
  const currentId = path[current];
  const bar = (n: number, of: number) =>
    '▓'.repeat(Math.min(of, n)) + '░'.repeat(Math.max(0, of - n));
  const shownLines: Shown[] = [];
  state.lines.forEach((l, i) => {
    shownLines.push(l);
    for (const n of notes)
      if (n.after === i + 1) shownLines.push({ who: 'keeper', text: n.text, system: true });
  });
  const lastIndex = state.lines.length - 1;
  // The parts of the brief the question being asked now will fill.
  const filling = new Set<keyof ForgeBrief>(
    state.done || inSetup || !currentId ? [] : FORGE_QUESTIONS[currentId].fills,
  );
  const lengthNow = inSetup ? setup.length : state.brief.length;
  const hidden = new Set(lengthNow ? (HIDDEN_ROWS[lengthNow] ?? []) : []);
  // While setting up, the brief shows the choices so far.
  const shownLength = inSetup ? setup.length : state.brief.length;
  const shownPlayers = inSetup ? setup.players : state.brief.players;
  const shownLevels = inSetup
    ? setup.length
      ? forgeLevels(setup.length, setup.level)
      : String(setup.level)
    : state.brief.levelRange;
  const oneShot = shownLength === 'oneshot';
  const writeLabel = oneShot ? 'Write my one-shot' : 'Write my campaign';

  const setBriefField = (k: keyof ForgeBrief, v: string) =>
    setState((s) => ({ ...s, brief: { ...s.brief, [k]: v } }));

  const pick = <K extends keyof Setup>(k: K, v: Setup[K]) => setSetup((s) => ({ ...s, [k]: v }));

  return (
    <div
      className={`forge-overlay ${pixel.className}`}
      role="dialog"
      aria-modal="true"
      aria-label="The Story Forge"
    >
      <div className="forge-frame">
        <section className="forge-crt" aria-label="The Keeper of Tales">
          <div className="forge-bezel-top">
            <span>THE FORGE OF WORLDS</span>
            <span className="forge-bezel-btns">
              {!voiceless && (
                <button
                  type="button"
                  className="forge-x"
                  aria-pressed={voiceOn}
                  title={voiceOn ? 'Mute the Keeper' : 'Let the Keeper speak'}
                  onClick={toggleVoice}
                >
                  <Icon name="music" /> {voiceOn ? 'voice on' : 'voice off'}
                </button>
              )}
              <button type="button" className="forge-x" onClick={onClose}>
                [ESC] close
              </button>
            </span>
          </div>
          <div
            className="forge-screen"
            ref={screenRef}
            onClick={() => {
              if (typing) skip();
              if (!inSetup) inputRef.current?.focus();
            }}
          >
            <div className="forge-logo" role="img" aria-label="Dice and Daggers">
              <pre>{LOGO_TOP}</pre>
              <pre>{LOGO_BOTTOM}</pre>
              <pre className="forge-swords">{SWORDS}</pre>
            </div>
            <p className="forge-title">-=≡ THE KEEPER OF TALES ≡=-</p>
            {boot !== null ? (
              <div className="forge-dim">
                {boot.map((b) => (
                  <div key={b}>{b}</div>
                ))}
                <span className="forge-cursor">█</span>
              </div>
            ) : inSetup ? (
              <form
                className="forge-setup"
                onSubmit={(e) => {
                  e.preventDefault();
                  begin();
                }}
              >
                <p className="forge-line">Before we begin, Traveler: tell me about your table.</p>
                <fieldset>
                  <legend>HOW LONG IS THE TALE?</legend>
                  {FORGE_LENGTHS.map((l) => (
                    <button
                      key={l}
                      type="button"
                      className="forge-pick"
                      aria-pressed={setup.length === l}
                      onClick={() => pick('length', l)}
                    >
                      {FORGE_LENGTH_INFO[l].label}
                      <small>{FORGE_LENGTH_INFO[l].hint}</small>
                    </button>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>HOW MANY PLAYERS?</legend>
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="forge-pick"
                      aria-pressed={setup.players === n}
                      onClick={() => pick('players', n)}
                    >
                      {n}
                    </button>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>STARTING LEVEL</legend>
                  <button
                    type="button"
                    className="forge-pick"
                    aria-label="Lower starting level"
                    disabled={setup.level <= 1}
                    onClick={() => pick('level', setup.level - 1)}
                  >
                    -
                  </button>
                  <span className="forge-level" aria-live="polite">
                    {setup.level}
                  </span>
                  <button
                    type="button"
                    className="forge-pick"
                    aria-label="Raise starting level"
                    disabled={setup.level >= 20}
                    onClick={() => pick('level', setup.level + 1)}
                  >
                    +
                  </button>
                </fieldset>
                <fieldset>
                  <legend>HOW EXPERIENCED ARE YOUR PLAYERS?</legend>
                  {(Object.keys(FORGE_EXPERIENCE) as Setup['experience'][]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="forge-pick"
                      aria-pressed={setup.experience === k}
                      onClick={() => pick('experience', k)}
                    >
                      {FORGE_EXPERIENCE[k]}
                    </button>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>HAVE YOU RUN A GAME BEFORE?</legend>
                  {(Object.keys(FORGE_DM_EXPERIENCE) as Setup['dmExperience'][]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="forge-pick"
                      aria-pressed={setup.dmExperience === k}
                      onClick={() => pick('dmExperience', k)}
                    >
                      {FORGE_DM_EXPERIENCE[k]}
                    </button>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>WHAT SHOULD THE SESSIONS LEAN TOWARD?</legend>
                  {(Object.keys(FORGE_PACE) as Setup['pace'][]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="forge-pick"
                      aria-pressed={setup.pace === k}
                      onClick={() => pick('pace', k)}
                    >
                      {FORGE_PACE[k]}
                    </button>
                  ))}
                </fieldset>
                <button type="submit" className="forge-begin" disabled={!setup.length}>
                  {setup.length ? '[ENTER] Begin' : 'Choose how long the tale is'}
                </button>
              </form>
            ) : (
              <>
                {shownLines.map((l, i) => {
                  const isLast = !l.system && i === shownLines.length - 1 && l.who === 'keeper';
                  const isLastKeeper = l === state.lines[lastIndex] && l.who === 'keeper';
                  const text = isLastKeeper ? l.text.slice(0, typed) : l.text;
                  return (
                    <div
                      key={i}
                      className={
                        l.system
                          ? 'forge-line forge-dim'
                          : l.who === 'dm'
                            ? 'forge-line forge-you'
                            : 'forge-line'
                      }
                    >
                      {l.who === 'dm'
                        ? l.text === KEEPER_WRITES
                          ? '> (the Keeper writes this part)'
                          : `> ${l.text}`
                        : text}
                      {isLast && isLastKeeper && typing && <span className="forge-cursor">█</span>}
                    </div>
                  );
                })}
                {busy === 'think' && (
                  <div className="forge-line forge-dim">
                    The Keeper ponders
                    <span className="forge-dots" />
                  </div>
                )}
                {busy === 'write' && (
                  <div className="forge-line forge-dim">
                    The quill scratches across fresh vellum... (about a minute)
                    <span className="forge-dots" />
                  </div>
                )}
                {!typing && !busy && (
                  <div className="forge-choices">
                    {state.choices.length > 0 && (
                      <span className="forge-eg">
                        For example (click one to start from it, or type your own):
                      </span>
                    )}
                    {state.choices.map((c, i) => (
                      <button
                        key={c}
                        type="button"
                        className="forge-example"
                        title="Copy into your answer to change it"
                        onClick={() => {
                          stopFollowing(true);
                          setTyped(Infinity);
                          setInput(c);
                          inputRef.current?.focus();
                        }}
                      >
                        {i + 1}. {c}
                      </button>
                    ))}
                    {!state.done && (
                      <button
                        type="button"
                        className="forge-keeper"
                        onClick={() => void say(KEEPER_WRITES)}
                      >
                        [K] Let the Keeper write this part
                      </button>
                    )}
                    {state.done && (
                      <button type="button" className="forge-go" onClick={() => void write()}>
                        [W] {writeLabel}
                      </button>
                    )}
                  </div>
                )}
                {error && (
                  <div className="forge-line forge-error" role="alert">
                    !! {error}
                  </div>
                )}
              </>
            )}
          </div>
          <form
            className="forge-prompt"
            onSubmit={(e) => {
              e.preventDefault();
              submit(input);
            }}
          >
            <span aria-hidden="true">&gt;</span>
            <input
              ref={inputRef}
              value={input}
              maxLength={1500}
              disabled={busy !== null || inSetup}
              aria-label="Your answer to the Keeper"
              placeholder={
                inSetup
                  ? 'Choose above, then Begin'
                  : state.done
                    ? 'W to write it, or keep talking…'
                    : 'Type your answer here… (or /keeper, /help)'
              }
              onChange={(e) => setInput(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </form>
          <div className="forge-status" aria-label="Progress">
            <span>
              {inSetup
                ? 'SETUP'
                : state.done
                  ? `READY TO WRITE ${bar(path.length, path.length)}`
                  : `QUESTION ${current + 1} OF ${path.length} ${bar(current + 1, path.length)} · ${(currentId ? FORGE_QUESTIONS[currentId].label : '').toUpperCase()}`}
            </span>
            <span>{voice === 'wait' ? 'THE KEEPER DRAWS BREATH…' : ''}</span>
            <span className="forge-cmds">/keeper /back /write /help</span>
          </div>
        </section>

        <aside className="forge-brief" aria-label="Brief">
          <h2>≡ {oneShot ? 'ONE-SHOT' : 'CAMPAIGN'} BRIEF ≡</h2>
          <p className="forge-brief-nums">
            {shownLength ? FORGE_LENGTH_INFO[shownLength].label : '?'} · {shownPlayers || '?'}{' '}
            heroes · {shownLevels.includes('-') ? 'levels' : 'level'} {shownLevels || '?'}
          </p>
          <dl>
            {BRIEF_ROWS.filter(({ key }) => !hidden.has(key)).map(({ key, label }) => {
              const v = String(state.brief[key] ?? '');
              return (
                <div
                  key={key}
                  className="forge-brief-row"
                  data-filling={filling.has(key) || undefined}
                >
                  <dt>{label}</dt>
                  {editing === key ? (
                    <dd>
                      <textarea
                        autoFocus
                        rows={3}
                        defaultValue={v}
                        maxLength={800}
                        onBlur={(e) => {
                          setBriefField(key, e.target.value.trim());
                          setEditing(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                    </dd>
                  ) : (
                    <dd>
                      <button
                        type="button"
                        className={v ? '' : 'forge-empty'}
                        title="Click to change"
                        onClick={() => setEditing(key)}
                      >
                        {v || '· · ·'}
                      </button>
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
          {wishes > 0 && (
            <label className="forge-wish">
              <input
                type="checkbox"
                checked={useWishes}
                onChange={(e) => setUseWishes(e.target.checked)}
              />{' '}
              Use the players&rsquo; {wishes} magic item wish{wishes === 1 ? '' : 'es'}
            </label>
          )}
          <button
            type="button"
            className="forge-write"
            disabled={busy !== null || answers === 0}
            onClick={() => void write()}
          >
            {busy === 'write' ? 'Writing…' : `[W] ${writeLabel}`}
          </button>
          <p className="forge-fine">
            Only your own answers go to the AI service, and only the Keeper&rsquo;s lines go to the
            voice service. The draft is shown to you before anything is saved.
          </p>
        </aside>
      </div>
    </div>
  );
}
