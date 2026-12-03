// Signature moves — one per character, on the special button (E / middle click / RB).
// Each special can steer the body, override the pose, turn body parts into hitting surfaces and spray effects.
import * as THREE from 'three';
import { clamp, lerp, rand, pick, easeInOut, smoothstep } from '../core/math.js';

const ALL_PARTS = ['head', 'body', 'butt', 'handL', 'handR', 'footL', 'footR'];
const dirOf = (ch, intent) => {
  const l = Math.hypot(intent?.mx || 0, intent?.mz || 0);
  if (l > 0.25) return new THREE.Vector3(intent.mx / l, 0, intent.mz / l);
  return ch.forward(new THREE.Vector3());
};

// Push nearby characters away (belly bumps, tornado gusts, toboggan strikes).
function shove(ch, radius, power, label, teamToo = true) {
  const g = ch.game;
  let hit = false;
  for (const o of g.characters) {
    if (o === ch || o.carriedBy || o.state === 'ragdoll' || o === ch.carrying) continue;
    if (!teamToo && o.team === ch.team) continue;
    const d = Math.hypot(o.center.x - ch.center.x, o.center.z - ch.center.z);
    if (d > radius) continue;
    const push = new THREE.Vector3(o.center.x - ch.center.x, 0, o.center.z - ch.center.z).normalize().multiplyScalar(power * (1.2 - d / radius));
    push.y = power * 0.55;
    o.knock(push, 8, 0.7);
    hit = true;
  }
  if (hit && label) g.ui.callout(label, ch.center, 'bad');
  return hit;
}

export const SPECIALS = {
  pip: {
    name: 'TAIL TORNADO', icon: '🌪️', cooldown: 4, dur: 0.75,
    start(ch) {
      ch.spinFx = { axis: 'y', total: Math.PI * 6, t: 0, dur: this.dur };
      ch.rig.impulse('swing', 1.5);
      ch.game.audio.whoosh(1.6);
      shove(ch, 1.6, 4.5, 'WHIRL!', false);
    },
    step(ch, s, dt) {
      const v = ch.rb.linvel();
      if (!ch.grounded) ch.rb.setLinvel({ x: v.x, y: Math.max(v.y, 0.6), z: v.z }, true); // helicopter hover
      if (Math.random() < 0.7) {
        const a = rand(0, Math.PI * 2);
        ch.game.fx.puff(ch.feetPos().add(new THREE.Vector3(Math.cos(a) * 0.9, 0.3, Math.sin(a) * 0.9)), 1, 0.6);
      }
    },
    moveFactor: 0.75,
    parts: () => ({ parts: ALL_PARTS, shot: 'pass', power: 1.15, label: 'TAIL TORNADO!', timing: 0.8, reach: 0.5, quality: 0.9 }),
    pose(p, t) {
      p.arms[0].z = -1.5; p.arms[1].z = 1.5; p.arms[0].x = p.arms[1].x = -0.3;
      p.tailLift = 0.8; p.mouth = 1; p.eyes = 0.4; p.squash = 1.05;
    },
  },

  mochi: {
    name: 'BELLY BOUNCE', icon: '🫃', cooldown: 5, dur: 1.15,
    start(ch) {
      const g = ch.game;
      ch.rig.sp.belly.kick(0, 0.4, 1.7);
      ch.rig.sp.squash.kick(-3);
      g.fx.shockwave(ch.feetPos(), 2.4);
      g.fx.puff(ch.feetPos(), 14, 1.2);
      g.audio.boing();
      g.juice.shake(0.18);
      shove(ch, 2.3, 6.5, 'BELLY BUMP!');
    },
    step(ch, s) {
      // The belly keeps wobbling while it's "inflated".
      if (s.t % 0.25 < 1 / 60) ch.rig.sp.belly.kick(0, 0, 0.7);
    },
    moveFactor: 0.4,
    parts: () => ({ parts: ['body', 'butt', 'head'], shot: 'pass', power: 1.25, label: 'BELLY TRAMPOLINE!', timing: 0.85, reach: 0.55, apex: 8.2, quality: 0.85 }),
    pose(p, t) {
      p.squash = 0.84; p.pitch = -0.28; p.arms[0].z = -1.1; p.arms[1].z = 1.1; p.arms[0].x = p.arms[1].x = 0.35;
      p.legs[0].z = -0.25; p.legs[1].z = 0.25; p.mouth = 0.8; p.headPitch = -0.3;
    },
  },

  skip: {
    name: 'FROG LEAP', icon: '🐸', cooldown: 4, dur: 0.9,
    start(ch, intent) {
      const g = ch.game;
      const v = ch.rb.linvel();
      const d = dirOf(ch, intent);
      const vy = ch.grounded ? 15.5 : 11.5;
      ch.rb.setLinvel({ x: v.x * 0.5 + d.x * 3, y: vy, z: v.z * 0.5 + d.z * 3 }, true);
      ch.grounded = false;
      ch.leapBoost = true;
      ch.spinFx = { axis: 'x', total: Math.PI * 2, t: 0, dur: 0.75 };
      ch.rig.impulse('launch', 1.4);
      g.fx.shockwave(ch.feetPos(), 1.8);
      g.fx.puff(ch.feetPos(), 16, 1.4);
      g.audio.ribbit();
      g.ui.callout('BOING!', ch.center, 'good');
    },
    step() {},
    moveFactor: 1,
    parts: () => null,
    pose(p) { p.legs[0].x = 0.6; p.legs[1].x = 0.6; p.arms[0].x = p.arms[1].x = -2.6; p.squash = 1.25; p.mouth = 1; },
  },

  miso: {
    name: 'SNEAKY DASH', icon: '💨', cooldown: 3.2, dur: 0.3,
    start(ch, intent) {
      const d = dirOf(ch, intent);
      ch.facing = ch.facingTarget = Math.atan2(d.x, d.z);
      ch.dashDir = d;
      ch.game.audio.whoosh(1.8);
      ch.game.fx.puff(ch.feetPos(), 10, 0.9);
    },
    step(ch, s) {
      const v = ch.rb.linvel();
      ch.rb.setLinvel({ x: ch.dashDir.x * 17, y: Math.min(v.y, 2), z: ch.dashDir.z * 17 }, true);
      ch.game.fx.ghost(ch.center.clone(), ch.color);
    },
    end(ch) { const v = ch.rb.linvel(); ch.rb.setLinvel({ x: v.x * 0.3, y: v.y, z: v.z * 0.3 }, true); },
    blocksMove: true,
    parts: () => ({ parts: ALL_PARTS, shot: 'pass', power: 1, label: 'SNEAKY STEAL!', timing: 0.8, reach: 0.5, quality: 0.9 }),
    pose(p) { p.pitch = 0.55; p.arms[0].x = p.arms[1].x = 1.2; p.legs[0].x = -0.8; p.legs[1].x = 0.8; p.squash = 0.9; p.eyes = 0.35; p.tailLift = 0.5; },
  },

  nori: {
    name: 'TOBOGGAN', icon: '🐧', cooldown: 4.5, dur: 1.6,
    start(ch, intent) {
      const d = dirOf(ch, intent);
      ch.facing = ch.facingTarget = Math.atan2(d.x, d.z);
      const v = ch.rb.linvel();
      ch.rb.setLinvel({ x: d.x * 13, y: Math.max(v.y, 2.5), z: d.z * 13 }, true);
      ch.slamming = true;
      ch.game.audio.whee();
      ch.game.fx.puff(ch.feetPos(), 12, 1);
    },
    step(ch, s, dt, intent) {
      // Steer the slide; it slowly runs out of steam.
      const il = Math.hypot(intent.mx, intent.mz);
      if (il > 0.2) ch.facingTarget = Math.atan2(intent.mx, intent.mz);
      ch.turn(dt, 3.2);
      const f = ch.forward(new THREE.Vector3());
      const sp = lerp(13, 6, s.t / this.dur);
      const v = ch.rb.linvel();
      ch.rb.setLinvel({ x: f.x * sp, y: v.y, z: f.z * sp }, true);
      if (ch.grounded && Math.random() < 0.8) ch.game.fx.sparkleTrail(ch.feetPos().add(new THREE.Vector3(rand(-0.3, 0.3), 0.1, rand(-0.3, 0.3))), '#bff4ff');
    },
    end(ch) { ch.slamming = false; },
    blocksMove: true,
    parts: () => ({ parts: ['body', 'head', 'handL', 'handR'], shot: 'dig', power: 1.05, label: 'TOBOGGAN SAVE!', timing: 0.8, reach: 0.45, quality: 0.85 }),
    pose(p) {
      p.pitch = 1.38; p.lift = -0.45; p.arms[0].x = p.arms[1].x = 0.35; p.arms[0].z = -0.3; p.arms[1].z = 0.3;
      p.legs[0].x = p.legs[1].x = 0.5; p.headPitch = -0.6; p.mouth = 1; p.eyes = 0.6;
    },
  },

  reef: {
    name: 'TORPEDO SPIN', icon: '🦈', cooldown: 4.5, dur: 0.8,
    start(ch, intent) {
      const g = ch.game;
      const v = ch.rb.linvel();
      if (ch.grounded) {
        const d = dirOf(ch, intent);
        ch.rb.setLinvel({ x: d.x * 5, y: 11, z: d.z * 5 }, true);
        ch.grounded = false;
      } else {
        ch.rb.setLinvel({ x: v.x, y: Math.max(v.y, 4), z: v.z }, true);
      }
      ch.spinFx = { axis: 'z', total: Math.PI * 6, t: 0, dur: this.dur };
      ch.slamming = true;
      ch.rig.impulse('launch', 1.2);
      g.audio.whoosh(2);
      g.ui.callout('TORPEDO!', ch.center, 'big');
    },
    step(ch) { if (Math.random() < 0.8) ch.game.fx.sparkleTrail(ch.center.clone(), '#ffb070'); },
    end(ch) { ch.slamming = false; },
    moveFactor: 0.8,
    parts: () => ({ parts: ALL_PARTS, shot: 'attack', power: 1.7, label: 'TORPEDO SPIKE!', timing: 0.85, reach: 0.5, quality: 0.9, hot: true }),
    pose(p) { p.arms[0].x = p.arms[1].x = -3.0; p.arms[0].z = 0.2; p.arms[1].z = -0.2; p.legs[0].x = p.legs[1].x = 0.1; p.squash = 1.2; p.mouth = 1; },
  },

  sprig: {
    name: 'BUBBLE FLOAT', icon: '🫧', cooldown: 6, dur: 2.6,
    start(ch) {
      const g = ch.game;
      const v = ch.rb.linvel();
      ch.rb.setLinvel({ x: v.x, y: Math.max(v.y, 6.5), z: v.z }, true);
      ch.rb.setGravityScale(0.16, true);
      ch.grounded = false;
      ch.rig.showBubble(true);
      g.audio.bubble();
    },
    step(ch, s, dt, intent) {
      // Drift where you steer.
      const v = ch.rb.linvel();
      ch.rb.setLinvel({ x: lerp(v.x, intent.mx * 5, 1 - Math.exp(-3 * dt)), y: Math.max(v.y, -2), z: lerp(v.z, intent.mz * 5, 1 - Math.exp(-3 * dt)) }, true);
      if (Math.random() < 0.2) ch.game.fx.bubbles(ch.center.clone().add(new THREE.Vector3(rand(-0.8, 0.8), rand(-0.5, 1), rand(-0.8, 0.8))));
    },
    end(ch) {
      ch.rb.setGravityScale(1, true);
      ch.rig.showBubble(false);
      ch.game.fx.puff(ch.center.clone(), 10, 0.8);
      ch.game.audio.pop();
    },
    blocksMove: true,
    parts: () => ({ parts: ALL_PARTS, shot: 'pass', power: 1, label: 'BUBBLE BOOP!', timing: 1, reach: 0.4, quality: 1 }),
    pose(p, t) { p.arms[0].z = -0.9 - Math.sin(t * 6) * 0.3; p.arms[1].z = 0.9 + Math.sin(t * 6) * 0.3; p.legs[0].x = Math.sin(t * 5) * 0.4; p.legs[1].x = -Math.sin(t * 5) * 0.4; p.mouth = 0.6; p.wag = 0.5; p.wagSpeed = 6; },
  },
};

export function specialFor(id) { return SPECIALS[id] || SPECIALS.pip; }

// Spin helper: angle along a spin effect, eased.
export function spinAngle(fx) {
  if (!fx) return 0;
  return fx.total * easeInOut(clamp(fx.t / fx.dur, 0, 1));
}

export { smoothstep };
