// Chaos events: every few points the beach gets weird for one rally.
import * as THREE from 'three';
import { MATCH, COURT } from '../core/config.js';
import { rand, pick, clamp } from '../core/math.js';
import { toon } from '../render/toon.js';

export const EVENTS = {
  'LOW GRAVITY': { icon: '🪐', sub: 'Floaty jumps. Floatier balls.' },
  'GIANT BALL': { icon: '🎈', sub: 'It\'s… bigger than you.' },
  'SLIPPERY SAND': { icon: '🧼', sub: 'Someone spilled the sunscreen.' },
  'SEA BREEZE': { icon: '🌬️', sub: 'Gusts push the ball around.' },
  'DOUBLE BALL': { icon: '⚽', sub: 'Two balls. First to land counts.' },
  'SWAYING NET': { icon: '🌊', sub: 'The net has its own plans.' },
  'COCONUT STORM': { icon: '🥥', sub: 'Watch your heads.' },
  'SEAGULL HEIST': { icon: '🐦', sub: 'A seagull wants the ball. Badly.' },
  'BOUNCY SAND': { icon: '🦘', sub: 'The whole beach is a trampoline.' },
};

export class Chaos {
  constructor(game) {
    this.game = game;
    this.active = null;
    this.forced = null;
    this.wind = new THREE.Vector3();
    this.windTarget = new THREE.Vector3();
    this.netX = 0;
    this.netY = 0;
    this.t = 0;
    this.lastEvent = null;
    this.enabled = true;
  }

  onRally(round) {
    this.end();
    const g = this.game;
    if (!this.enabled && !this.forced) return;
    if (this.forced || (round > 0 && round % MATCH.chaosEvery === 0)) {
      const options = Object.keys(EVENTS).filter(e => e !== this.lastEvent);
      this.start(this.forced || pick(options));
      this.forced = null;
    }
    void g;
  }

  start(name) {
    const g = this.game;
    this.active = name;
    this.lastEvent = name;
    this.t = 0;
    const e = EVENTS[name];
    g.ui.banner(`${e.icon} ${name}`, 'chaos', e.sub);
    g.ui.setEvent(name, e.icon);
    g.audio.chaos();
    g.juice.flash(0.2);
    if (name === 'LOW GRAVITY') g.physics.setGravityScale(0.45);
    if (name === 'GIANT BALL') for (const b of g.balls) b.setScale(2.1);
    if (name === 'SEA BREEZE') { this.windTarget.set(rand(-1, 1) * 1.5, 0, (Math.random() < 0.5 ? -1 : 1) * rand(2.2, 3.4)); }
    if (name === 'DOUBLE BALL') {
      const s = g.match.server;
      const b = g.spawnBall(-s.side * 3.5, 9, rand(-2, 2));
      b.hold(b.pos);
      b.mat.color.set('#ffd9f0');
    }
  }

  onServe() {
    if (this.active === 'SEAGULL HEIST') this.heist = { phase: 'wait', t: rand(1.2, 2.6) };
    // Second ball drops in on the receiving side a beat after the serve.
    if (this.active === 'DOUBLE BALL') {
      const b = this.game.balls[1];
      if (b) setTimeout(() => { if (b.alive && b.held) { b.release(); b.setVelocity(new THREE.Vector3(0, 2, 0)); } }, 700);
    }
  }

  end() {
    const g = this.game;
    if (!this.active) return;
    if (this.active === 'LOW GRAVITY') g.physics.setGravityScale(1);
    if (this.active === 'GIANT BALL') for (const b of g.balls) b.setScale(1);
    this.active = null;
    this.wind.set(0, 0, 0);
    this.netX = this.netY = 0;
    g.playground?.clearCoconuts();
    if (this.heist?.ball?.held) this.heist.ball.release();
    this.heist = null;
    if (this.gull) this.gull.visible = false;
    g.physics.setNetPose(0, 0);
    g.env.setNetOffset(0, 0);
    g.env.wind = 0;
    g.ui.setEvent(null);
  }

  // Per fixed step.
  step(dt) {
    const g = this.game;
    this.t += dt;
    if (this.active === 'SEA BREEZE') {
      if (Math.random() < dt * 0.4) this.windTarget.set(rand(-1.5, 1.5), 0, (Math.random() < 0.5 ? -1 : 1) * rand(2.2, 3.6));
      this.wind.lerp(this.windTarget, 1 - Math.exp(-1.5 * dt));
      const gust = 1 + Math.sin(this.t * 1.7) * 0.35;
      for (const b of g.balls) if (!b.held) b.rb.applyImpulse({ x: this.wind.x * gust * 0.3 * dt, y: 0, z: this.wind.z * gust * 0.3 * dt }, true);
      for (const c of g.characters) if (c.state === 'normal' || c.state === 'launched') {
        const v = c.rb.linvel();
        c.rb.setLinvel({ x: v.x + this.wind.x * 0.35 * dt, y: v.y, z: v.z + this.wind.z * 0.35 * dt }, true);
      }
      g.env.wind = this.wind.z * 0.15 * gust;
    }
    if (this.active === 'SWAYING NET') {
      this.netX = Math.sin(this.t * 0.75) * 1.5;
      this.netY = Math.sin(this.t * 1.3) * 0.45;
      g.physics.setNetPose(this.netX, this.netY);
      g.env.setNetOffset(this.netX, this.netY);
    }
    if (this.active === 'COCONUT STORM' && g.match.state === 'rally') {
      this.coconutTimer = (this.coconutTimer ?? 0.6) - dt;
      if (this.coconutTimer <= 0) { this.coconutTimer = rand(0.25, 0.55); g.playground.dropCoconut(rand(-COURT.halfLength, COURT.halfLength), rand(-COURT.halfWidth, COURT.halfWidth)); }
    }
    if (this.active === 'SEAGULL HEIST' && this.heist) this.stepHeist(dt);
    if (this.active === 'SLIPPERY SAND') {
      for (const c of g.characters) {
        // Hard turns on soap end badly.
        if (c.state === 'normal' && c.grounded && Math.abs(c.turnRate) > 9 && Math.hypot(c.vel.x, c.vel.z) > 5 && Math.random() < 0.02) {
          c.knock(new THREE.Vector3(c.vel.x * 0.4, 2, c.vel.z * 0.4), 9, 0.6);
          g.ui.callout(pick(['WHOOPS!', 'SLIP!', 'WHEEE!']), c.center, 'bad');
        }
      }
    }
  }

  buildGull() {
    const gull = new THREE.Group();
    const white = toon('#ffffff', { rim: 0.6 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), white); body.scale.set(1, 0.75, 1.9); gull.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), white); head.position.set(0, 0.3, 0.85); gull.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.4, 6), toon('#ffb347')); beak.position.set(0, 0.25, 1.2); beak.rotation.x = Math.PI / 2; gull.add(beak);
    for (const x of [-0.12, 0.12]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), toon('#1d1b22')); e.position.set(x, 0.4, 1.05); gull.add(e); }
    this.gullWings = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.set(side * 0.3, 0.15, 0); gull.add(pivot);
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.7), white); w.position.x = side * 0.9; pivot.add(w);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.065, 0.5), toon('#3a3a44')); tip.position.x = side * 1.7; pivot.add(tip);
      this.gullWings.push({ pivot, side });
    }
    gull.traverse(o => { if (o.isMesh) o.castShadow = true; });
    gull.visible = false;
    this.game.scene.add(gull);
    this.gull = gull;
  }

  stepHeist(dt) {
    const g = this.game, h = this.heist;
    if (!this.gull) this.buildGull();
    const gull = this.gull;
    h.t -= dt;
    const flap = (speed) => { for (const w of this.gullWings) w.pivot.rotation.z = w.side * Math.sin(g.clock * speed) * 0.7; };
    if (h.phase === 'wait') {
      const ball = g.balls.find(b => !b.held && b.alive && b.pos.y > 2.5);
      if (h.t <= 0 && ball && g.match.state === 'rally') {
        h.phase = 'swoop'; h.ball = ball;
        const a = rand(0, Math.PI * 2);
        gull.position.set(ball.pos.x + Math.cos(a) * 22, 13, ball.pos.z + Math.sin(a) * 22);
        gull.visible = true;
        g.ui.callout('SEAGULL!!', ball.pos, 'bad');
        g.audio.squeak(1.6);
      }
      return;
    }
    const ball = h.ball;
    if (!ball?.alive) { gull.visible = false; this.heist = null; return; }
    if (h.phase === 'swoop') {
      const to = ball.pos.clone().add(new THREE.Vector3(0, 0.6, 0));
      const d = to.clone().sub(gull.position);
      const step = Math.min(d.length(), 24 * dt);
      gull.position.addScaledVector(d.normalize(), step);
      gull.lookAt(to);
      flap(16);
      if (gull.position.distanceTo(to) < 0.9) {
        h.phase = 'carry'; h.t = 1.7;
        const side = Math.random() < 0.5 ? -1 : 1;
        h.target = new THREE.Vector3(side * rand(2, 7), 7.5, rand(-4, 4));
        g.ui.callout('HEY! GIVE IT BACK!', ball.pos, 'bad');
        g.venue?.gasp();
      }
    } else if (h.phase === 'carry') {
      const d = h.target.clone().sub(gull.position);
      gull.position.addScaledVector(d, Math.min(1, dt * 1.8));
      gull.lookAt(h.target.x, gull.position.y, h.target.z);
      gull.position.y += Math.sin(g.clock * 8) * 0.02;
      flap(11);
      ball.hold(gull.position.clone().add(new THREE.Vector3(0, -0.75, 0)));
      ball.pos.copy(gull.position).y -= 0.75;
      if (h.t <= 0) {
        ball.release();
        ball.setVelocity(new THREE.Vector3(rand(-1, 1), -1, rand(-1, 1)));
        ball.lastSide = 0;
        h.phase = 'leave'; h.t = 2;
        g.ui.callout('OOPS, DROPPED IT', ball.pos, 'good');
      }
    } else if (h.phase === 'leave') {
      gull.position.add(new THREE.Vector3(0, 6 * dt, 14 * dt));
      gull.lookAt(gull.position.x, gull.position.y + 0.3, gull.position.z + 1);
      flap(14);
      if (h.t <= 0) { gull.visible = false; this.heist = null; }
    }
  }

  // Per rendered frame (visual flourish only).
  visuals(dt) {
    const g = this.game;
    if (this.active === 'SEA BREEZE' && Math.random() < dt * 30) {
      const dir = this.wind.clone().normalize();
      g.fx.windStreak(new THREE.Vector3(rand(-12, 12), rand(0.5, 6), -Math.sign(dir.z || 1) * 9 + rand(-2, 2)), dir);
    }
    if (this.active === 'SLIPPERY SAND' && Math.random() < dt * 20) {
      const c = g.characters[Math.floor(Math.random() * g.characters.length)];
      if (c && c.grounded) g.fx.bubbles(c.feetPos().add(new THREE.Vector3(rand(-0.5, 0.5), 0.1, rand(-0.5, 0.5))));
    }
    if (this.active === 'LOW GRAVITY' && Math.random() < dt * 8) {
      g.fx.sparkleTrail(new THREE.Vector3(rand(-COURT.halfLength, COURT.halfLength), rand(1, 7), rand(-6, 6)), '#cfe8ff');
    }
  }

  get ballAccelScale() { return this.active === 'GIANT BALL' ? 0.8 : 1; }
}
