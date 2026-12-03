// Paints the live DOM HUD onto a 2D canvas over the WebGL frame, so captured video shows the real HUD.
// It reads positions and styles from the laid-out page (getBoundingClientRect / getComputedStyle) and redraws
// the parts the game uses: frosted glass boxes (backdrop blur), text, keycaps, dots, meters, the Power Dash
// ring, the portrait badge and the floating "YOU" label. Callouts, banners and hints are left out on purpose.
const SKIP = new Set(['hint', 'event', 'callouts', 'banner']);

// Lay the page out like the player's screen (1536×864 CSS px = 1920×1080 at 125%), whatever size the
// preview window is, and freeze CSS transitions/animations (they run on wall-clock time, not sim time).
export function prepare() {
  if (document.getElementById('__recCss')) return;
  const s = document.createElement('style');
  s.id = '__recCss';
  s.textContent = `html, body { width: 1536px !important; height: 864px !important; }
    #stage { position: absolute !important; left: 0; top: 0; width: 1536px !important; height: 864px !important; }
    *, *::before, *::after { transition: none !important; animation: none !important; }`;
  document.head.appendChild(s);
}

const radius = (v, w, h) => { const n = parseFloat(v) || 0; return v.endsWith('%') ? Math.min(w, h) * n / 100 : n; };
function rrect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function shadowOf(ctx, css, k) {
  // "rgba(0, 0, 0, 0.4) 0px 1px 6px" (first shadow only)
  const m = /(rgba?\([^)]*\)|#[0-9a-f]+)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/i.exec(css || '');
  if (!m) { ctx.shadowColor = 'transparent'; return; }
  ctx.shadowColor = m[1]; ctx.shadowOffsetX = +m[2] * k; ctx.shadowOffsetY = +m[3] * k; ctx.shadowBlur = +m[4] * k;
}

export function paint(ctx, src, k) {
  for (const id of ['hud', 'labels']) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('hidden')) walk(ctx, src, k, el, 1);
  }
}

function walk(ctx, src, k, el, alpha) {
  if (SKIP.has(el.id)) return;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return;
  alpha *= parseFloat(cs.opacity);
  if (alpha < 0.01) return;
  const r = el.getBoundingClientRect();
  if (r.width < 0.5 || r.height < 0.5) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  box(ctx, src, k, el, cs, r);
  for (const c of el.childNodes) {
    if (c.nodeType === 3) text(ctx, k, c, cs);
    else if (c.nodeType === 1) walk(ctx, src, k, c, alpha);
  }
  ctx.restore();
}

function box(ctx, src, k, el, cs, r) {
  const x = r.left * k, y = r.top * k, w = r.width * k, h = r.height * k;
  const rad = radius(cs.borderTopLeftRadius, r.width, r.height) * k;
  const blur = /blur\(([\d.]+)px\)/.exec(cs.backdropFilter || '');
  if (el.classList.contains('special-ring')) return ring(ctx, src, k, el, x, y, w, h);
  if (blur) {
    // Frosted glass: the frame behind, blurred and a touch more saturated, clipped to the box.
    const b = +blur[1] * k, pad = b * 2;
    ctx.save();
    if (el.classList.contains('glass')) { ctx.shadowColor = 'rgba(0,0,0,.22)'; ctx.shadowBlur = 40 * k; ctx.shadowOffsetY = 14 * k; rrect(ctx, x, y, w, h, rad); ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fill(); }
    ctx.restore();
    ctx.save();
    rrect(ctx, x, y, w, h, rad); ctx.clip();
    ctx.filter = `blur(${b}px) saturate(${/saturate/.test(cs.backdropFilter) ? 1.6 : 1}) brightness(1.04)`;
    const sx = Math.max(0, x - pad), sy = Math.max(0, y - pad), sw = Math.min(src.width - sx, w + pad * 2), sh = Math.min(src.height - sy, h + pad * 2);
    ctx.drawImage(src, sx, sy, sw, sh, sx, sy, sw, sh);
    ctx.restore();
  }
  if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
    ctx.save();
    // Glowing dots (team colours, the last touch) and the "YOU" label's soft drop shadow.
    if (cs.boxShadow && cs.boxShadow !== 'none' && !/inset/.test(cs.boxShadow)) shadowOf(ctx, cs.boxShadow, k);
    rrect(ctx, x, y, w, h, rad);
    ctx.fillStyle = cs.backgroundColor; ctx.fill();
    ctx.restore();
  }
  if (el.classList.contains('glass') || /inset 0px 0px 0px 1px/.test(cs.boxShadow)) {
    // Hairline edge + top highlight of the liquid glass.
    ctx.save();
    rrect(ctx, x + 0.5 * k, y + 0.5 * k, w - k, h - k, Math.max(0, rad - 0.5 * k));
    ctx.lineWidth = k; ctx.strokeStyle = el.classList.contains('glass') ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.16)'; ctx.stroke();
    if (el.classList.contains('glass')) {
      ctx.beginPath(); rrect(ctx, x, y, w, h, rad); ctx.clip();
      ctx.beginPath(); ctx.moveTo(x + rad, y + 1 * k); ctx.lineTo(x + w - rad, y + 1 * k);
      ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.stroke();
    }
    ctx.restore();
  }
  if (el.tagName === 'IMG' && el.complete && el.naturalWidth) {
    ctx.save(); rrect(ctx, x, y, w, h, rad); ctx.clip();
    const s = Math.min(w / el.naturalWidth, h / el.naturalHeight), iw = el.naturalWidth * s, ih = el.naturalHeight * s;
    ctx.drawImage(el, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    ctx.restore();
  }
  if (el.classList.contains('label')) {
    // The little pointer under the label.
    ctx.beginPath(); ctx.moveTo(x + w / 2 - 4 * k, y + h - 0.5); ctx.lineTo(x + w / 2 + 4 * k, y + h - 0.5); ctx.lineTo(x + w / 2, y + h + 4 * k); ctx.closePath();
    ctx.fillStyle = cs.backgroundColor; ctx.fill();
  }
}

// Power Dash ring: conic progress (--p) in cream around a dark frosted disc.
function ring(ctx, src, k, el, x, y, w, h) {
  const p = parseFloat(getComputedStyle(el.parentElement).getPropertyValue('--p')) || 0;
  const cx = x + w / 2, cy = y + h / 2, R = w / 2;
  const ready = el.parentElement.classList.contains('ready');
  ctx.save();
  if (ready) { ctx.shadowColor = 'rgba(255,255,255,.45)'; ctx.shadowBlur = 22 * k; }
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fill();
  ctx.restore();
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p)); ctx.closePath();
  ctx.fillStyle = '#f4efe6'; ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.61, 0, Math.PI * 2); ctx.clip();
  ctx.filter = `blur(${10 * k}px)`;
  ctx.drawImage(src, x - 20 * k, y - 20 * k, w + 40 * k, h + 40 * k, x - 20 * k, y - 20 * k, w + 40 * k, h + 40 * k);
  ctx.filter = 'none';
  ctx.fillStyle = 'rgba(36,34,40,.72)'; ctx.fill();
  ctx.restore();
  const span = el.firstElementChild;
  if (span) {
    ctx.save();
    if (!ready) ctx.globalAlpha *= 0.5;
    ctx.font = `${20 * k}px 'Segoe UI Emoji', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (!ready) ctx.filter = 'grayscale(1)';
    ctx.fillText(span.textContent, cx, cy + 1 * k);
    ctx.restore();
  }
}

function text(ctx, k, node, cs) {
  let t = node.textContent.replace(/\s+/g, ' ');
  if (!t.trim()) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  const rects = range.getClientRects();
  if (!rects.length) return;
  if (cs.textTransform === 'uppercase') t = t.toUpperCase();
  t = t.trim();
  const rr = rects[0];
  ctx.save();
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize) * k}px ${cs.fontFamily}`;
  ctx.letterSpacing = `${(parseFloat(cs.letterSpacing) || 0) * k}px`;
  ctx.fillStyle = cs.color;
  ctx.textBaseline = 'middle';
  shadowOf(ctx, cs.textShadow, k);
  // Keycaps and other grid-centred boxes centre their text.
  const parent = node.parentElement, pr = parent.getBoundingClientRect();
  const centred = cs.display.includes('grid') && cs.placeItems?.includes('center');
  if (centred) { ctx.textAlign = 'center'; ctx.fillText(t, (pr.left + pr.width / 2) * k, (pr.top + pr.height / 2 + 0.5) * k); }
  else ctx.fillText(t, rr.left * k, (rr.top + rr.height / 2 + 0.5) * k);
  ctx.restore();
}
