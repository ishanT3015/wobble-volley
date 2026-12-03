// Gameplay recorder: real matches with the game's own camera and HUD. The player's plush is driven by the AI
// (serves, passes, spikes, dives) plus the player-only moves — Power Dash (E) and the right-click buddy throw —
// so it looks like someone playing. Pass 1 (rehearse) plays everything without rendering and logs moves,
// funny moments and sounds; pass 2 replays the identical match (fresh ?debug&rec&seed=N load) and captures
// only the chosen windows at 1080p with the HUD painted in.
//   const P = await import('/tools/play.js?' + Date.now());  P.run({ ... });  poll P.status
const HUD = await import('/tools/hud.js?' + Date.now());
const g = window.__dbg.g;
const FPS = 60;

// ── timers follow sim time (the game uses setTimeout for fireworks, chaos and UI; real time would make a
// replay diverge) ──
const timers = [];
let timerId = 1;
if (!window.__realSetTimeout) {
  window.__realSetTimeout = window.setTimeout.bind(window);
  window.__realClearTimeout = window.clearTimeout.bind(window);
  window.setTimeout = (fn, ms = 0, ...a) => { const id = timerId++; timers.push({ id, at: g.clock + (ms || 0) / 1000, fn: () => fn(...a) }); return id; };
  window.clearTimeout = id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); };
}
const runTimers = () => {
  for (let i = 0; i < timers.length;) { if (timers[i].at <= g.clock) { const t = timers.splice(i, 1)[0]; try { t.fn(); } catch (e) { console.warn(e); } } else i++; }
};
// Yield without timers (hidden pages throttle setTimeout hard; message ports are not throttled).
const yieldNow = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

// ── log ──
export const status = { frame: 0, of: 0, done: false, error: null, events: [], audio: [], captured: 0 };
let frameNo = 0;
const ev = (type, data = {}) => status.events.push({ f: frameNo, t: +(frameNo / FPS).toFixed(3), type, ...data });
if (!g.__playLogged) {
  g.__playLogged = true;
  const ui = g.ui;
  const callout = ui.callout.bind(ui);
  ui.callout = (text, pos, kind) => { if (text) ev('callout', { text, kind }); return callout(text, pos, kind); };
  const banner = ui.banner.bind(ui);
  ui.banner = (title, kind, sub) => { ev('banner', { text: title, kind }); return banner(title, kind, sub); };
  const C = g.characters[0].constructor.prototype;
  const knock = C.knock;
  C.knock = function (...a) { ev('knock', { who: this.def.id, team: this.team, you: this.human }); return knock.apply(this, a); };
  const point = g.match.point.bind(g.match);
  g.match.point = (w, title, sub) => { ev('point', { winner: w, text: title, rally: g.match.rallyHits, score: [...g.match.scores] }); return point(w, title, sub); };
  for (const name of ['power', 'grab', 'launchCarried', 'pickUp', 'headBonk', 'groundPound']) {
    const fn = g.coop[name].bind(g.coop);
    g.coop[name] = (...a) => { const r = fn(...a); ev(name, { who: a[0]?.def?.id, you: !!a[0]?.human, dash: name === 'power' ? !!a[0]?.powerDash : undefined }); return r; };
  }
  // Every sound call (the game's audio is off in ?debug); rebuilt offline for the final mix.
  const a = g.audio;
  for (const name of ['bonk', 'squeak', 'whoosh', 'jump', 'thud', 'launch', 'call', 'whistle', 'cheer', 'ready', 'chaos', 'supernova', 'boom', 'boing', 'ribbit', 'whee', 'bubble', 'pop', 'firework', 'cue']) {
    const fn = a[name].bind(a);
    a[name] = (...args) => { status.audio.push([frameNo, name, ...args]); return fn(...args); };
  }
}

// ── the player ──
const you = () => g.characters.find(c => c.human);
let plan = { rallyId: -1, dashed: false, called: false, lastDash: -99, lastCall: -99, rallies: 0, taunted: -1 };
g.humanIntent = ch => {
  const it = g.ai.think(ch, 1 / FPS);
  const m = g.match, ball = g.balls.find(b => b.alive && !b.held);
  const rally = m.round;
  if (plan.rallyId !== rally) { plan.rallyId = rally; plan.dashed = false; plan.called = false; plan.rallies++; }
  if (m.state === 'rally' && ball) {
    const mates = g.teamOf(ch.team).filter(c => c !== ch);
    const nearest = Math.min(...mates.map(c => Math.hypot(c.center.x - ch.center.x, c.center.z - ch.center.z)));
    // Right-click: after we send it over, call the buddy — they carry you and throw you at the return.
    // (Only with nobody right next to you; otherwise right-click would pick *them* up instead.)
    if (!plan.called && ch.state === 'normal' && ch.grounded && !ch.carrying && nearest > 2.6 && mates.some(c => c.state === 'normal')
      && ball.lastTeam === ch.team && ball.pos.x > 1.5 && ball.vel.x > 0 && plan.rallies - plan.lastCall >= 1 && Math.random() < 0.7) {
      plan.called = true; plan.lastCall = plan.rallies; it.grab = true;
    }
    // Riding on the buddy's shoulders: get thrown when their return comes over (the game auto-throws only
    // when it has a clean solution; this throws anyway, which is either a flying header or a glorious miss).
    if (ch.state === 'held' && ch.carriedBy && ball.lastTeam === 1 - ch.team && ball.vel.x * ch.side > 0) {
      const p = g.predictBall(ball, 0.55);
      if ((p.x - g.netX()) * ch.side > 0.5 && p.y < 2.8 && !g.coop.canLaunchInto(ch.carriedBy, ball)) it.grab = true;
    }
    // E: Power Dash at an attack coming over, when it'd be a stretch on foot.
    if (!plan.dashed && ch.state === 'normal' && g.clock >= (ch.powerReadyAt || 0) && ball.lastTeam === 1 - ch.team
      && ball.vel.x < -2 && ball.pos.x > -1 && ball.pos.x < 4 && plan.rallies - plan.lastDash >= 2 && Math.random() < 0.08) {
      plan.dashed = true; plan.lastDash = plan.rallies; it.power = true;
    }
  }
  // A little dance after winning a point.
  if (m.state === 'point' && m.servingTeam === ch.team && plan.taunted !== m.round && ch.grounded) { plan.taunted = m.round; it.taunt = true; }
  return it;
};

function startMatch(o) {
  const c = g.ui.choices;
  c.character = g.roster.findIndex(d => d.id === (o.you || 'pip'));
  c.mode = o.mode || '2';
  c.difficulty = o.difficulty || 'normal';
  c.chaos = o.chaos === false ? 'off' : 'on';
  c.coop = 'off';
  c.theme = o.theme || 'sunset';
  g.startMatch();
  g.input.enabled = false;
  plan = { rallyId: -1, dashed: false, called: false, lastDash: -99, lastCall: -99, rallies: 0, taunted: -1 };
  ev('match', { mode: c.mode, cast: g.characters.map(ch => `${ch.def.id}/t${ch.team}${ch.human ? '*' : ''}`).join(' ') });
}

// ── capture ──
const W = 1920, H = 1080, K = W / 1536;
let comp = null, cctx = null;
function sizeCanvas() {
  const r = g.renderer;
  if (r.renderer.domElement.width === W && r.renderer.domElement.height === H && r.renderer.getPixelRatio() === 1) return;
  r.renderer.setPixelRatio(1); r.renderer.setSize(W, H, false);
  r.composer.setPixelRatio(1); r.composer.setSize(W, H);
  r.bloom.resolution.set(W / 2, H / 2);
  r.camera.aspect = W / H; r.camera.updateProjectionMatrix();
}
let inflight = [];
async function send(name, i) {
  cctx.drawImage(g.renderer.canvas, 0, 0, W, H);
  HUD.paint(cctx, g.renderer.canvas, K);
  const url = comp.toDataURL('image/jpeg', 0.95);
  inflight.push(fetch(`/__rec/frame?name=${name}&i=${i}`, { method: 'POST', body: url }));
  if (inflight.length >= 4) await inflight.shift();
  status.captured++;
}

// matches: [{ mode, you, ... }, ...] played back to back; stops after `frames` or when the last one is over.
// windows: [{ name, from, to }] in frames — captured (pass 2). still: [frame, ...] JPEG stills to .shots/.
// onStill(frame, { render, canvas, hud }): custom handling of still frames (e.g. one render per art style).
export async function run({ matches = [{ mode: '2' }], frames = 60 * 60 * 8, windows = [], stills = [], log = 'play.json', onStill = null } = {}) {
  try {
    HUD.prepare();
    window.__freeze = true;
    g.renderer.setTier(0, true);
    if (!comp) { comp = document.createElement('canvas'); comp.width = W; comp.height = H; cctx = comp.getContext('2d'); }
    const render = g.renderer.__render || (g.renderer.__render = g.renderer.render.bind(g.renderer));
    let capturing = false;
    g.renderer.render = () => { if (capturing) render(); };
    // One real render at full size before anything happens: the first render creates GPU-side objects
    // (shadow maps, targets) whose ids come from Math.random. Doing it in every pass keeps the random stream
    // — and so the whole match — identical between the rehearsal and the capture.
    sizeCanvas();
    render();
    // Our capture windows replace the HUD-blind hitstop? No: keep the game's own feel (hitstop/slow-mo) as is.
    Object.assign(status, { frame: 0, of: frames, done: false, error: null, events: [], audio: [], captured: 0 });
    frameNo = 0;
    const queue = [...matches];
    startMatch(queue.shift());
    let overAt = null, win = null, wi = 0;
    const wins = [...windows].sort((a, b) => a.from - b.from);
    const stillSet = new Set(stills);
    for (frameNo = 0; frameNo < frames; frameNo++) {
      status.frame = frameNo;
      if (g.match.state === 'over') {
        overAt ??= frameNo;
        if (frameNo - overAt > FPS * 3) {
          if (!queue.length) break;
          overAt = null; startMatch(queue.shift());
        }
      }
      while (wins[wi] && wins[wi].to <= frameNo) wi++;
      const w = wins[wi] && wins[wi].from <= frameNo ? wins[wi] : null;
      if (w !== win) {
        if (win) await fetch(`/__rec/end?name=${win.name}`, { method: 'POST' });
        win = w;
        if (win) { await Promise.all(inflight); inflight = []; await fetch(`/__rec/start?name=${win.name}&w=${W}&h=${H}&fps=${FPS}&fmt=jpeg`, { method: 'POST' }); }
      }
      capturing = !!win || stillSet.has(frameNo);
      if (capturing) sizeCanvas();
      runTimers();
      g.paused = false;
      g.frame(g.last + 1000 / FPS + 1e-6, true);
      if (win) await send(win.name, frameNo - win.from);
      if (stillSet.has(frameNo)) {
        if (onStill) await onStill(frameNo, { render, canvas: g.renderer.canvas, hud: ctx => HUD.paint(ctx, g.renderer.canvas, K) });
        else {
          cctx.drawImage(g.renderer.canvas, 0, 0, W, H); HUD.paint(cctx, g.renderer.canvas, K);
          await fetch(`/__shot?name=still_${frameNo}`, { method: 'POST', body: comp.toDataURL('image/jpeg', 0.85) });
        }
      }
      if (!win && frameNo % 240 === 0) await yieldNow();
    }
    await Promise.all(inflight); inflight = [];
    if (win) await fetch(`/__rec/end?name=${win.name}`, { method: 'POST' });
    await fetch(`/__save?name=${log}`, { method: 'POST', body: JSON.stringify({ frames: frameNo, events: status.events, audio: status.audio }) });
    g.renderer.render = render;
  } catch (e) { status.error = String(e.stack || e); }
  status.done = true;
}
export function start(opts) { status.done = false; run(opts); return 'started'; }
