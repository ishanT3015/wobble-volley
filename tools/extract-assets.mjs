// One-time extraction of the character models and portraits embedded in the v1 single-file build.
// The bytes are written out unchanged so the character designs stay exactly as they were.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(root, 'legacy', 'Wobble Volley (v1).html'), 'utf8');
const start = html.indexOf('const roster=') + 'const roster='.length;
const end = html.indexOf(';\nlet selectedCharacter', start);
const roster = JSON.parse(html.slice(start, end));

fs.mkdirSync(path.join(root, 'assets', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'assets', 'portraits'), { recursive: true });

const meta = [];
for (const c of roster) {
  const { model, portrait, ...stats } = c;
  fs.writeFileSync(path.join(root, 'assets', 'models', `${c.id}.glb`), Buffer.from(model, 'base64'));
  const [, mime, b64] = portrait.match(/^data:([^;]+);base64,(.*)$/);
  const ext = mime.split('/')[1].replace('jpeg', 'jpg');
  fs.writeFileSync(path.join(root, 'assets', 'portraits', `${c.id}.${ext}`), Buffer.from(b64, 'base64'));
  meta.push({ ...stats, portraitExt: ext });
}
fs.writeFileSync(path.join(root, 'assets', 'roster.json'), JSON.stringify(meta, null, 2));
console.log(meta.map(m => `${m.id}: ${m.portraitExt}`).join('\n'));
