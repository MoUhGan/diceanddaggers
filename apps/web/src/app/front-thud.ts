/**
 * A heavy, short thud for the front page logo landing (owner request 2026-12-18), made in the
 * browser with the Web Audio API: no sound file, nothing to license or download.
 *
 * Browsers only let a page make sound after the visitor has interacted with the site (or,
 * in Chrome, once they visit it often). When sound is not allowed yet, this does nothing.
 */
export async function playThud(): Promise<void> {
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  const ctx = new Ctx();
  try {
    if (ctx.state !== 'running') await ctx.resume();
  } catch {
    // not allowed yet
  }
  if (ctx.state !== 'running') {
    void ctx.close();
    return;
  }
  const t = ctx.currentTime + 0.01;
  const out = ctx.createGain();
  out.gain.value = 0.6; // the three layers peak together; this keeps them from crackling
  out.connect(ctx.destination);

  // The body: a deep tone that drops from 70 Hz to 28 Hz and rumbles out over most of a
  // second (owner request 2026-12-18: deeper).
  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(70, t);
  body.frequency.exponentialRampToValueAtTime(28, t + 0.45);
  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.0001, t);
  bodyGain.gain.exponentialRampToValueAtTime(1, t + 0.008);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
  body.connect(bodyGain).connect(out);

  // Laptop and phone speakers cannot play much below 80 Hz, so a quieter, short overtone
  // (falling 150 -> 60 Hz) lets those hear the weight too.
  const over = ctx.createOscillator();
  over.type = 'triangle';
  over.frequency.setValueAtTime(150, t);
  over.frequency.exponentialRampToValueAtTime(60, t + 0.25);
  const overGain = ctx.createGain();
  overGain.gain.setValueAtTime(0.0001, t);
  overGain.gain.exponentialRampToValueAtTime(0.35, t + 0.006);
  overGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  over.connect(overGain).connect(out);

  // The hit: a short burst of heavily muffled noise, like something heavy meeting the floor.
  const len = Math.floor(ctx.sampleRate * 0.18);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const hit = ctx.createBufferSource();
  hit.buffer = buf;
  const muffle = ctx.createBiquadFilter();
  muffle.type = 'lowpass';
  muffle.frequency.value = 220;
  const hitGain = ctx.createGain();
  hitGain.gain.value = 0.8;
  hit.connect(muffle).connect(hitGain).connect(out);

  body.start(t);
  body.stop(t + 0.9);
  over.start(t);
  over.stop(t + 0.4);
  hit.start(t);
  body.onended = () => void ctx.close();
}
