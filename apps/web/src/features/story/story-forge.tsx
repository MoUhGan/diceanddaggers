'use client';

import {
  CampaignWishesResponse,
  EMPTY_BRIEF,
  FORGE_ACTS,
  FORGE_MAX_ANSWERS,
  FORGE_QUESTION_FILLS,
  ForgeBrief,
  ForgeTurnResponse,
  StoryDoc,
  briefToGenerate,
  type ForgeLine,
} from '@vtt/shared';
import { VT323 } from 'next/font/google';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callGameApi, describeFailure, GameApiError } from '../../lib/game-api';

const pixel = VT323({ weight: '400', subsets: ['latin'], display: 'swap' });

/**
 * The Story Forge (owner request 2026-11-24): the Keeper of Tales, an AI guide in a glowing
 * old terminal, walks the DM through five fixed acts in about five minutes and fills in the
 * campaign brief beside the screen. "Write my campaign" hands the brief to the story writer;
 * the draft then shows in the usual preview (never saved without the DM).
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
    .join(String.fromCharCode(10));
}
const LOGO_TOP = banner('DICE &');
const LOGO_BOTTOM = banner('DAGGERS');
const SWORDS = '<]::::::::::::::[]==o   ✦   o==[]::::::::::::::[>';
const BOOT = [
  '> kindling the lantern...',
  '> unrolling the old maps...',
  '> sharpening the quill...',
  '> the Keeper stirs.',
];
const GREETING = [
  'Ah... a new hand at the table.',
  '',
  'Welcome, Traveler, to the Forge of Worlds. Every legend began as a question, and I keep a few.',
  'Answer true and we shall find the tale that only you could tell.',
  '',
  'First, your table: how many heroes, how seasoned are they, and how long shall this tale run?',
  'Tell me in your own words.',
].join(String.fromCharCode(10));
const FIRST_CHOICES = [
  '4 seasoned players · levels 1-5 · 4 chapters',
  '5 players, a mixed group · levels 1-10 · 6 chapters',
  '3 brand-new players · levels 1-3 · 2 chapters',
  'A one-shot for any group: 1 chapter, one night',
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
  '  /write     write the campaign now',
  '  /restart   start over',
].join(String.fromCharCode(10));

/** "(Question 2 of 7 · fills: Genre, Tone, Mood from)": what this question is for. */
function fillsTag(q: number): string | null {
  const keys = FORGE_QUESTION_FILLS[q];
  if (!keys) return null;
  const names = keys.map(
    (k) =>
      ({ players: 'Heroes', levelRange: 'Levels', chapters: 'Chapters' })[k as string] ??
      BRIEF_ROWS.find((r) => r.key === k)?.label ??
      k,
  );
  return `(Question ${q + 1} of ${FORGE_QUESTION_FILLS.length} · fills: ${names.join(', ')})`;
}
const TABLE_KEYS: (keyof ForgeBrief)[] = ['players', 'levelRange', 'chapters'];

const BRIEF_ROWS: { key: keyof ForgeBrief; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'premise', label: 'Premise' },
  { key: 'genre', label: 'Genre' },
  { key: 'tone', label: 'Tone' },
  { key: 'worldRule', label: 'World rule' },
  { key: 'villain', label: 'Villain' },
  { key: 'stakes', label: 'Stakes' },
  { key: 'clock', label: 'Ticking clock' },
  { key: 'heroHooks', label: 'The heroes' },
  { key: 'inspirations', label: 'Mood from' },
  { key: 'avoid', label: 'Avoid' },
  { key: 'extras', label: 'Also' },
];

const storeKey = (id: string) => `forge:${id}`;
const fresh = (): Saved => ({
  lines: [{ who: 'keeper', text: GREETING }],
  brief: EMPTY_BRIEF,
  act: 1,
  done: false,
  choices: FIRST_CHOICES,
});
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

const ROMAN = ['I', 'II', 'III', 'IV', 'V'];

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
  // mounts in the browser, after the DM opens it).
  const [resumed] = useState(() => {
    const found = load(campaignId);
    return found && found.state.lines.some((l) => l.who === 'dm') ? found : null;
  });
  const [state, setState] = useState<Saved>(() => resumed?.state ?? fresh());
  const [history, setHistory] = useState<Saved[]>(() => resumed?.history ?? []);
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
  const screenRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bootTimer = useRef<number | null>(null);
  /** Any key or click: show everything at once (stops the boot lines too). */
  const skip = () => {
    if (bootTimer.current !== null) window.clearInterval(bootTimer.current);
    bootTimer.current = null;
    setBoot(null);
    setTyped(Infinity);
  };

  // A new conversation boots up and greets; a resumed one just shows where it was.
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
        setTyped(0);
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

  // Type out the Keeper's latest line.
  const last = state.lines[state.lines.length - 1];
  const lastKeeper = last?.who === 'keeper' ? last.text : '';
  useEffect(() => {
    if (typed >= lastKeeper.length) return;
    const t = window.setTimeout(() => setTyped((n) => n + 2), 16);
    return () => window.clearTimeout(t);
  }, [typed, lastKeeper]);
  const typing = boot !== null || typed < lastKeeper.length;

  // Follow the newest line.
  useEffect(() => {
    const el = screenRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.lines.length, typed, boot, busy, error, notes]);

  useEffect(() => {
    if (!busy) inputRef.current?.focus();
  }, [busy, state.lines.length]);

  const say = useCallback(
    async (answer: string) => {
      if (busy) return;
      const before = state;
      const lines: ForgeLine[] = [...before.lines, { who: 'dm', text: answer.slice(0, 1500) }];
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
        setTyped(0);
        setState({
          lines: [...lines, { who: 'keeper', text: turn.say }],
          brief: turn.brief,
          act: turn.act,
          done: turn.done,
          choices: turn.choices,
        });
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
    [busy, campaignId, state],
  );

  const write = async () => {
    if (busy) return;
    setBusy('write');
    setError(null);
    try {
      const { json } = await callGameApi(
        `/api/campaigns/${encodeURIComponent(campaignId)}/story/generate`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...briefToGenerate(state.brief),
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
    setHistory((h) => h.slice(0, -1));
    setState(prev);
    setTyped(Infinity);
    setError(null);
  };

  const restart = () => {
    if (busy) return;
    if (!window.confirm('Start over? The conversation and the brief are cleared.')) return;
    setHistory([]);
    setNotes([]);
    setState(fresh());
    setTyped(0);
    setError(null);
  };

  const submit = (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    if (typing) {
      skip();
    }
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
      setInput(example);
      inputRef.current?.focus();
      return;
    }
    void say(text);
  };

  // Escape closes; any key finishes the typing.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing) onClose();
      else if (typing && e.key !== 'Tab') {
        skip();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose, typing, editing]);

  const answers = state.lines.filter((l) => l.who === 'dm').length;
  const actName = FORGE_ACTS[Math.max(0, Math.min(4, state.act - 1))] ?? '';
  const bar = (n: number, of: number) =>
    '▓'.repeat(Math.min(of, n)) + '░'.repeat(Math.max(0, of - n));
  const shownLines: Shown[] = [];
  state.lines.forEach((l, i) => {
    shownLines.push(l);
    for (const n of notes)
      if (n.after === i + 1) shownLines.push({ who: 'keeper', text: n.text, system: true });
  });
  const lastIndex = state.lines.length - 1;
  // Keeper questions in order (the greeting is question 1), and the one being answered now.
  const questionOf = new Map<ForgeLine, number>();
  state.lines.filter((l) => l.who === 'keeper').forEach((l, i) => questionOf.set(l, i));
  const filling = new Set<keyof ForgeBrief>(
    state.done ? [] : (FORGE_QUESTION_FILLS[answers] ?? []),
  );

  const setBriefField = (k: keyof ForgeBrief, v: string) =>
    setState((s) => ({ ...s, brief: { ...s.brief, [k]: v } }));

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
            <button type="button" className="forge-x" onClick={onClose}>
              [ESC] close
            </button>
          </div>
          <div
            className="forge-screen"
            ref={screenRef}
            onClick={() => {
              if (typing) {
                skip();
              }
              inputRef.current?.focus();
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
                      {!l.system &&
                        l.who === 'keeper' &&
                        !(isLastKeeper && typing) &&
                        (() => {
                          const tag = fillsTag(questionOf.get(l) ?? -1);
                          return tag && <div className="forge-fills">{tag}</div>;
                        })()}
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
                        [W] Write my campaign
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
              disabled={busy !== null}
              aria-label="Your answer to the Keeper"
              placeholder={
                state.done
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
              ACT {ROMAN[state.act - 1]}/V {bar(state.act, 5)} · {actName.toUpperCase()}
            </span>
            <span>
              ANSWERS {Math.min(answers, FORGE_MAX_ANSWERS)}/{FORGE_MAX_ANSWERS}
            </span>
            <span className="forge-cmds">/keeper /back /write /help</span>
          </div>
        </section>

        <aside className="forge-brief" aria-label="Campaign brief">
          <h2>≡ CAMPAIGN BRIEF ≡</h2>
          <p
            className="forge-brief-nums"
            data-filling={TABLE_KEYS.some((k) => filling.has(k)) || undefined}
          >
            {state.brief.players || '?'} heroes · levels {state.brief.levelRange || '?'} ·{' '}
            {state.brief.chapters || '?'} chapters
          </p>
          <dl>
            {BRIEF_ROWS.map(({ key, label }) => {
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
            {busy === 'write' ? 'Writing…' : '[W] Write my campaign'}
          </button>
          <p className="forge-fine">
            Only your own answers go to the AI service. The draft is shown to you before anything is
            saved.
          </p>
        </aside>
      </div>
    </div>
  );
}
