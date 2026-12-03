// The conductor: owns every system, runs the fixed-step simulation and the render loop.
import * as THREE from 'three';
import { BALL, TEAM_INFO, COURT, COURT_SIZES } from '../core/config.js';
import { clamp, rand } from '../core/math.js';
import { Input } from '../core/input.js';
import { Environment, groundHeight } from '../world/environment.js';
import { SandMarks } from '../fx/sandmarks.js';
import { Venue } from '../world/venue.js';
import { Playground } from '../world/playground.js';
import { mergeStatic } from '../render/optimize.js';
import { Character } from '../entities/character.js';
import { Ball } from '../entities/ball.js';
import { Effects } from '../fx/effects.js';
import { Juice } from '../fx/juice.js';
import { CameraRig } from '../fx/camera.js';
import { Audio } from '../audio/audio.js';
import { UI } from '../ui/ui.js';
import { Match } from './match.js';
import { Hitting } from './hitting.js';
import { AI } from './ai.js';
import { Coop } from './coop.js';
import { Chaos } from './chaos.js';
import { Clash } from './clash.js';
import { predict, timeToHeight } from './shots.js';

const FIXED = 1 / 60;
const $ = id => document.getElementById(id);

class Stats {
  constructor() { this.map = new Map(); }
  reset() { this.map.clear(); }
  bump(ch, key, n = 1) {
    if (!ch || !ch.human) return;
    const s = this.map.get(ch) || {};
    s[key] = (s[key] || 0) + n;
    this.map.set(ch, s);
  }
  get(ch) { return this.map.get(ch); }
}

export class Game {
  constructor(renderer, physics, roster) {
    this.renderer = renderer;
    this.scene = renderer.scene;
    this.physics = physics;
    this.roster = roster;
    this.clock = 0;
    this.characters = [];
    this.balls = [];
    this.mode = 'menu';
    this.paused = false;
    this.acc = 0;
    this.last = performance.now();
    this.time = 0;
    this.stats = new Stats();

    this.env = new Environment(this.scene);
    this.venue = new Venue(this.scene, this.env);
    renderer.paint.sunDir = this.env.skyUniforms.uSun.value;
    mergeStatic(this.scene, this.scene);
    this.fx = new Effects(this.scene);
    this.marks = new SandMarks(renderer.renderer);
    this.fx.onBurst = () => this.audio.firework();
    this.playground = new Playground(this);
    this.applyTheme('sunset');
    this.juice = new Juice();
    this.cameraRig = new CameraRig(renderer.camera);
    this.audio = new Audio();
    this.input = new Input($('game'));
    this.ui = new UI(this);
    this.match = new Match(this);
    this.hitting = new Hitting(this);
    this.clash = new Clash(this);
    this.ai = new AI(this);
    this.coop = new Coop(this);
    this.chaos = new Chaos(this);
    this._accel = new THREE.Vector3();

    this.input.on('pause', () => this.togglePause());
    // F toggles a small frame-rate readout (with the quality step the game settled on).
    this.fpsEl = document.createElement('div');
    this.fpsEl.className = 'fps hidden';
    document.body.appendChild(this.fpsEl);
    addEventListener('keydown', e => { if (e.code === 'KeyF' && !e.repeat) this.fpsEl.classList.toggle('hidden'); });
    const autoPause = () => { if (this.mode === 'play' && !this.paused && !window.__noAutoPause) this.togglePause(true); };
    addEventListener('blur', autoPause);
    document.addEventListener('visibilitychange', () => { if (document.hidden) autoPause(); });
    this.wireUI();
    this.startDemo();
    this.cameraRig.snap();
  }

  // ───────────── setup ─────────────
  wireUI() {
    const ui = this.ui, a = this.audio;
    ui.buildRoster(this.roster);
    ui.wireSegments();
    const click = (id, fn) => $(id).addEventListener('click', () => { a.start(); fn(); });
    click('startBtn', () => this.startMatch());
    click('helpBtn', () => { if (this.mode === 'play' && !this.paused) this.togglePause(true, true); ui.show('help'); });
    click('pauseBtn', () => this.togglePause());
    click('resumeBtn', () => this.togglePause(false));
    click('restartBtn', () => { ui.hide('pause'); this.paused = false; this.startMatch(); });
    click('quitBtn', () => { ui.hide('pause'); this.paused = false; this.toMenu(); });
    click('againBtn', () => { ui.hide('results'); this.startMatch(); });
    click('menuBtn', () => { ui.hide('results'); this.toMenu(true); });
    click('muteBtn', () => { $('muteBtn').textContent = a.toggleMute() ? '✕' : '♪'; });
    document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => {
      const wrap = b.closest('.screen');
      wrap.classList.add('hidden');
      if (wrap.id === 'help' && this.mode === 'play' && this.paused && this.helpPaused) { this.helpPaused = false; this.togglePause(false); }
    }));
    // Sound and music sliders exist in the menu and in the pause screen; both drive the same setting.
    const slider = (ids, fn) => ids.forEach(id => $(id).addEventListener('input', e => {
      a.start(); fn(e.target.value / 100);
      ids.forEach(o => { if (o !== id) $(o).value = e.target.value; });
    }));
    slider(['vol', 'menuVol'], v => a.setVolume(v));
    slider(['mus', 'menuMus'], v => a.setMusic(v));
    // Menu tabs (click, or Q / E), Enter to start, ← → to pick a plush.
    const tabs = [...document.querySelectorAll('#menuTabs button')];
    this.setTab = name => {
      tabs.forEach(t => t.classList.toggle('on', t.dataset.tab === name));
      document.querySelectorAll('#menuPanel .pane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== name));
      $('charInfo').classList.toggle('hidden', name !== 'play');
      this.menuTab = name;
    };
    tabs.forEach(t => t.addEventListener('click', () => { a.start(); this.setTab(t.dataset.tab); }));
    addEventListener('keydown', e => {
      if (e.code === 'Enter' && !e.repeat && !$('results').classList.contains('hidden') && e.target.tagName !== 'BUTTON') { a.start(); this.ui.hide('results'); this.startMatch(); return; }
      if ($('menu').classList.contains('hidden') || e.repeat || e.target.closest?.('input')) return;
      const i = tabs.findIndex(t => t.classList.contains('on'));
      if (e.code === 'KeyQ') this.setTab(tabs[(i + tabs.length - 1) % tabs.length].dataset.tab);
      else if (e.code === 'KeyE') this.setTab(tabs[(i + 1) % tabs.length].dataset.tab);
      else if (e.code === 'Enter' && this.menuTab !== 'settings' && e.target.tagName !== 'BUTTON') { a.start(); this.startMatch(); }
      else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && this.menuTab === 'play') {
        const n = this.roster.length, d = e.code === 'ArrowLeft' ? -1 : 1;
        ui.selectCharacter((ui.choices.character + d + n) % n);
      }
    });
    // First interaction anywhere wakes the audio.
    addEventListener('pointerdown', () => a.start(), { once: true });
    addEventListener('keydown', () => a.start(), { once: true });
  }

  clearTeams() {
    for (const c of this.characters) c.dispose();
    this.characters = [];
    this.clearBalls();
  }

  buildTeams(selected, n, humans) {
    this.clearTeams();
    const others = this.roster.map((_, i) => i).filter(i => i !== selected).sort(() => Math.random() - 0.5);
    const pickDef = () => this.roster[others.shift() ?? Math.floor(Math.random() * this.roster.length)];
    for (let team = 0; team < 2; team++) {
      for (let slot = 0; slot < n; slot++) {
        const isHuman = team === 0 && slot < humans;
        const def = team === 0 && slot === 0 && humans > 0 ? this.roster[selected] : pickDef();
        const ch = new Character(this, def, team, slot, { human: isHuman, padIndex: isHuman ? slot : -1 });
        this.characters.push(ch);
      }
    }
  }

  startDemo() {
    this.mode = 'menu';
    this.demo = true;
    this.audio.setSfxScale(0);
    this.ai.setDifficulty('normal');
    this.chaos.enabled = false;
    this.setCourt(2);
    this.buildTeams(Math.floor(Math.random() * this.roster.length), 2, 0);
    this.match.begin('2');
    this.cameraRig.mode = 'menu';
  }

  // 2v2 plays on 16×10, 3v3 on a bigger 18×12: resize the rules, the lines and the net.
  setCourt(n) {
    const size = COURT_SIZES[n] || COURT_SIZES[2];
    if (size.halfLength === COURT.halfLength && size.halfWidth === COURT.halfWidth) return;
    Object.assign(COURT, size);
    this.env.applyCourt();
    this.physics.setCourt();
  }

  startMatch() {
    const c = this.ui.choices;
    this.ui.hide('menu'); this.ui.hide('results');
    this.demo = false;
    this.audio.setSfxScale(1);
    this.mode = 'play';
    this.paused = false;
    this.stats.reset();
    this.marks.clear();
    this.clash.reset();
    this.input.coop = c.coop === 'on';
    this.input.enabled = true;
    this.input.clear();
    this.ai.setDifficulty(c.difficulty);
    this.chaos.enabled = c.chaos === 'on';
    this.applyTheme(c.theme || 'sunset');
    const n = c.mode === '3' ? 3 : 2;
    this.setCourt(n);
    this.buildTeams(c.character, n, this.input.coop ? 2 : 1);
    this.warmShaders();
    this.ui.startMatch(this.characters[0], c.mode);
    this.match.begin(c.mode);
    this.cameraRig.mode = 'play';
    this.cameraRig.snap();
    $('game').focus();
  }

  // Compile every material the match can show (including hidden effects like the bubble) up front, so
  // nothing stalls the first time it appears.
  warmShaders() {
    const hidden = this.characters.map(c => c.rig.bubble).filter(Boolean);
    hidden.forEach(b => { b.visible = true; });
    this.renderer.renderer.compile(this.scene, this.renderer.camera);
    // One throwaway render uploads the new characters' meshes and fur to the GPU now (during the
    // menu click) instead of in the first frames of the serve.
    this.renderer.render();
    hidden.forEach(b => { b.visible = false; });
  }

  toMenu(toSetup = false) {
    this.ui.hide('hud');
    this.ui.clearLabels();
    this.input.enabled = false;
    this.chaos.end();
    this.startDemo();
    this.setTab('play');
    this.ui.show('menu');
  }

  togglePause(force, fromHelp = false) {
    if (this.mode !== 'play' || this.match.state === 'over') return;
    const want = force ?? !this.paused;
    if (want === this.paused) return;
    this.paused = want;
    this.helpPaused = fromHelp;
    if (want) { if (!fromHelp) this.ui.show('pause'); this.input.clear(); }
    else { this.ui.hide('pause'); this.ui.hide('help'); $('game').focus(); }
  }

  showResults() {
    setTimeout(() => {
      if (this.mode !== 'play') return;
      this.ui.results(this.match.scores, this.stats, this.characters.find(c => c.human));
    }, 1800);
  }

  applyTheme(name) {
    const post = this.env.setTheme(name);
    this.venue.setTheme(name === 'night');
    const r = this.renderer;
    r.bloom.strength = post.bloom;
    r.bloom.threshold = post.threshold;
    r.grade.uniforms.uWarmth.value = post.warmth;
    r.grade.uniforms.uSaturation.value = post.saturation;
    r.grade.uniforms.uVignette.value = post.vignette;
    this.theme = name;
  }

  // Celebrations in the sky.
  fireworks(count = 5, spread = 0.6) {
    for (let i = 0; i < count; i++) {
      setTimeout(() => this.fx.firework(new THREE.Vector3(rand(22, 34), 0, rand(-14, 14))), i * spread * 1000 * rand(0.6, 1.4));
    }
  }

  // ───────────── helpers used by the systems ─────────────
  teamOf(t) { return this.characters.filter(c => c.team === t); }
  netX() { return this.chaos.netX; }

  spawnBall(x, y, z) {
    const b = new Ball(this, x, y, z);
    if (this.chaos.active === 'GIANT BALL') b.setScale(2.1);
    this.balls.push(b);
    return b;
  }

  clearBalls() { for (const b of this.balls) b.dispose(); this.balls = []; }

  nearestBall(pos) {
    let best = null, bd = Infinity;
    for (const b of this.balls) { if (!b.alive) continue; const d = b.pos.distanceToSquared(pos); if (d < bd) { bd = d; best = b; } }
    return best;
  }

  ballAccel() {
    const w = this.chaos.wind;
    return this._accel.set(w.x, this.physics.world.gravity.y * BALL.gravityScale, w.z);
  }

  predictBall(ball, t, out = new THREE.Vector3()) {
    if (ball.held) return out.copy(ball.pos);
    return predict(ball.pos, ball.vel, this.ballAccel(), t, out);
  }

  ballComingOver(ball, team) {
    const s = TEAM_INFO[team].side;
    return (ball.pos.x - this.netX()) * s < 0 && ball.vel.x * s > 0;
  }

  // ───────────── input → intent ─────────────
  humanIntent(ch) {
    const pad = this.input.pads[ch.padIndex] || this.input.pads[0];
    const cam = this.renderer.camera;
    const f = new THREE.Vector3();
    cam.getWorldDirection(f);
    f.y = 0;
    if (f.lengthSq() < 1e-4) f.set(1, 0, 0);
    f.normalize();
    const rx = -f.z, rz = f.x;
    const mx = rx * pad.move.x + f.x * pad.move.y;
    const mz = rz * pad.move.x + f.z * pad.move.y;
    const touches = this.match.touches[ch.team];
    return {
      mx, mz,
      jump: pad.pressed.jump, jumpHeld: pad.held.jump,
      hit: pad.pressed.hit, hitHeld: pad.held.hit, dive: pad.pressed.dive, grab: pad.pressed.grab, power: pad.pressed.power, taunt: pad.pressed.taunt,
      aimX: mx, aimZ: mz,
      attack: pad.move.y > 0.6 && touches >= 1,
    };
  }

  // ───────────── simulation ─────────────
  step(dt) {
    this.clock += dt;
    const intents = new Map();
    this.ai.coordinate();
    for (const ch of this.characters) {
      const intent = ch.human && !this.demo ? this.humanIntent(ch) : this.ai.think(ch, dt);
      intents.set(ch, intent);
    }
    for (const ch of this.characters) {
      const intent = intents.get(ch);
      if (intent.grab && (ch.controllable || ch.carrying)) this.coop.grab(ch);
      // E during an enemy Supernova (with our meter full) answers it with a CLASH instead of a Power Dash.
      if (intent.power && ch.human && this.clash.tryAnswer(ch)) intent.power = false;
      if (intent.power) this.coop.power(ch);
      ch.preStep(dt, intent);
    }
    this.coop.update(dt, intents);
    this.clash.step(dt, intents);
    this.chaos.step(dt);
    if (this.match.state === 'rally') {
      this.coop.aiTeamMove(1);
      if (!this.characters.some(c => c.human && c.team === 0)) this.coop.aiTeamMove(0);
    }
    for (const b of this.balls) b.preStep();
    this.physics.step();
    for (const ch of this.characters) ch.postStep(dt);
    for (const b of this.balls) b.postStep();
    this.playground.step(dt);
    if (this.match.state === 'rally' || this.match.state === 'serve') for (const b of this.balls) this.hitting.resolve(b);
    this.match.update(dt);
    // Keep held serve balls glued and dead balls gone.
    this.balls = this.balls.filter(b => b.alive);
  }

  frame(now, forced = false) {
    if (window.__freeze && !forced) return;
    const realDt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = Math.max(this.last, now);
    this.time += realDt;
    this.input.poll();
    let scale = this.juice.update(realDt);
    if (this.paused) scale = 0;
    const dt = realDt * scale;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= FIXED && steps < 4) {
      this.step(FIXED);
      this.acc -= FIXED;
      if (steps === 0) this.input.consumeEdges();
      steps++;
    }
    if (steps >= 4) this.acc = 0;
    const alpha = clamp(this.acc / FIXED, 0, 1);

    for (const ch of this.characters) ch.updateVisual(dt, alpha);
    for (const b of this.balls) b.updateVisual(dt, alpha, this.renderer.camera);
    this.updateMarkers();
    this.env.update(realDt, this.time);
    this.venue.update(realDt, this.time, this, this.fx);
    this.playground.update(dt, alpha, this.time);
    this.fx.update(dt);
    if (dt > 0) this.marks.track(this.characters, groundHeight);
    this.marks.update(dt);
    this.chaos.visuals(dt);
    this.cameraRig.update(realDt, this, this.juice);
    this.renderer.grade.uniforms.uFlash.value = this.juice.flashV;
    this.renderer.paint.time = this.time;
    if (!forced) { this.renderer.adapt(realDt); this.updateFps(realDt); }
    if (this.mode === 'play') { this.ui.updateLabels(); this.ui.updateSpecial(this.characters.find(c => c.human)); }
    this.audio.intensity = this.match.state === 'rally' ? 1 : 0;
    this.audio.musicTick();
    this.renderer.render();
  }

  updateFps(dt) {
    this.fpsT = (this.fpsT || 0) + dt; this.fpsN = (this.fpsN || 0) + 1;
    if (this.fpsT < 0.5) return;
    if (!this.fpsEl.classList.contains('hidden')) {
      this.fpsEl.textContent = `${Math.round(this.fpsN / this.fpsT)} fps · quality ${5 - this.renderer.tier}/5`;
    }
    this.fpsT = 0; this.fpsN = 0;
  }

  updateMarkers() {
    const show = !this.demo && (this.match.state === 'rally');
    const humans = this.characters.filter(c => c.human);
    let markerPos = null, color = '#ffffff', spikePos = null;
    if (show && humans.length) {
      const team = humans[0].team;
      const ball = this.ai.threatBall(team) || this.nearestBall(humans[0].center);
      if (ball && !ball.held) {
        const acc = this.ballAccel();
        const t = timeToHeight(ball.pos, ball.vel, acc.y, ball.radius);
        if (t !== null) {
          markerPos = predict(ball.pos, ball.vel, acc, t, new THREE.Vector3());
          const ours = Math.sign(markerPos.x - this.netX()) === humans[0].side;
          color = ours ? '#ffffff' : '#7fe0e6';
        }
        if (ball.intent?.kind === 'set' && ball.intent.recipient?.human) spikePos = ball.intent.target;
      }
    }
    this.fx.showMarker(markerPos, color, 0.92 + Math.sin(this.time * 8) * 0.08);
    this.fx.showSpikeMarker(spikePos, this.time);
  }

  run() {
    const loop = now => { this.frame(now); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
}
