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
  out.gain.value = 0.9;
  out.connect(ctx.destination);

  // The body: a low tone that drops in pitch and dies away fast.
  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(120, t);
  body.frequency.exponentialRampToValueAtTime(42, t + 0.22);
  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.0001, t);
  bodyGain.gain.exponentialRampToValueAtTime(1, t + 0.006);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
  body.connect(bodyGain).connect(out);

  // The hit: a very short burst of muffled noise, like something heavy meeting the floor.
  const len = Math.floor(ctx.sampleRate * 0.12);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const hit = ctx.createBufferSource();
  hit.buffer = buf;
  const muffle = ctx.createBiquadFilter();
  muffle.type = 'lowpass';
  muffle.frequency.value = 420;
  const hitGain = ctx.createGain();
  hitGain.gain.value = 0.7;
  hit.connect(muffle).connect(hitGain).connect(out);

  body.start(t);
  body.stop(t + 0.5);
  hit.start(t);
  body.onended = () => void ctx.close();
}
