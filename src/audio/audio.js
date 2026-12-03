// All sound is synthesized: soft plush bonks, toy squeaks, whooshes, a whistle, a point chime,
// and a little Karplus-Strong ukulele band playing a beach loop.
// Everything goes through rate limits and a voice cap so busy moments stay pleasant instead of noisy.

const NOTE = n => 440 * Math.pow(2, (n - 69) / 12);
const MAX_VOICES = 10;

// Minimum seconds between two plays of the same sound.
const GAPS = { bonk: 0.06, squeak: 0.18, whoosh: 0.09, jump: 0.08, thud: 0.1, cheer: 1.2, whistle: 0.6, launch: 0.3, call: 0.4, ready: 1, chaos: 1, supernova: 1, boom: 0.4, tick: 0.05, boing: 0.15, ribbit: 0.3, whee: 0.5, bubble: 0.4, pop: 0.2, firework: 0.12 };

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.55;
    this.musicVolume = 0.35;
    this.plucks = new Map();
    this.nextBeat = 0;
    this.beat = 0;
    this.musicOn = true;
    this.intensity = 0;
    this.last = {};
    this.voices = 0;
  }

  start() {
    if (this.disabled) return;
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const c = this.ctx = new Ctx();
      this.master = c.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      // Gentle high-cut and a soft compressor keep the mix round.
      const tone = c.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 7000;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 3; comp.knee.value = 12;
      this.master.connect(tone); tone.connect(comp); comp.connect(c.destination);
      this.sfx = c.createGain(); this.sfx.gain.value = this.sfxScale ?? 1; this.sfx.connect(this.master);
      this.music = c.createGain(); this.music.gain.value = this.musicVolume * 0.5; this.music.connect(this.master);
      const len = c.sampleRate;
      this.noiseBuf = c.createBuffer(1, len, c.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.surf();
      this.nextBeat = c.currentTime + 0.2;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setSfxScale(s) { this.sfxScale = s; if (this.sfx) this.sfx.gain.value = s; }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = this.muted ? 0 : v; }
  setMusic(v) { this.musicVolume = v; if (this.music) this.music.gain.value = v * 0.5; }
  toggleMute() { this.muted = !this.muted; if (this.master) this.master.gain.value = this.muted ? 0 : this.volume; return this.muted; }

  get ok() { return !this.disabled && this.ctx && this.ctx.state === 'running' && !this.muted; }

  // Rate limit per sound + overall voice cap.
  gate(name) {
    if (!this.ok) return false;
    const now = this.ctx.currentTime;
    if (now - (this.last[name] ?? -1) < (GAPS[name] ?? 0.05)) return false;
    if (this.voices >= MAX_VOICES) return false;
    this.last[name] = now;
    return true;
  }

  track(node, stopAt) {
    this.voices++;
    node.onended = () => { this.voices = Math.max(0, this.voices - 1); };
    node.stop(stopAt);
  }

  env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  tone(freq, dur, type = 'sine', vol = 0.3, slide = 0, delay = 0, dest = this.sfx) {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    this.env(g, t, 0.008, vol, dur);
    o.connect(g); g.connect(dest);
    o.start(t);
    this.track(o, t + dur + 0.05);
  }

  noise(dur, filterType, freq, q, vol, freqEnd = 0, delay = 0, dest = this.sfx) {
    if (!this.ok) return;
    const c = this.ctx, t = c.currentTime + delay;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = filterType; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = c.createGain();
    this.env(g, t, Math.min(0.03, dur * 0.2), vol, dur);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.random() * 0.5);
    this.track(src, t + dur + 0.05);
  }

  // ── sound effects ──
  bonk(power = 1, part = 'hands') {
    if (!this.gate('bonk')) return;
    const p = Math.min(1.6, power);
    // A soft, round "pomf": low sine thump with a quick pitch drop and a tiny fabric rustle.
    const base = part === 'head' ? 230 : part === 'butt' ? 130 : part === 'body' ? 150 : part?.startsWith?.('foot') ? 180 : 200;
    this.tone(base * (0.94 + Math.random() * 0.12), 0.14, 'sine', 0.22 * p, -base * 0.45);
    this.noise(0.05, 'bandpass', 1400, 0.9, 0.05 * p);
    if (p > 1.25) this.tone(65, 0.2, 'sine', 0.2, -15);
  }
  squeak(pitch = 1) {
    if (!this.gate('squeak')) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(520 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(820 * pitch, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(600 * pitch, t + 0.14);
    this.env(g, t, 0.01, 0.06, 0.13);
    o.connect(g); g.connect(this.sfx);
    o.start(t);
    this.track(o, t + 0.18);
  }
  whoosh(power = 1) { if (this.gate('whoosh')) this.noise(0.2 + power * 0.05, 'bandpass', 450, 0.7, 0.05 * Math.min(1.5, power), 1800); }
  jump(mass = 1) { if (this.gate('jump')) this.tone(240 / mass, 0.12, 'sine', 0.07, 180); }
  thud(power = 1) { if (!this.gate('thud')) return; this.tone(90, 0.18, 'sine', 0.18 * Math.min(1.5, power), -40); this.noise(0.12, 'lowpass', 500, 0.7, 0.08 * Math.min(1.5, power)); }
  launch() { if (!this.gate('launch')) return; this.tone(200, 0.35, 'sine', 0.14, 500); this.noise(0.3, 'bandpass', 450, 0.7, 0.06, 1800); }
  call() { if (!this.gate('call')) return; this.tone(660, 0.1, 'triangle', 0.07); this.tone(880, 0.12, 'triangle', 0.07, 0, 0.11); }
  whistle() {
    if (!this.gate('whistle')) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sine'; o.frequency.value = 2200;
    lfo.frequency.value = 28; lg.gain.value = 90; lfo.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
    g.gain.setValueAtTime(0.06, t + 0.26); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
    o.connect(g); g.connect(this.sfx); o.start(t); lfo.start(t);
    this.track(o, t + 0.4); lfo.stop(t + 0.4);
  }
  // No crowd any more: a point gets a soft, warm three-note chime instead of a roar.
  cheer(amount = 1) {
    if (!this.gate('cheer')) return;
    const v = 0.035 + 0.02 * Math.min(amount, 1.2);
    [0, 4, 7].forEach((n, i) => this.tone(NOTE(67 + n), 0.5, 'sine', v, 0, i * 0.09));
  }
  ready() { if (this.gate('ready')) [0, 4, 7, 12].forEach((n, i) => this.tone(NOTE(72 + n), 0.28, 'sine', 0.07, 0, i * 0.08)); }
  chaos() { if (this.gate('chaos')) { [0, 3, 7, 10].forEach((n, i) => this.tone(NOTE(64 + n), 0.22, 'triangle', 0.06, 0, i * 0.09)); } }
  supernova() { if (this.gate('supernova')) { this.tone(110, 0.9, 'triangle', 0.08, 660); this.noise(0.8, 'bandpass', 300, 0.8, 0.06, 2500); } }
  boom() { if (this.gate('boom')) { this.tone(55, 0.6, 'sine', 0.35, -20); this.noise(0.6, 'lowpass', 700, 0.5, 0.18, 120); } }
  boing() { if (!this.gate('boing')) return; this.tone(140, 0.45, 'sine', 0.2, 260); this.tone(280, 0.3, 'triangle', 0.05, 300, 0.02); }
  ribbit() { if (!this.gate('ribbit')) return; for (let i = 0; i < 3; i++) this.tone(180 + i * 15, 0.05, 'square', 0.035, 60, i * 0.045); }
  whee() { if (!this.gate('whee')) return; this.tone(500, 0.5, 'sine', 0.08, 500); this.noise(0.6, 'bandpass', 2400, 0.8, 0.03, 900); }
  bubble() { if (!this.gate('bubble')) return; [0, 0.07, 0.14].forEach((d, i) => this.tone(600 + i * 220, 0.12, 'sine', 0.06, 400, d)); }
  pop() { if (!this.gate('pop')) return; this.tone(900, 0.06, 'sine', 0.1, -500); this.noise(0.05, 'highpass', 3000, 0.7, 0.05); }
  firework(delay = 0) { if (!this.gate('firework')) return; this.noise(0.5, 'lowpass', 1200, 0.6, 0.12, 200, delay); this.tone(70, 0.4, 'sine', 0.14, -30, delay); }
  cue() { if (this.gate('tick')) this.tone(880, 0.08, 'sine', 0.07); }

  surf() {
    if (!this.ctx) return;
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    const g = c.createGain(); g.gain.value = 0.015;
    const lfo = c.createOscillator(), lg = c.createGain();
    lfo.frequency.value = 0.1; lg.gain.value = 0.012; lfo.connect(lg); lg.connect(g.gain);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(); lfo.start();
  }

  // ── music: Karplus-Strong ukulele, soft bass, light shaker ──
  pluckBuffer(freq) {
    const key = Math.round(freq);
    if (this.plucks.has(key)) return this.plucks.get(key);
    const c = this.ctx, sr = c.sampleRate, len = Math.floor(sr * 1.1);
    const buf = c.createBuffer(1, len, sr), out = buf.getChannelData(0);
    const period = Math.max(2, Math.round(sr / freq));
    const ring = new Float32Array(period);
    // Low-passed excitation = softer, warmer pluck.
    let prev = 0;
    for (let i = 0; i < period; i++) { const r = Math.random() * 2 - 1; prev = prev * 0.5 + r * 0.5; ring[i] = prev; }
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const next = (idx + 1) % period;
      const v = (ring[idx] + ring[next]) * 0.5 * 0.993;
      out[i] = ring[idx];
      ring[idx] = v;
      idx = next;
    }
    this.plucks.set(key, buf);
    return buf;
  }

  pluck(freq, t, vol = 0.18) {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.pluckBuffer(freq);
    const g = c.createGain(); g.gain.value = vol;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2400;
    src.connect(f); f.connect(g); g.connect(this.music);
    src.start(t);
  }

  musicTick() {
    if (!this.ok || !this.musicOn) return;
    const c = this.ctx, bpm = 96, step = 60 / bpm / 2;
    // If we fell behind (tab hidden, slow frame), skip ahead instead of firing a burst of notes.
    if (this.nextBeat < c.currentTime - 0.1) this.nextBeat = c.currentTime + 0.05;
    const chords = [[60, 64, 67, 72], [57, 60, 64, 69], [53, 57, 60, 65], [55, 59, 62, 67]];
    const bass = [36, 33, 29, 31];
    while (this.nextBeat < c.currentTime + 0.2) {
      const t = this.nextBeat, b = this.beat;
      const bar = Math.floor(b / 8) % 4, pos = b % 8;
      const chord = chords[bar];
      const pattern = [1, 0, 1, 1, 0, 1, 1, 0];
      if (pattern[pos]) chord.forEach((n, i) => this.pluck(NOTE(n), t + i * 0.014 * (pos % 2 ? -1 : 1) + 0.03, pos === 0 ? 0.09 : 0.055));
      if (pos === 0 || pos === 3 || pos === 6) {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.value = NOTE(bass[bar] + 12 + (pos === 6 ? 7 : 0));
        this.env(g, t, 0.01, 0.12, 0.3);
        o.connect(g); g.connect(this.music); o.start(t); o.stop(t + 0.36);
      }
      if (pos % 2 === 0) {
        const src = c.createBufferSource(); src.buffer = this.noiseBuf;
        const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
        const g = c.createGain(); this.env(g, t, 0.004, 0.02, 0.04);
        src.connect(hp); hp.connect(g); g.connect(this.music); src.start(t, Math.random() * 0.5); src.stop(t + 0.06);
      }
      if (Math.floor(b / 8) % 2 === 1 && (pos === 2 || pos === 5)) {
        const scale = [72, 74, 76, 79, 81];
        this.pluck(NOTE(scale[(b * 7 + bar) % scale.length]), t + 0.01, 0.05);
      }
      this.nextBeat += step;
      this.beat++;
    }
  }
}
