// Trailer soundtrack, synthesized offline (no samples): a 120 BPM tropical beat built around the edit.
//   node tools/music.mjs cues.json out.wav
// cues.json: { duration, slow: [[from, to], ...], sfx: [{ t, type, gain? }, ...] }  (all in seconds of the final cut)
// Song map (fixed to the cut): intro 0-4, drop 4, groove to 18.5, sad breakdown 18.5-21.5, fill, groove 22-24,
// build 24-26, final drop 26-30, ring-out after 30.
import fs from 'node:fs';

const [, , cueFile, outFile] = process.argv;
const cues = JSON.parse(fs.readFileSync(cueFile, 'utf8'));
const SR = 48000, DUR = cues.duration + 0.6, N = Math.ceil(SR * DUR);
const BEAT = 0.5;
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const TAU = Math.PI * 2;

// Seeded noise so renders are repeatable.
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const noise = () => rnd() * 2 - 1;

const bus = () => [new Float32Array(N), new Float32Array(N)];
const music = bus(), sfx = bus(), verb = bus();

// Write a mono signal (generator over n samples) into a bus with pan and an optional reverb send.
function put(b, t0, n, gen, gain = 1, pan = 0, send = 0) {
  const i0 = Math.round(t0 * SR);
  const gl = gain * Math.cos((pan + 1) * Math.PI / 4), gr = gain * Math.sin((pan + 1) * Math.PI / 4);
  for (let k = 0; k < n; k++) {
    const i = i0 + k;
    if (i < 0) continue;
    if (i >= N) break;
    const v = gen(k / SR, k);
    b[0][i] += v * gl; b[1][i] += v * gr;
    if (send) { verb[0][i] += v * gl * send; verb[1][i] += v * gr * send; }
  }
}

// Simple filters (state kept in closures).
const onePoleLP = () => { let y = 0; return (x, fc) => { const a = 1 - Math.exp(-TAU * fc / SR); y += a * (x - y); return y; }; };
const onePoleHP = () => { const lp = onePoleLP(); return (x, fc) => x - lp(x, fc); };
function biquadBP() {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x, fc, q) => {
    const w = TAU * Math.min(fc, SR * 0.45) / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
    const y = ((al) * x - al * x2 - (-2 * c) * y1 - (1 - al) * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y; return y;
  };
}
function biquadLP() {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x, fc, q = 0.707) => {
    const w = TAU * Math.min(fc, SR * 0.45) / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + al;
    const b0 = (1 - c) / 2, b1 = 1 - c;
    const y = (b0 * x + b1 * x1 + b0 * x2 - (-2 * c) * y1 - (1 - al) * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y; return y;
  };
}

// ───────────── instruments ─────────────
function kick(t, g = 0.9) {
  let ph = 0;
  put(music, t, SR * 0.45, (s) => {
    const f = 46 + 120 * Math.exp(-s * 32);
    ph += TAU * f / SR;
    const v = Math.sin(ph) * Math.exp(-s * 7.5) + noise() * Math.exp(-s * 400) * 0.25;
    return Math.tanh(v * 1.6) * 0.8;
  }, g);
}
function clap(t, g = 0.32) {
  const bp = biquadBP();
  put(music, t, SR * 0.35, (s) => {
    const e = s < 0.03 ? [0, 0.011, 0.022].reduce((a, o) => a + (s >= o ? Math.exp(-(s - o) * 260) : 0), 0) : Math.exp(-(s - 0.022) * 16);
    return bp(noise(), 1400, 0.9) * e * 2.2;
  }, g, 0.15, 0.25);
}
function hat(t, open = false, g = 0.1, pan = -0.3) {
  const hp = onePoleHP();
  put(music, t, SR * (open ? 0.22 : 0.06), (s) => hp(noise(), 7000) * Math.exp(-s * (open ? 16 : 70)), g, pan);
}
function shaker(t, g = 0.05) {
  const bp = biquadBP();
  put(music, t, SR * 0.09, (s) => bp(noise(), 6500, 1.2) * Math.min(1, s / 0.012) * Math.exp(-s * 40) * 2, g, 0.35);
}
function crash(t, g = 0.22) {
  const hp = onePoleHP();
  put(music, t, SR * 2.2, (s) => hp(noise(), 4500) * Math.exp(-s * 2.2), g, 0.1, 0.3);
}
function bass(t, m, len = 0.22, g = 0.34) {
  const f = mtof(m); let ph = 0;
  put(music, t, SR * (len + 0.06), (s) => {
    ph += TAU * f / SR;
    const e = Math.min(1, s / 0.004) * (s < len ? Math.exp(-s * 3) : Math.exp(-len * 3) * Math.exp(-(s - len) * 60));
    return Math.tanh((Math.sin(ph) + 0.35 * Math.sin(2 * ph) + 0.12 * Math.sin(3 * ph)) * 1.4) * e;
  }, g);
}
// Karplus-Strong ukulele string.
function pluck(t, m, g = 0.2, pan = 0, bright = 0.5, send = 0.15) {
  const f = mtof(m), period = Math.max(2, Math.round(SR / f));
  const ring = new Float32Array(period);
  let prev = 0;
  for (let i = 0; i < period; i++) { prev = prev * (1 - bright) + noise() * bright; ring[i] = prev; }
  let idx = 0;
  put(music, t, SR * 1.4, () => {
    const nx = (idx + 1) % period, v = ring[idx];
    ring[idx] = (ring[idx] + ring[nx]) * 0.5 * 0.9965;
    idx = nx;
    return v;
  }, g, pan, send);
}
function strum(t, notes, g = 0.17, dir = 1, bright = 0.5) {
  const ns = dir > 0 ? notes : [...notes].reverse();
  ns.forEach((m, i) => pluck(t + i * 0.012, m, g, -0.25 + i * 0.12, bright));
}
// Steel drum lead: a few bright partials with a quick decay.
function steel(t, m, g = 0.16, len = 0.5, pan = 0.2) {
  const f = mtof(m);
  put(music, t, SR * (len + 0.4), (s) => {
    const e = Math.min(1, s / 0.003) * Math.exp(-s * 4.2);
    return (Math.sin(TAU * f * s) + 0.5 * Math.sin(TAU * 2.01 * f * s) * Math.exp(-s * 6) + 0.22 * Math.sin(TAU * 3 * f * s) * Math.exp(-s * 10) + 0.15 * Math.sin(TAU * 4.2 * f * s) * Math.exp(-s * 18)) * e;
  }, g, pan, 0.25);
}
function marimba(t, m, g = 0.14, pan = -0.2) {
  const f = mtof(m);
  put(music, t, SR * 0.9, (s) => {
    const e = Math.min(1, s / 0.002);
    return (Math.sin(TAU * f * s) * Math.exp(-s * 5) + 0.3 * Math.sin(TAU * 3.93 * f * s) * Math.exp(-s * 22) + 0.08 * Math.sin(TAU * 9.2 * f * s) * Math.exp(-s * 60)) * e;
  }, g, pan, 0.2);
}
function pad(t, notes, len, g = 0.05) {
  notes.forEach((m, j) => {
    const lp = biquadLP(); const f = mtof(m); const det = [0.997, 1, 1.004];
    put(music, t, SR * (len + 0.6), (s) => {
      const e = Math.min(1, s / 0.5) * (s < len ? 1 : Math.exp(-(s - len) * 6));
      let v = 0; for (const d of det) v += ((s * f * d) % 1) * 2 - 1;
      return lp(v / 3, 1300) * e;
    }, g, -0.4 + j * 0.27, 0.4);
  });
}
function riser(t, len, g = 0.12) {
  const bp = biquadBP(); let ph = 0;
  put(music, t, SR * len, (s) => {
    const k = s / len;
    ph += TAU * (180 + 900 * k * k) / SR;
    return (bp(noise(), 400 + 6000 * k * k, 1.6) * 1.8 + Math.sin(ph) * 0.15) * k * k;
  }, g, 0, 0.3);
}
function swell(tEnd, len = 0.6, g = 0.18) {
  const hp = onePoleHP();
  put(music, tEnd - len, SR * len, (s) => hp(noise(), 3000) * Math.pow(s / len, 3), g, 0, 0.3);
}
// Sad trombone-ish "womp": a muted saw with a wah filter (and vibrato on the long one).
function womp(t, m, len, g = 0.16, vib = false) {
  const lp = biquadLP(); let ph = 0;
  put(music, t, SR * (len + 0.15), (s) => {
    const f = mtof(m) * (1 + (vib && s > 0.25 ? 0.025 * Math.sin(TAU * 5.5 * s) : 0)) * (1 - 0.03 * Math.min(1, s / len));
    ph += f / SR;
    const saw = (ph % 1) * 2 - 1;
    const wah = 350 + 1100 * Math.sin(Math.PI * Math.min(1, s / Math.min(len, 0.45)));
    const e = Math.min(1, s / 0.03) * (s < len ? 1 : Math.exp(-(s - len) * 30));
    return lp(saw, wah, 2.2) * e;
  }, g, 0.1, 0.35);
}
function ocean(g = 0.05) {
  const lp = onePoleLP(); let b = 0;
  put(music, 0, N, (s) => {
    b = (b + 0.02 * noise()) / 1.02;
    const swellAmt = 0.55 + 0.45 * Math.sin(TAU * s / 6.5);
    return lp(b, 420) * 6 * swellAmt;
  }, g, 0, 0.2);
}

// ───────────── SFX ─────────────
const S = {
  bonk(t, g = 1) { // plush pomf + cartoon boing
    let ph = 0, ph2 = 0;
    put(sfx, t, SR * 0.5, (s) => {
      ph += TAU * (240 - 130 * Math.min(1, s / 0.12)) / SR;
      ph2 += TAU * (330 * (1 + 0.18 * Math.sin(TAU * 22 * s) * Math.exp(-s * 5))) / SR;
      return Math.sin(ph) * Math.exp(-s * 18) * 0.9 + Math.sin(ph2) * Math.exp(-s * 6) * 0.35 * Math.min(1, s / 0.02);
    }, 0.55 * g, 0, 0.15);
    S.twinkle(t + 0.05, 0.5 * g);
  },
  thud(t, g = 1) {
    const lp = onePoleLP(); let ph = 0;
    put(sfx, t, SR * 0.35, (s) => { ph += TAU * (95 - 45 * Math.min(1, s / 0.2)) / SR; return Math.sin(ph) * Math.exp(-s * 12) + lp(noise(), 600) * Math.exp(-s * 14) * 1.5; }, 0.5 * g);
  },
  whoosh(t, g = 1, len = 0.35) {
    const bp = biquadBP();
    put(sfx, t, SR * len, (s) => { const k = s / len; return bp(noise(), 400 + 2600 * k, 0.8) * Math.sin(Math.PI * k) * 2; }, 0.4 * g, 0.2, 0.2);
  },
  squeak(t, g = 1, p = 1) {
    let ph = 0;
    put(sfx, t, SR * 0.2, (s) => { const f = s < 0.06 ? 520 + 300 * s / 0.06 : 820 - 220 * Math.min(1, (s - 0.06) / 0.08); ph += TAU * f * p / SR; return Math.sin(ph) * Math.min(1, s / 0.01) * Math.exp(-s * 9); }, 0.22 * g, -0.1, 0.1);
  },
  twinkle(t, g = 1) {
    [2093, 2637, 3136, 2794].forEach((f, i) => put(sfx, t + i * 0.045, SR * 0.35, (s) => Math.sin(TAU * f * s) * Math.exp(-s * 14), 0.07 * g, -0.4 + i * 0.27, 0.3));
  },
  splash(t, g = 1) {
    const lp = biquadLP(), hp = onePoleHP();
    put(sfx, t, SR * 0.9, (s) => { const fc = 5000 * Math.exp(-s * 3) + 300; return hp(lp(noise(), fc, 0.8), 150) * Math.exp(-s * 4.5) * (s < 0.01 ? s / 0.01 : 1) * 1.6; }, 0.45 * g, 0, 0.3);
    for (let i = 0; i < 6; i++) { const d = 0.08 + rnd() * 0.5, f0 = 500 + rnd() * 700; put(sfx, t + d, SR * 0.06, (s) => Math.sin(TAU * (f0 + 4000 * s) * s) * Math.exp(-s * 60), 0.06 * g, rnd() - 0.5); }
  },
  slide(t, g = 1, len = 0.7) {
    const bp = biquadBP();
    put(sfx, t, SR * len, (s) => bp(noise(), 1100, 0.7) * (0.6 + 0.4 * Math.sin(TAU * 31 * s)) * Math.exp(-s * 2.5) * Math.min(1, s / 0.02), 0.25 * g, -0.1);
  },
  smash(t, g = 1) {
    let ph = 0;
    put(sfx, t, SR * 0.4, (s) => { ph += TAU * (180 - 90 * Math.min(1, s / 0.15)) / SR; return Math.tanh((Math.sin(ph) * Math.exp(-s * 10) + noise() * Math.exp(-s * 45)) * 2); }, 0.55 * g, 0, 0.2);
    S.whoosh(t + 0.02, 1.1 * g, 0.45);
  },
  boom(t, g = 1) {
    const lp = biquadLP(); let ph = 0;
    put(sfx, t, SR * 2.2, (s) => { ph += TAU * (62 - 30 * Math.min(1, s / 0.6)) / SR; return Math.tanh(Math.sin(ph) * Math.exp(-s * 2.4) * 1.8 + lp(noise(), 900 * Math.exp(-s * 2) + 120) * Math.exp(-s * 3) * 2.5); }, 0.8 * g, 0, 0.35);
    crash(t, 0.25 * g);
    S.twinkle(t + 0.15, g);
  },
  firework(t, g = 1) {
    S.thud(t, 0.4 * g);
    for (let i = 0; i < 14; i++) { const d = 0.05 + rnd() * 0.8; put(sfx, t + d, SR * 0.02, (s) => noise() * Math.exp(-s * 300), 0.08 * g * (1 - d), rnd() * 1.4 - 0.7); }
  },
  launch(t, g = 1) {
    let ph = 0;
    put(sfx, t, SR * 0.4, (s) => { ph += TAU * (200 + 700 * s) / SR; return Math.sin(ph) * Math.exp(-s * 6); }, 0.12 * g, 0, 0.1);
    S.whoosh(t, g, 0.4);
  },
};

// ───────────── the game's own sounds (port of src/audio/audio.js) ─────────────
// cues.game: [[t, name, ...args], ...] — every sound call the game made during the clips, in cut time.
// Same rate limits and voice cap as in the game, so busy moments stay as calm as they are when playing.
const GAPS = { bonk: 0.06, squeak: 0.18, whoosh: 0.09, jump: 0.08, thud: 0.1, cheer: 1.2, whistle: 0.6, launch: 0.3, call: 0.4, ready: 1, chaos: 1, supernova: 1, boom: 0.4, tick: 0.05, boing: 0.15, ribbit: 0.3, whee: 0.5, bubble: 0.4, pop: 0.2, firework: 0.12 };
const GAME_VOL = cues.gameVolume ?? 0.55;
const voices = [];
const lastPlay = {};
function gate(name, t) {
  if (t - (lastPlay[name] ?? -9) < (GAPS[name] ?? 0.05)) return false;
  while (voices.length && voices[0] <= t) voices.shift();
  if (voices.length >= 10) return false;
  lastPlay[name] = t;
  return true;
}
const voice = end => { voices.push(end); voices.sort((a, b) => a - b); };
const genv = (s, a, peak, d) => s < a ? 0.0001 * Math.pow(peak / 0.0001, s / a) : Math.max(0, peak * Math.pow(0.0001 / peak, Math.min(1, (s - a) / d)));
function gtone(t, freq, dur, type = 'sine', vol = 0.3, slide = 0, delay = 0) {
  const t0 = t + delay; let ph = 0;
  const f1 = Math.max(30, freq + slide);
  put(sfx, t0, SR * (dur + 0.05), (s) => {
    const f = slide ? freq * Math.pow(f1 / freq, Math.min(1, s / dur)) : freq;
    ph += f / SR;
    const p = ph % 1;
    const w = type === 'sine' ? Math.sin(TAU * p) : type === 'triangle' ? 1 - 4 * Math.abs(p - 0.5) : type === 'square' ? (p < 0.5 ? 1 : -1) : p * 2 - 1;
    return w * genv(s, 0.008, vol, dur);
  }, GAME_VOL, 0, 0.08);
  voice(t0 + dur + 0.05);
}
function gnoise(t, dur, ftype, freq, q, vol, freqEnd = 0, delay = 0) {
  const t0 = t + delay;
  const lp = biquadLP(), bp = biquadBP(), hp = onePoleHP();
  put(sfx, t0, SR * (dur + 0.05), (s) => {
    const f = freqEnd ? freq * Math.pow(freqEnd / freq, Math.min(1, s / dur)) : freq;
    const n = noise();
    const y = ftype === 'lowpass' ? lp(n, f, q) : ftype === 'bandpass' ? bp(n, f, q) : hp(n, f);
    return y * genv(s, Math.min(0.03, dur * 0.2), vol, dur);
  }, GAME_VOL, 0, 0.08);
  voice(t0 + dur + 0.05);
}
const NOTE = n => 440 * Math.pow(2, (n - 69) / 12);
const GAME = {
  bonk(t, power = 1, part = 'hands') {
    if (!gate('bonk', t)) return;
    const p = Math.min(1.6, power);
    const base = part === 'head' ? 230 : part === 'butt' ? 130 : part === 'body' ? 150 : String(part).startsWith('foot') ? 180 : 200;
    gtone(t, base * (0.94 + rnd() * 0.12), 0.14, 'sine', 0.22 * p, -base * 0.45);
    gnoise(t, 0.05, 'bandpass', 1400, 0.9, 0.05 * p);
    if (p > 1.25) gtone(t, 65, 0.2, 'sine', 0.2, -15);
  },
  squeak(t, pitch = 1) {
    if (!gate('squeak', t)) return;
    let ph = 0;
    put(sfx, t, SR * 0.18, (s) => {
      const f = s < 0.06 ? 520 * pitch * Math.pow(820 / 520, s / 0.06) : 820 * pitch * Math.pow(600 / 820, Math.min(1, (s - 0.06) / 0.08));
      ph += TAU * f / SR; return Math.sin(ph) * genv(s, 0.01, 0.06, 0.13);
    }, GAME_VOL); voice(t + 0.18);
  },
  whoosh(t, power = 1) { if (gate('whoosh', t)) gnoise(t, 0.2 + power * 0.05, 'bandpass', 450, 0.7, 0.05 * Math.min(1.5, power), 1800); },
  jump(t, mass = 1) { if (gate('jump', t)) gtone(t, 240 / mass, 0.12, 'sine', 0.07, 180); },
  thud(t, power = 1) { if (!gate('thud', t)) return; gtone(t, 90, 0.18, 'sine', 0.18 * Math.min(1.5, power), -40); gnoise(t, 0.12, 'lowpass', 500, 0.7, 0.08 * Math.min(1.5, power)); },
  launch(t) { if (!gate('launch', t)) return; gtone(t, 200, 0.35, 'sine', 0.14, 500); gnoise(t, 0.3, 'bandpass', 450, 0.7, 0.06, 1800); },
  call(t) { if (!gate('call', t)) return; gtone(t, 660, 0.1, 'triangle', 0.07); gtone(t, 880, 0.12, 'triangle', 0.07, 0, 0.11); },
  whistle(t) {
    if (!gate('whistle', t)) return;
    put(sfx, t, SR * 0.4, (s) => {
      const f = 2200 + 90 * Math.sin(TAU * 28 * s);
      const e = s < 0.02 ? 0.0001 * Math.pow(600, s / 0.02) : s < 0.26 ? 0.06 : 0.06 * Math.pow(0.0001 / 0.06, Math.min(1, (s - 0.26) / 0.1));
      return Math.sin(TAU * f * s) * e;
    }, GAME_VOL); voice(t + 0.4);
  },
  cheer(t, amount = 1) { if (!gate('cheer', t)) return; const v = 0.035 + 0.02 * Math.min(amount, 1.2); [0, 4, 7].forEach((n, i) => gtone(t, NOTE(67 + n), 0.5, 'sine', v, 0, i * 0.09)); },
  ready(t) { if (gate('ready', t)) [0, 4, 7, 12].forEach((n, i) => gtone(t, NOTE(72 + n), 0.28, 'sine', 0.07, 0, i * 0.08)); },
  chaos(t) { if (gate('chaos', t)) [0, 3, 7, 10].forEach((n, i) => gtone(t, NOTE(64 + n), 0.22, 'triangle', 0.06, 0, i * 0.09)); },
  supernova(t) { if (gate('supernova', t)) { gtone(t, 110, 0.9, 'triangle', 0.08, 660); gnoise(t, 0.8, 'bandpass', 300, 0.8, 0.06, 2500); } },
  boom(t) { if (gate('boom', t)) { gtone(t, 55, 0.6, 'sine', 0.35, -20); gnoise(t, 0.6, 'lowpass', 700, 0.5, 0.18, 120); } },
  boing(t) { if (!gate('boing', t)) return; gtone(t, 140, 0.45, 'sine', 0.2, 260); gtone(t, 280, 0.3, 'triangle', 0.05, 300, 0.02); },
  ribbit(t) { if (!gate('ribbit', t)) return; for (let i = 0; i < 3; i++) gtone(t, 180 + i * 15, 0.05, 'square', 0.035, 60, i * 0.045); },
  whee(t) { if (!gate('whee', t)) return; gtone(t, 500, 0.5, 'sine', 0.08, 500); gnoise(t, 0.6, 'bandpass', 2400, 0.8, 0.03, 900); },
  bubble(t) { if (!gate('bubble', t)) return; [0, 0.07, 0.14].forEach((d, i) => gtone(t, 600 + i * 220, 0.12, 'sine', 0.06, 400, d)); },
  pop(t) { if (!gate('pop', t)) return; gtone(t, 900, 0.06, 'sine', 0.1, -500); gnoise(t, 0.05, 'highpass', 3000, 0.7, 0.05); },
  firework(t, delay = 0) { if (!gate('firework', t)) return; gnoise(t, 0.5, 'lowpass', 1200, 0.6, 0.12, 200, delay); gtone(t, 70, 0.4, 'sine', 0.14, -30, delay); },
  cue(t) { if (gate('tick', t)) gtone(t, 880, 0.08, 'sine', 0.07); },
};

// ───────────── arrangement ─────────────
const CH = [[60, 64, 67, 72], [59, 62, 67, 71], [57, 60, 64, 69], [57, 60, 65, 69]]; // C G Am F (uke voicings)
const ROOT = [36, 43, 45, 41];
const chordAt = t => Math.floor((t - 4) / 2 + 1000) % 4;
const MEL = [ // [8th index, midi] per chord bar
  [[0, 76], [2, 79], [4, 81], [5, 79], [6, 76]],
  [[0, 74], [3, 71], [4, 74], [6, 79]],
  [[0, 72], [2, 76], [4, 81], [5, 79], [6, 76], [7, 72]],
  [[0, 69], [2, 72], [4, 77], [5, 76], [6, 74]],
];

ocean(cues.ocean ?? 0.05);

// Intro: pad + gentle offbeat uke, opening filter, riser into the drop.
pad(0, [48, 55, 64, 67], 2); pad(2, [43, 50, 59, 67], 2);
for (let b = 0; b < 8; b++) {
  const t = b * BEAT, c = t < 2 ? 0 : 1;
  strum(t + BEAT / 2, CH[c].map(m => m), 0.11 + b * 0.012, b % 2 ? -1 : 1, 0.25 + b * 0.04);
  if (b >= 4) shaker(t + 0.25, 0.04);
}
riser(2.6, 1.4, 0.13);
swell(4.0, 0.7, 0.16);

function groove(from, to, { melody = false, octave = 0, fill = false, light = false } = {}) {
  for (let t = from; t < to - 1e-6; t += 0.125) {
    const s16 = Math.round((t - 4) / 0.125), beat = Math.floor(s16 / 4), pos = ((s16 % 4) + 4) % 4;
    const c = chordAt(t);
    if (pos === 0) { if (!light) kick(t, 0.85); }
    if (pos === 0 && beat % 2 === 1) clap(t, light ? 0.2 : 0.32);
    if (pos === 2) { hat(t, true, light ? 0.05 : 0.08); bass(t, ROOT[c] + 12, 0.18, light ? 0.22 : 0.32); strum(t, CH[c], 0.12, beat % 2 ? -1 : 1, 0.55); }
    if (pos === 3 && beat % 4 === 3) bass(t, ROOT[c] + 12 + 7, 0.1, 0.25);
    if (pos === 1 || pos === 3) shaker(t, 0.035);
    if (pos === 0 && beat % 4 === 0) bass(t, ROOT[c], 0.4, light ? 0.25 : 0.38);
    if (melody) {
      const e8 = Math.round(((t - 4) % 2 + 2) % 2 / 0.25);
      if (pos % 2 === 0) for (const [i, m] of MEL[c]) if (i === e8) { steel(t, m + octave, 0.15); if (octave) marimba(t, m, 0.08); }
    }
  }
}

// Song map, laid on the cut (defaults = the first trailer). Section types:
// drop {t} · groove {from,to,melody,octave,light} · break {t} (sad womps) · fill {t} · build {from,to} (drop at to) · end {t}
const song = cues.song || [
  { type: 'drop', t: 4 }, { type: 'groove', from: 4, to: 8 }, { type: 'groove', from: 8, to: 18.5, melody: true },
  { type: 'break', t: 18.5 }, { type: 'fill', t: 22 }, { type: 'groove', from: 22, to: 24, melody: true },
  { type: 'build', from: 24, to: 26 }, { type: 'groove', from: 26, to: 30, melody: true, octave: 12 }, { type: 'end', t: 30 },
];
for (const s of song) {
  if (s.type === 'drop') { kick(s.t, 1); crash(s.t, 0.3); }
  if (s.type === 'groove') groove(s.from, s.to, s);
  if (s.type === 'break') {
    // Everything stops: one lonely chord, the waves, a sad "womp womp womp".
    crash(s.t, 0.12);
    strum(s.t, [57, 60, 64, 69], 0.16, 1, 0.3);
    womp(s.t + 0.8, 67, 0.32); womp(s.t + 1.3, 66, 0.32); womp(s.t + 1.8, 65, 0.9, 0.16, true);
  }
  if (s.type === 'fill') for (let i = 0; i < 4; i++) clap(s.t - 0.5 + i * 0.125, 0.12 + i * 0.05);
  if (s.type === 'build') {
    // Snare roll, filter riser, swell, then the drop.
    groove(s.from, s.to, { light: true });
    for (let i = 0; i < 16; i++) clap(s.from + i * (s.to - s.from) / 16, 0.08 + i * 0.012);
    riser(s.from + 0.4, s.to - s.from - 0.4, 0.16);
    swell(s.to, 0.8, 0.2);
    kick(s.to, 1); crash(s.to, 0.32);
  }
  if (s.type === 'end') {
    kick(s.t, 0.9); crash(s.t, 0.25);
    strum(s.t, [48, 60, 64, 67, 72], 0.2, 1, 0.45);
    pad(s.t, [48, 55, 64, 72], 1.0, 0.06);
    steel(s.t, 84, 0.12, 1.2);
  }
}

for (const e of cues.sfx || []) S[e.type](e.t, e.gain ?? 1);
for (const [t, name, ...args] of [...(cues.game || [])].sort((x, y) => x[0] - y[0])) GAME[name]?.(t, ...args);

// ───────────── mix ─────────────
// Slow-mo: the music sinks under water (low-pass sweep + duck) and comes back up.
const slow = cues.slow || [];
const cutoff = t => {
  let c = 18000;
  for (const [a, b] of slow) {
    if (t < a - 0.05 || t > b + 0.4) continue;
    const down = Math.min(1, Math.max(0, (t - a) / 0.12)), up = Math.min(1, Math.max(0, (t - b) / 0.4));
    const k = down * (1 - up);
    c = Math.min(c, Math.exp(Math.log(18000) * (1 - k) + Math.log(520) * k));
  }
  return c;
};
const mlp = [biquadLP(), biquadLP()];
for (let i = 0; i < N; i++) {
  const t = i / SR, fc = cutoff(t);
  const duck = fc < 17999 ? 0.75 + 0.25 * (Math.log(fc / 520) / Math.log(18000 / 520)) : 1;
  music[0][i] = mlp[0](music[0][i], fc) * duck;
  music[1][i] = mlp[1](music[1][i], fc) * duck;
}

// Reverb (Schroeder: 4 combs + 2 allpasses per side).
function reverb(x, offs) {
  const y = new Float32Array(N);
  const combs = [1557, 1617, 1491, 1422].map(d => ({ buf: new Float32Array(d + offs), i: 0, f: 0 }));
  const aps = [225, 556].map(d => ({ buf: new Float32Array(d + offs), i: 0 }));
  for (let n = 0; n < N; n++) {
    let s = 0;
    for (const c of combs) { const out = c.buf[c.i]; c.f = out * 0.75 + c.f * 0.25; c.buf[c.i] = x[n] * 0.4 + c.f * 0.82; c.i = (c.i + 1) % c.buf.length; s += out; }
    for (const a of aps) { const b = a.buf[a.i]; const o = -s + b; a.buf[a.i] = s + b * 0.5; a.i = (a.i + 1) % a.buf.length; s = o; }
    y[n] = s * 0.25;
  }
  return y;
}
const vl = reverb(verb[0], 0), vr = reverb(verb[1], 23);

const outL = new Float32Array(N), outR = new Float32Array(N);
let env = 0;
const fadeIn = 0.25, fadeOut = 1.2, end = cues.duration;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  let l = music[0][i] * 0.9 + sfx[0][i] + vl[i] * 0.5;
  let r = music[1][i] * 0.9 + sfx[1][i] + vr[i] * 0.5;
  // Gentle bus compression.
  const lvl = Math.max(Math.abs(l), Math.abs(r));
  env = lvl > env ? env + (lvl - env) * 0.01 : env + (lvl - env) * 0.0004;
  const gr = env > 0.5 ? Math.pow(0.5 / env, 0.6) : 1;
  const fade = Math.min(1, t / fadeIn) * Math.min(1, Math.max(0, (end - t) / fadeOut));
  outL[i] = Math.tanh(l * gr * 1.2) * fade;
  outR[i] = Math.tanh(r * gr * 1.2) * fade;
}
let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
const norm = 0.89 / peak;

// 16-bit stereo WAV.
const data = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
  data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, outL[i] * norm)) * 32767), i * 4);
  data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, outR[i] * norm)) * 32767), i * 4 + 2);
}
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
head.writeUInt32LE(SR, 24); head.writeUInt32LE(SR * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34);
head.write('data', 36); head.writeUInt32LE(data.length, 40);
fs.writeFileSync(outFile, Buffer.concat([head, data]));
console.log(`wrote ${outFile}: ${DUR.toFixed(1)} s, peak ${peak.toFixed(2)}`);
