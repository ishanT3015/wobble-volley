// Bundles src/ into one self-contained, double-clickable HTML file per platform.
// Three.js, Rapier (wasm), the character models and portraits are all inlined, so it runs offline.
//   desktop     -> "Wobble Volley.html"            (keyboard / mouse / gamepad; the main file)
//   crazygames  -> builds/crazygames/index.html   (touch controls + CrazyGames SDK)
//   playgama    -> builds/playgama/index.html     (touch controls + Playgama Bridge; fonts inlined, zipped for upload)
//   playables   -> builds/playables/index.html    (touch controls + YouTube Playables SDK)
//   android     -> builds/android/index.html      (touch controls, for the Play Store app wrapper)
//   opengame    -> builds/opengame/index.html     (touch controls on touch devices only; fonts inlined; drop the folder on opengame.io)
//   web         -> builds/web/index.html          (same as opengame; served by Vercel, see vercel.json)
// Platform code is guarded by the __PLATFORM__ constant, so each file only carries its own platform's code.
//   node tools/build.mjs [desktop|crazygames|playgama|playables|android|all] [--dev]
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
export const PLATFORMS = ['desktop', 'crazygames', 'playgama', 'playables', 'android', 'opengame', 'web'];
const outFor = p => (p === 'desktop' ? path.join(root, 'Wobble Volley.html') : path.join(root, 'builds', p, 'index.html'));

export async function build({ minify = true, platform = 'desktop' } = {}) {
  const started = performance.now();
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src', 'main.js')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify,
    write: false,
    legalComments: 'none',
    loader: { '.glb': 'binary', '.png': 'dataurl', '.css': 'text' },
    logLevel: 'warning',
    define: { __PLATFORM__: JSON.stringify(platform) },
  });
  const js = result.outputFiles[0].text.replaceAll('</script', '<\\/script');
  const template = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
  let html = template
    .replace('<html', `<html data-platform="${platform}"`)
    .replace('<!--STYLES-->', () => `<style>\n${css}\n</style>`)
    .replace('<!--SCRIPT-->', () => `<script type="module">\n${js}\n</script>`);
  // Playgama allows no outside requests except the Bridge itself, so the fonts ship inside the file.
  if (platform === 'playgama' || platform === 'opengame' || platform === 'web') html = html.replace(/^.*fonts\.(googleapis|gstatic)\.com.*\n/gm, '').replace('<style>', () => `<style>\n${inlineFonts()}`);
  const outFile = outFor(platform);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html);
  if (platform === 'playgama') packPlaygama(path.dirname(outFile));
  const mb = (Buffer.byteLength(html) / 1048576).toFixed(1);
  console.log(`built ${path.relative(root, outFile)} (${mb} MB) in ${Math.round(performance.now() - started)} ms`);
}

// Fredoka and Nunito are variable fonts: one Latin file each covers every weight the UI uses.
function inlineFonts() {
  const face = (family, file) => {
    const b64 = fs.readFileSync(path.join(root, 'assets', 'fonts', file)).toString('base64');
    return `@font-face { font-family: '${family}'; font-style: normal; font-weight: 300 1000; font-display: block; src: url(data:font/woff2;base64,${b64}) format('woff2'); }`;
  };
  return face('Fredoka', 'fredoka-latin.woff2') + '\n' + face('Nunito', 'nunito-latin.woff2');
}

// Bridge reads its config from next to index.html; Playgama takes the build as a zip with index.html at the root.
function packPlaygama(dir) {
  const config = {
    advertisement: {
      minimumDelayBetweenInterstitial: 60,
      interstitial: { placementFallback: 'match_start', placements: [{ id: 'match_start' }] },
    },
  };
  fs.writeFileSync(path.join(dir, 'playgama-bridge-config.json'), JSON.stringify(config, null, 2) + '\n');
  const zip = path.join(root, 'builds', 'playgama.zip');
  fs.rmSync(zip, { force: true });
  const files = ['index.html', 'playgama-bridge-config.json'];
  try {
    // Windows' own tar (bsdtar) writes zips; Git Bash's GNU tar can't.
    if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', dir, ...files]);
    else execFileSync('zip', ['-j', zip, ...files.map(f => path.join(dir, f))]);
    console.log(`packed ${path.relative(root, zip)} (${(fs.statSync(zip).size / 1048576).toFixed(1)} MB)`);
  } catch (err) {
    console.warn('could not zip the Playgama build; upload the folder contents instead:', err.message);
  }
}

if (import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}` || process.argv[1].endsWith('build.mjs')) {
  const arg = process.argv.slice(2).find(a => !a.startsWith('--')) || 'desktop';
  const list = arg === 'all' ? PLATFORMS : [arg];
  (async () => { for (const platform of list) await build({ minify: !process.argv.includes('--dev'), platform }); })()
    .catch(err => { console.error(err.message); process.exit(1); });
}
