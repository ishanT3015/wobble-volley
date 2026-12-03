// On-screen controls for the touch builds (CrazyGames, YouTube Playables, Android). Not in the desktop file.
// Left half: a floating joystick that appears under your thumb. Right: HIT (big), JUMP, DIVE, TEAM, POWER.
// Pointer events, so everything works with a mouse too (YouTube Playables requires mouse-only play).
// The controls feed the same pad as the keyboard (input.virtual), so the game logic doesn't change.
import { MATCH } from '../core/config.js';

const BUTTONS = [
  // id, label, input button, css class
  ['hit', 'HIT', 'hit', 'big'],
  ['jump', 'JUMP', 'jump', ''],
  ['dive', 'DIVE', 'dive', ''],
  ['team', 'TEAM', 'grab', ''],
  ['power', 'POWER', 'power', 'power'],
];

// Keep receiving a finger's moves/release even if it slides off the control (best effort).
const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } };

export function installTouch(game) {
  const input = game.input;
  const v = input.virtual = { move: { x: 0, y: 0 }, held: {} };

  const root = document.createElement('div');
  root.id = 'touch';
  root.className = 'touch hidden';
  root.innerHTML = `
    <div class="stick-zone"><div class="stick"><i></i></div></div>
    <div class="pad-buttons">${BUTTONS.map(([id, label, , cls]) => `<button class="tbtn glass ${cls}" data-b="${id}" aria-label="${label}"><span>${label}</span>${id === 'power' ? '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="18"/></svg>' : ''}</button>`).join('')}</div>`;
  document.getElementById('stage').appendChild(root);

  // ── joystick: appears where the thumb lands, follows it a little if it drags far ──
  const zone = root.querySelector('.stick-zone'), stick = root.querySelector('.stick'), knob = stick.querySelector('i');
  let stickId = null, cx = 0, cy = 0;
  const R = 56;
  const setKnob = (dx, dy) => { knob.style.transform = `translate(${dx}px, ${dy}px)`; };
  zone.addEventListener('pointerdown', e => {
    if (stickId !== null) return;
    stickId = e.pointerId; capture(zone, e);
    const r = zone.getBoundingClientRect();
    cx = e.clientX - r.left; cy = e.clientY - r.top;
    stick.style.left = cx + 'px'; stick.style.top = cy + 'px';
    stick.classList.add('on'); setKnob(0, 0);
    game.audio.start();
  });
  zone.addEventListener('pointermove', e => {
    if (e.pointerId !== stickId) return;
    const r = zone.getBoundingClientRect();
    let dx = e.clientX - r.left - cx, dy = e.clientY - r.top - cy;
    const d = Math.hypot(dx, dy);
    if (d > R * 1.6) { // drag the base along so the stick never "runs out"
      const k = (d - R * 1.6) / d; cx += dx * k; cy += dy * k; dx -= dx * k; dy -= dy * k;
      stick.style.left = cx + 'px'; stick.style.top = cy + 'px';
    }
    const len = Math.min(R, Math.hypot(dx, dy)), a = Math.atan2(dy, dx);
    setKnob(Math.cos(a) * len, Math.sin(a) * len);
    const mag = len / R < 0.18 ? 0 : len / R;
    v.move.x = Math.cos(a) * mag; v.move.y = -Math.sin(a) * mag;
  });
  const endStick = e => {
    if (e.pointerId !== stickId) return;
    stickId = null; v.move.x = v.move.y = 0;
    stick.classList.remove('on'); setKnob(0, 0);
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);

  // ── buttons (multi-touch: each button tracks its own pointers) ──
  for (const el of root.querySelectorAll('.tbtn')) {
    const [, , b] = BUTTONS.find(x => x[0] === el.dataset.b);
    const ptrs = new Set();
    const sync = () => { v.held[b] = ptrs.size > 0; el.classList.toggle('down', ptrs.size > 0); };
    el.addEventListener('pointerdown', e => { e.preventDefault(); ptrs.add(e.pointerId); capture(el, e); sync(); game.audio.start(); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, e => { ptrs.delete(e.pointerId); sync(); });
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  // Who sees the buttons: phones/tablets, anyone who touches the screen, and always on YouTube Playables
  // (it must be playable with a mouse alone). Desktop players on CrazyGames just use the keyboard.
  let wanted = __PLATFORM__ === 'playables' || matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches;
  addEventListener('touchstart', () => { wanted = true; }, { passive: true, capture: true });

  // Visible only while a match is on screen; the POWER ring shows the dash cooldown.
  const hud = document.getElementById('hud');
  const power = root.querySelector('.power'), ring = power.querySelector('circle');
  const tick = () => {
    const show = wanted && game.mode === 'play' && !hud.classList.contains('hidden') && !game.paused;
    root.classList.toggle('hidden', !show);
    if (!show && (v.move.x || v.move.y || Object.values(v.held).some(Boolean))) { v.move.x = v.move.y = 0; v.held = {}; }
    const you = show && game.characters.find(c => c.human);
    if (you) {
      const left = Math.max(0, (you.powerReadyAt || 0) - game.clock);
      const p = 1 - left / MATCH.powerCooldown;
      ring.style.strokeDashoffset = String(113.1 * (1 - p));
      power.classList.toggle('ready', left <= 0);
      power.classList.toggle('nova', game.match.combo[you.team] >= 100);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // Touch layout tweaks (keyboard hints off, meter moved) only while the buttons are in use.
  const syncUi = () => document.documentElement.classList.toggle('touch-ui', wanted);
  syncUi(); addEventListener('touchstart', syncUi, { passive: true });
}
