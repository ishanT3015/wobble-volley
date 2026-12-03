// Test harness, only active with ?debug in the URL. Lets automated playtests step frames
// deterministically and drive the player with a simple bot.
import * as THREE from 'three';
import { Rig } from './entities/rig.js';
import { CHAR, TEAM_INFO } from './core/config.js';

// ?debug&seed=N: seeded randomness from the very first line of the game, so a fresh load replays exactly
// (the trailer recorder rehearses a take and then records the identical take).
const seedArg = /[?&]debug/.test(location.search) && /[?&]seed=(\d+)/.exec(location.search);
if (seedArg) {
  let s = Number(seedArg[1]) >>> 0;
  Math.random = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function installDebug(g) {
  if (!/[?&]debug/.test(location.search)) return;
  window.__noAutoPause = true;
  // ?rec: no live loop at all; tools step every frame themselves.
  if (/[?&]rec/.test(location.search)) window.__freeze = true;
  // Tools loaded into the page (e.g. tools/rec.js, the trailer recorder) build on the same THREE.
  window.THREE = THREE;
  // Fast-forwarded playtests would cram a minute of sound into a second: keep them silent.
  g.audio.disabled = true;
  const cv = document.getElementById('game');
  const held = new Set();
  const key = (code, down) => cv.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));
  const setKey = (k, on) => { if (on && !held.has(k)) { key(k, true); held.add(k); } else if (!on && held.has(k)) { key(k, false); held.delete(k); } };
  let jCool = 0;
  const log = [];
  const bot = () => {
    const h = g.characters.find(c => c.human);
    if (!h) return;
    jCool--;
    const m = g.match;
    if (m.state === 'serve' && m.server === h) {
      const b = g.balls[0];
      const ready = !m.tossed || (b.vel.y < 0 && b.pos.y < h.center.y + 2.3);
      setKey('KeyJ', ready && jCool <= 0);
      if (ready && jCool <= 0) jCool = 30;
      return;
    }
    setKey('KeyJ', false);
    if (m.state !== 'rally') { ['KeyW', 'KeyA', 'KeyS', 'KeyD'].forEach(k => setKey(k, false)); return; }
    const ball = g.ai.threatBall(h.team);
    let tx = h.side * 4, tz = 0;
    if (ball) { const cp = g.ai.contactPoint(ball, 1.3); if (cp && Math.sign(cp.pos.x) === h.side) { tx = cp.pos.x + h.side * 0.5; tz = cp.pos.z; } }
    const dx = tx - h.center.x, dz = tz - h.center.z;
    setKey('KeyW', dx > 0.25); setKey('KeyS', dx < -0.25); setKey('KeyD', dz > 0.25); setKey('KeyA', dz < -0.25);
    if (ball && jCool <= 0) {
      const p = g.predictBall(ball, 0.15);
      const l = h.toLocal(p);
      if (Math.hypot(l.x, l.z) < 1.3 && l.y < 2.8 && l.y > -0.2) { setKey('KeyJ', true); jCool = 25; }
    }
  };
  const adv = (sec, useBot = false, until = null) => {
    const n = Math.round(sec * 60);
    for (let i = 0; i < n; i++) {
      g.paused = false;
      if (useBot) bot();
      g.frame(g.last + 1000 / 60, true);
      if (until && until()) return i;
    }
    return n;
  };
  const wrap = (obj, name, fmt) => {
    const orig = obj[name].bind(obj);
    obj[name] = (...a) => { const r = orig(...a); const s = fmt(r, ...a); if (s) log.push(`[${g.clock.toFixed(1)}] ${s}`); return r; };
  };
  wrap(g.match, 'touch', (r, ch) => `touch ${ch.human ? 'YOU ' : ''}${ch.def.id}/t${ch.team} ${ch.move?.name || ch.state} touches=${g.match.touches}${r ? '' : ' FAULT'}`);
  wrap(g.match, 'point', (r, w, t) => `POINT t${w} ${t} score=${g.match.scores}`);
  wrap(g.ui, 'callout', (r, t) => (t ? `  "${t}"` : ''));
  // Freeze the live loop and frame a close-up of a character.
  const shoot = (ch, off, lookY = 1.1, fov = 40) => {
    window.__freeze = true;
    const cam = g.renderer.camera, c = ch.rig.root.position;
    const f = ch.forward(cam.position.clone());
    const r = { x: f.z, z: -f.x };
    cam.position.set(c.x + f.x * off[0] + r.x * off[2], c.y + off[1], c.z + f.z * off[0] + r.z * off[2]);
    cam.lookAt(c.x, c.y + lookY - 0.9, c.z);
    cam.fov = fov; cam.updateProjectionMatrix();
    g.renderer.render();
  };
  // Save exactly what the canvas shows right now (works even when the window isn't being composited).
  const snap = async (name, render = true, size = null) => {
    if (size) {
      // Fixed-size capture: a hidden pane leaves the canvas tiny.
      const r = g.renderer;
      r.renderer.setPixelRatio(1); r.renderer.setSize(size[0], size[1], false);
      r.composer.setPixelRatio(1); r.composer.setSize(size[0], size[1]);
      r.bloom.resolution.set(size[0] / 2, size[1] / 2);
      r.camera.aspect = size[0] / size[1]; r.camera.updateProjectionMatrix();
      render = true;
    }
    if (render) g.renderer.render();
    const url = g.renderer.canvas.toDataURL('image/jpeg', 0.88);
    await fetch('/__shot?name=' + encodeURIComponent(name), { method: 'POST', body: url });
    return name;
  };
  // All seven standing in a row on the sand, framed for a close look at the designs.
  let lineupRigs = [];
  // az: camera direction around the row (PI = from the -x side, 0 = from +x, toward the sunset).
  // studio: hide the beach (lights stay) for a clean look at the characters.
  let hidden = [];
  const lineup = (ids = null, { dist = 7.5, y = 1.2, fov = 32, spacing = 1.9, az = Math.PI, turn = 0.35, studio = false } = {}) => {
    window.__freeze = true;
    for (const r of lineupRigs) g.scene.remove(r.root);
    for (const o of hidden) o.visible = true;
    hidden = [];
    g.scene.background = g.__bg ?? g.scene.background;
    if (studio) {
      for (const o of g.scene.children) if (o.visible && !o.isLight) { o.visible = false; hidden.push(o); }
      g.__bg = g.scene.background;
      g.scene.background = new THREE.Color('#e9dccb');
    }
    g.characters.forEach(c => c.rig.setVisible(false));
    const defs = ids ? g.roster.filter(d => ids.includes(d.id)) : g.roster;
    const cx = -6, dx = Math.cos(az), dz = Math.sin(az);
    lineupRigs = defs.map((d, i) => {
      const rig = new Rig(d, TEAM_INFO[0].color);
      const o = (i - (defs.length - 1) / 2) * spacing;
      rig.root.position.set(cx - dz * o, CHAR.centerHeight, dx * o);
      rig.root.rotation.y = Math.atan2(dx, dz) + turn;
      g.scene.add(rig.root);
      rig.syncMatrices();
      return rig;
    });
    const cam = g.renderer.camera;
    cam.position.set(cx + dx * dist, y + 0.5, dz * dist);
    cam.lookAt(cx, y, 0);
    cam.fov = fov; cam.updateProjectionMatrix();
    g.renderer.render();
    return lineupRigs.length;
  };
  window.__dbg = { g, key, setKey, adv, bot, log, held, shoot, snap, lineup, rigs: () => lineupRigs };
}
