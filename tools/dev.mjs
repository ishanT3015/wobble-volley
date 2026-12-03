// Dev loop: rebuilds "Wobble Volley.html" when src/ changes and serves the folder on http://localhost:5173.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { build } from './build.mjs';

const root = path.resolve(import.meta.dirname, '..');
const port = Number(process.env.PORT) || 5173;
let version = 0;

async function rebuild() {
  try { await build({ minify: false }); if (process.env.PLATFORM) await build({ minify: false, platform: process.env.PLATFORM }); version++; } catch (err) { console.error(err.message); }
}
await rebuild();

let timer = null;
fs.watch(path.join(root, 'src'), { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(rebuild, 120);
});

// Video capture for trailers: the page streams raw RGBA frames (bottom-up, straight from readPixels)
// and each take is encoded near-losslessly into .video/<name>.mp4.
//   POST /__rec/start?name=&w=&h=&fps=   POST /__rec/frame?name= (body = w*h*4 bytes)   POST /__rec/end?name=
const takes = new Map();
function record(req, res, action) {
  const q = new URL(req.url, 'http://x').searchParams;
  const name = (q.get('name') || 'take').replace(/[^\w-]/g, '');
  const done = (code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(msg); };
  if (action === 'start') {
    const dir = path.join(root, '.video');
    fs.mkdirSync(dir, { recursive: true });
    takes.get(name)?.proc.kill();
    const w = Number(q.get('w')), h = Number(q.get('h')), fps = Number(q.get('fps')) || 60;
    // fmt=jpeg: frames are JPEG files (much smaller uploads); otherwise raw RGBA.
    const input = q.get('fmt') === 'jpeg'
      ? ['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-']
      : ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', '-', '-vf', 'vflip'];
    const proc = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...input,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '10', '-pix_fmt', 'yuv420p', path.join(dir, name + '.mp4')]);
    proc.stderr.on('data', d => console.error('[rec]', String(d).trim()));
    takes.set(name, { proc, frames: 0, next: 0, pending: new Map(), exited: new Promise(r => proc.on('close', r)) });
    req.resume();
    return done(200, 'started');
  }
  const take = takes.get(name);
  if (!take) { req.resume(); return done(404, 'no take'); }
  if (action === 'frame') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    // Several frames may be in flight at once: write them to ffmpeg strictly in order (?i=frame index).
    req.on('end', () => {
      // A data: URL (canvas.toDataURL) is decoded here; the page can't afford to.
      let buf = Buffer.concat(chunks);
      if (buf.subarray(0, 5).toString() === 'data:') buf = Buffer.from(buf.subarray(buf.indexOf(',') + 1).toString(), 'base64');
      take.pending.set(Number(q.get('i')), { buf, reply: () => done(200, String(take.frames)) });
      while (take.pending.has(take.next)) {
        const f = take.pending.get(take.next);
        take.pending.delete(take.next);
        take.next++; take.frames++;
        take.proc.stdin.write(f.buf, f.reply);
      }
    });
    return;
  }
  if (action === 'end') {
    req.resume();
    take.proc.stdin.end();
    take.exited.then(code => { takes.delete(name); done(code === 0 ? 200 : 500, `${take.frames} frames, ffmpeg exit ${code}`); });
    return;
  }
  req.resume();
  done(400, 'unknown');
}

const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript' };
http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/__version') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(String(version)); }
  if (url === '/__shot' && req.method === 'POST') {
    // Debug captures from ?debug playtests land in .shots/ for review.
    const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'shot').replace(/[^\w-]/g, '');
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const dir = path.join(root, '.shots');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name + '.jpg'), Buffer.from(body.replace(/^data:image\/\w+;base64,/, ''), 'base64'));
      res.writeHead(200); res.end('ok');
    });
    return;
  }
  if (url.startsWith('/__rec/') && req.method === 'POST') return record(req, res, url.slice(7));
  if (url === '/__save' && req.method === 'POST') {
    // Text/JSON from recording tools (event logs) → .video/<name>.
    const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'log.json').replace(/[^\w.-]/g, '');
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      fs.mkdirSync(path.join(root, '.video'), { recursive: true });
      fs.writeFileSync(path.join(root, '.video', name), Buffer.concat(chunks));
      res.writeHead(200); res.end('saved');
    });
    return;
  }
  const file = path.join(root, url === '/' ? 'Wobble Volley.html' : url);
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, () => console.log(`dev server on http://localhost:${port}`));
