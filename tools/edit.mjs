// Cuts a gameplay montage from captured windows and scores it.
//   node tools/edit.mjs .video/montage.json
// montage.json: {
//   "windows": [{ "name": "g01", "from": <frame> }, ...],     (as captured by tools/play.js)
//   "log": "record.json",                                        (play.js log: events + every game sound)
//   "cuts": [{ "clip": "g01", "in": 2.17, "out": 7.0 }, ...],   (game seconds; played back to back)
//   "song": [ ...music.mjs song map, in cut time... ],
//   "out": "Wobble Volley - Gameplay.mp4"
// }
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FPS = 60;
const file = process.argv[2];
const dir = path.dirname(file);
const M = JSON.parse(fs.readFileSync(file, 'utf8'));
const log = JSON.parse(fs.readFileSync(path.join(dir, M.log), 'utf8'));
const win = Object.fromEntries(M.windows.map(w => [w.name, w]));

// Timeline: frame-exact cuts.
let at = 0;
const parts = M.cuts.map(c => {
  const w = win[c.clip];
  const f0 = Math.round(c.in * FPS), f1 = Math.round(c.out * FPS);
  const part = { ...c, f0, f1, a: f0 - w.from, b: f1 - w.from, start: at / FPS };
  at += f1 - f0;
  return part;
});
const duration = at / FPS;

// The game's sounds that happened inside each cut, moved to cut time (the ukulele loop is replaced by the beat).
const game = [];
for (const p of parts) for (const [f, name, ...args] of log.audio) if (f >= p.f0 && f < p.f1) game.push([+(p.start + (f - p.f0) / FPS).toFixed(4), name, ...args]);

const cues = { duration, song: M.song, sfx: M.sfx || [], game, slow: [], gameVolume: M.gameVolume ?? 0.75, ocean: 0.03 };
fs.writeFileSync(path.join(dir, 'montage-cues.json'), JSON.stringify(cues));
execFileSync('node', [path.join(import.meta.dirname, 'music.mjs'), path.join(dir, 'montage-cues.json'), path.join(dir, 'montage.wav')], { stdio: 'inherit' });

// Video: trim each window, concatenate, fade in/out, mux the score.
const inputs = [], filters = [];
parts.forEach((p, i) => {
  inputs.push('-i', path.join(dir, p.clip + '.mp4'));
  filters.push(`[${i}:v]trim=start_frame=${p.a}:end_frame=${p.b},setpts=PTS-STARTPTS,fps=${FPS}[v${i}]`);
});
filters.push(`${parts.map((_, i) => `[v${i}]`).join('')}concat=n=${parts.length}:v=1:a=0,fade=t=in:st=0:d=0.3,fade=t=out:st=${(duration - 0.8).toFixed(3)}:d=0.8,format=yuv420p[v]`);
const out = path.join(dir, '..', M.out);
execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-i', path.join(dir, 'montage.wav'), '-filter_complex', filters.join(';'),
  '-map', '[v]', '-map', `${parts.length}:a`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-profile:v', 'high',
  '-c:a', 'aac', '-b:a', '256k', '-t', duration.toFixed(3), '-movflags', '+faststart', out], { stdio: 'inherit' });
console.log(`montage: ${parts.length} cuts, ${duration.toFixed(2)} s -> ${out}`);
for (const p of parts) console.log(`  ${p.start.toFixed(2).padStart(6)}  ${p.clip}  ${p.in}-${p.out}`);
