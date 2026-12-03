// Trailer recorder. Load into a ?debug page:  const R = await import('/tools/rec.js?' + Date.now());
// It drives the game frame by frame (no real-time loop) with a scripted camera, speed ramps (slow-mo) and
// zoom punches, and streams raw frames to the dev server, which encodes each take into .video/<name>.mp4.
const g = window.__dbg.g, THREE = window.THREE;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeInOut = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const byId = id => g.characters.find(c => c.def.id === id);

// Seeded randomness so a take can be rehearsed and then recorded identically.
export function seed(n) {
  let s = n >>> 0;
  Math.random = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── match setup ──
// teams: [['pip','mochi'], ['nori','reef']]. Everyone is AI (demo mode); no HUD, no markers.
export function match(teams, { theme = 'sunset', difficulty = 'normal', serve = 0 } = {}) {
  window.__freeze = true;
  g.ui.hide('menu'); g.ui.hide('results'); g.ui.hide('hud'); g.ui.hide('pause');
  g.chaos.end?.();
  g.chaos.enabled = false;
  g.applyTheme(theme);
  g.ai.setDifficulty(difficulty);
  g.clearTeams();
  teams.forEach((ids, team) => ids.forEach((id, slot) => {
    const def = g.roster.find(d => d.id === id);
    g.characters.push(new (g.__Character)(g, def, team, slot, { human: false, padIndex: -1 }));
  }));
  g.demo = true;
  g.mode = 'menu';
  g.match.begin(String(teams[0].length));
  g.match.servingTeam = serve;
  g.match.newRally();
  g.warmShaders();
  return g.characters.map(c => c.def.id);
}

// Put the ball in play from anywhere (skips the serve).
export function rally(pos, vel, lastTeam = 1) {
  const m = g.match;
  g.clearBalls();
  for (const ch of g.characters) ch.serveHold = null;
  const b = g.spawnBall(pos.x, pos.y, pos.z);
  b.setVelocity(vel.clone());
  b.lastTeam = lastTeam;
  b.lastSide = Math.sign(pos.x) || 1;
  m.state = 'rally';
  m.touches = [0, 0];
  m.lastTouchTeam = lastTeam;
  return b;
}

// No scoring: balls that land just puff sand (a fire ball still explodes), so nothing resets mid-shot.
export function noPoints() {
  g.match.landed = ball => {
    if (ball.__landed) return;
    ball.__landed = true;
    if (ball.pos.y > 0) g.fx.puff(V(ball.pos.x, 0.1, ball.pos.z), 14, 1.2); // in the sea it just splashes
    if (ball.fire > 0) g.coop.supernovaImpact(ball);
  };
}

// Let characters leave the court (the invisible roam walls and the net wall stop colliding).
export function openWalls() {
  g.physics.world.forEachCollider(c => { if ((c.collisionGroups() >>> 16) & 16) c.setCollisionGroups(0); });
}

// An empty rally: no ball yet (the shot throws one in later).
export function emptyRally() {
  g.clearBalls();
  for (const ch of g.characters) ch.serveHold = null;
  g.match.state = 'rally';
  g.match.touches = [0, 0];
}

// Ball velocity that reaches `to` in T seconds under the game's ball gravity.
export function aim(from, to, T) {
  const a = g.ballAccel();
  return V((to.x - from.x) / T - 0.5 * a.x * T, (to.y - from.y) / T - 0.5 * a.y * T, (to.z - from.z) / T - 0.5 * a.z * T);
}

export const simT = () => status.simT;
export const head = ch => (ch.parts.head?.pos || ch.center).clone();
export const toward = (ch, p, speed = 1) => {
  const dx = p.x - ch.center.x, dz = p.z - ch.center.z, d = Math.hypot(dx, dz);
  if (d < 0.15) return { mx: 0, mz: 0 };
  const k = Math.min(1, d / 0.8) * speed;
  return { mx: (dx / d) * k, mz: (dz / d) * k };
};
// Keyframed values: path(t, [[t0, a], [t1, b], ...]) eases between Vector3s (or numbers).
export function path(t, keys) {
  if (t <= keys[0][0]) return keys[0][1].clone?.() ?? keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t0, a] = keys[i - 1], [t1, b] = keys[i];
    if (t <= t1) {
      const k = easeInOut((t - t0) / (t1 - t0));
      return a.clone ? a.clone().lerp(b, k) : lerp(a, b, k);
    }
  }
  const last = keys[keys.length - 1][1];
  return last.clone?.() ?? last;
}

export function place(id, x, z, facing = null) {
  const ch = byId(id);
  ch.reset(x, z);
  if (facing !== null) ch.facing = ch.facingTarget = facing;
  return ch;
}

// Scripted control: while a puppet function is set for a character, it replaces the AI's intent.
const puppets = new Map();
export const puppet = (id, fn) => { if (fn) puppets.set(byId(id), fn); else puppets.delete(byId(id)); };
const idle = () => ({ mx: 0, mz: 0, aimX: 0, aimZ: 0 });
export const intents = { idle };
if (!g.ai.__think) {
  g.ai.__think = g.ai.think.bind(g.ai);
  g.ai.think = (ch, dt) => { const p = puppets.get(ch); return p ? { ...idle(), ...p(ch, dt) } : g.ai.__think(ch, dt); };
}
// The game's Character class, for match().
if (!g.__Character) g.__Character = g.characters[0].constructor;

// Event log (sim + output time) so moments can be lined up with what actually happened.
const note = what => status.events.push({ what, simT: +status.simT.toFixed(3), outT: +(status.frame / (status.fps || 60)).toFixed(3) });
if (!g.__logged) {
  g.__logged = true;
  const C = g.__Character.prototype;
  const knock = C.knock;
  C.knock = function (...a) { note('knock ' + this.def.id); return knock.apply(this, a); };
  const land = C.land;
  C.land = function (speed) { if (speed > 4) note(`land ${this.def.id} ${speed.toFixed(1)} ${this.state}`); return land.call(this, speed); };
  const contact = g.hitting.contact.bind(g.hitting);
  g.hitting.contact = (ball, ch, hit, active) => { note(`contact ${ch.def.id} ${hit.name}${hit.isActive ? ' active' : ''}`); return contact(ball, ch, hit, active); };
}

// Fireworks are scheduled with setTimeout in the game; in a recording they must follow sim time.
const queued = [];
if (!g.__fireworks) {
  g.__fireworks = g.fireworks.bind(g);
  g.fireworks = (count = 5, spread = 0.6) => {
    for (let i = 0; i < count; i++) queued.push({ at: g.clock + i * spread * (0.6 + Math.random() * 0.8), pos: V(22 + Math.random() * 12, 0, -14 + Math.random() * 28) });
  };
}

// ── camera ──
// A shot's cam(c) returns { pos, look, fov, rate }; c = { simT, outT, dt }. The director smooths it
// (in output time, so the camera stays lively during slow-mo) and layers punches and shake on top.
const cam = g.renderer.camera;
const dir = { pos: V(), look: V(), fov: 50, first: true };
g.cameraRig.update = () => {}; // the recorder owns the camera while loaded

function frameCamera(shot, c, punch, shake) {
  const want = shot.cam(c);
  const rate = want.rate ?? 5;
  // snap: a hard cut to the new framing (no easing across the scene).
  if (dir.first || want.snap) { dir.pos.copy(want.pos); dir.look.copy(want.look); dir.fov = want.fov ?? 50; dir.first = false; }
  const k = 1 - Math.exp(-rate * c.dt), kl = 1 - Math.exp(-rate * 1.4 * c.dt);
  dir.pos.lerp(want.pos, k);
  dir.look.lerp(want.look, kl);
  dir.fov = lerp(dir.fov, want.fov ?? 50, 1 - Math.exp(-4 * c.dt));
  const pos = dir.pos.clone(), look = dir.look.clone();
  let fov = dir.fov;
  if (punch.k > 0 && punch.subject) {
    const s = punch.subject;
    look.lerp(s, punch.k * 0.85);
    pos.lerp(s, punch.k * (punch.dolly ?? 0.3));
    fov *= 1 - punch.k * (punch.zoom ?? 0.32);
  }
  // Game shake (trauma) plus our impact jolt.
  const o = g.juice.offset();
  const j = shake.amp * Math.exp(-shake.t * 9);
  pos.x += o.x * 0.3 + Math.sin(shake.t * 71) * j; pos.y += o.y * 0.6 + Math.sin(shake.t * 53 + 1) * j; pos.z += o.x * 0.6 + Math.sin(shake.t * 61 + 2) * j * 0.6;
  cam.position.copy(pos);
  cam.lookAt(look);
  cam.rotateZ(o.roll * 0.6 + Math.sin(shake.t * 47) * j * 0.04);
  cam.fov = fov; cam.updateProjectionMatrix();
}

// ── moments: speed ramp + zoom punch around an event (times in sim seconds) ──
// { at, lead = 0.05, hold = 0.45, scale = 0.2, subject: () => Vector3, zoom, dolly, inT = 0.12, outT = 0.35, jolt }
// Or { when: () => bool, hold }: starts the first frame the condition holds (hold counts from there).
function momentState(m, simT, outT) {
  if (!m.state) m.state = 'wait';
  if (m.state === 'wait' && (m.when ? m.when() : simT >= m.at - (m.lead ?? 0.05))) {
    m.state = 'in'; m.t0 = outT;
    if (m.when) { m.at = simT; m.lead = 0; }
  }
  if (m.state === 'in' && simT >= m.at + (m.hold ?? 0.45)) { m.state = 'out'; m.t1 = outT; }
  let k = 0;
  if (m.state === 'in') k = easeOut((outT - m.t0) / (m.inT ?? 0.12));
  if (m.state === 'out') { k = 1 - easeInOut((outT - m.t1) / (m.outT ?? 0.35)); if (k <= 0) m.state = 'done'; }
  return k;
}

// ── capture ──
const W = 1920, H = 1080;
function sizeCanvas(w, h) {
  const r = g.renderer;
  if (r.renderer.domElement.width === w && r.renderer.domElement.height === h && r.renderer.getPixelRatio() === 1) return;
  r.renderer.setPixelRatio(1); r.renderer.setSize(w, h, false);
  r.composer.setPixelRatio(1); r.composer.setSize(w, h);
  r.bloom.resolution.set(w / 2, h / 2);
  cam.aspect = w / h; cam.updateProjectionMatrix();
}

// Frames go up as JPEG data URLs (q 0.95). In the hidden preview pane, toBlob and big binary uploads wait
// for throttled compositor frames (~1 s each); a synchronous toDataURL right after the render does not.
let inflight = [];
async function send(name, i) {
  const url = g.renderer.canvas.toDataURL('image/jpeg', 0.95);
  inflight.push(fetch(`/__rec/frame?name=${name}&i=${i}`, { method: 'POST', body: url }));
  if (inflight.length >= 4) await inflight.shift();
}

// Run a shot. opts.record = false rehearses it (no frames sent); opts.stills = [outT, ...] grabs JPEG stills
// into .shots/<name>-<i>.jpg for review.
export const status = { frame: 0, of: 0, simT: 0, done: false, events: [] };
export async function take(shot, { record = true, stills = [], w = W, h = H, fps = 60 } = {}) {
  const name = shot.name;
  Object.assign(status, { frame: 0, of: Math.round(shot.seconds * fps), simT: 0, done: false, events: [], name, fps });
  const r = g.renderer;
  r.setTier(0, true);
  sizeCanvas(w, h);
  dir.first = true;
  puppets.clear();
  queued.length = 0;
  // Our own speed ramps replace the game's hitstop / slow-mo while recording.
  g.juice.hitstop = () => {}; g.juice.slowmo = () => {};
  g.juice.stop = 0; g.juice.slowT = 0;
  g.paused = false;
  const log = note;
  shot.setup?.({ log });
  const t0 = g.clock;
  const cues = (shot.cues || []).map(c => ({ ...c }));
  const moments = (shot.moments || []).map(m => ({ ...m }));
  const shake = { t: 9, amp: 0 };
  if (record) await fetch(`/__rec/start?name=${name}&w=${w}&h=${h}&fps=${fps}&fmt=jpeg`, { method: 'POST' });
  const stillsLeft = [...stills].sort((a, b) => a - b);
  let stillN = 0;
  const n = status.of;
  for (let i = 0; i < n; i++) {
    const simT = g.clock - t0, outT = i / fps;
    status.frame = i; status.simT = simT;
    for (const c of cues) if (!c.done && simT >= c.at) { c.done = true; c.do({ log, simT }); }
    shot.tick?.({ simT, outT });
    for (const q of queued.splice(0)) { if (q.at <= g.clock) g.fx.firework(q.pos); else queued.push(q); }
    // Speed = slowest active moment; punch = strongest.
    let speed = 1, punch = { k: 0 };
    for (const m of moments) {
      const k = momentState(m, simT, outT);
      if (m.state === 'in' && !m.jolted) { m.jolted = true; shake.t = 0; shake.amp = m.jolt ?? 0.06; log('moment@' + m.at); }
      speed = Math.min(speed, lerp(1, m.scale ?? 0.2, k));
      if (k > punch.k) punch = { k, subject: m.subject?.(), zoom: m.zoom, dolly: m.dolly };
    }
    if (shot.speed) speed *= shot.speed(simT, outT);
    shake.t += 1 / fps;
    g.cameraRig.update = (dt, game, juice) => frameCamera(shot, { simT, outT, dt: 1 / fps }, punch, shake);
    sizeCanvas(w, h);
    g.frame(g.last + speed * 1000 / fps + 1e-6, true);
    if (record) await send(name, i);
    while (stillsLeft.length && outT >= stillsLeft[0]) {
      stillsLeft.shift();
      const url = r.canvas.toDataURL('image/jpeg', 0.85);
      await fetch('/__shot?name=' + `${name}-${stillN++}`, { method: 'POST', body: url });
    }
  }
  await Promise.all(inflight); inflight = [];
  let result = 'rehearsed';
  if (record) result = await (await fetch(`/__rec/end?name=${name}`, { method: 'POST' })).text();
  puppets.clear();
  status.done = true;
  return { result, events: status.events, simT: +(g.clock - t0).toFixed(3) };
}

// Start a take without blocking the caller (javascript calls time out); poll R.status.
export function run(shot, opts) { status.done = false; status.error = null; take(shot, opts).then(r => { status.result = r; }).catch(e => { status.error = String(e.stack || e); status.done = true; }); return 'started'; }
