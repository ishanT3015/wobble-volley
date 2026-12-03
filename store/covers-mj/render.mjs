// Composites the Midjourney art + "Wobble Volley" title into the three CrazyGames cover sizes.
// Usage: node render.mjs   (writes final/*.png next to this file)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
fs.mkdirSync(path.join(here, 'final'), { recursive: true });

const covers = [
  { out: 'landscape-1920x1080.png', w: 1920, h: 1080, img: 'raw/landscape-2.png',
    css: { right: '64px', top: '52px', fontSize: '156px' } },
  { out: 'portrait-800x1200.png', w: 800, h: 1200, img: 'raw/portrait-3.png', lines: '1',
    css: { left: '0', right: '0', bottom: '34px', fontSize: '94px' },
    shade: { bottom: '0', height: '220px', background: 'linear-gradient(to top, rgba(30,20,40,.35), transparent)' } },
  // Playgama wants a taller 9:16 portrait; the 2:3 art is cropped a little at the sides.
  { out: 'portrait-1080x1920.png', w: 1080, h: 1920, img: 'raw/portrait-3.png', lines: '1',
    css: { left: '0', right: '0', bottom: '64px', fontSize: '128px' },
    shade: { bottom: '0', height: '340px', background: 'linear-gradient(to top, rgba(30,20,40,.35), transparent)' } },
  { out: 'square-800x800.png', w: 800, h: 800, img: 'raw/square-4.png',
    css: { left: '0', right: '0', top: '30px', fontSize: '118px' } },
];

for (const c of covers) {
  const u = new URL(pathToFileURL(path.join(here, 'cover.html')));
  u.searchParams.set('img', pathToFileURL(path.join(here, c.img)).href);
  u.searchParams.set('css', JSON.stringify(c.css));
  if (c.lines) u.searchParams.set('lines', c.lines);
  if (c.shade) u.searchParams.set('shade', JSON.stringify(c.shade));
  const out = path.join(here, 'final', c.out);
  execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--allow-file-access-from-files', '--virtual-time-budget=8000', `--window-size=${c.w},${c.h}`, `--screenshot=${out}`, u.href],
    { stdio: 'ignore' });
  console.log(c.out, fs.existsSync(out) ? 'ok' : 'MISSING');
}
