// Every hit is a real move with a pose timeline and an "active window" where specific body parts strike.
// The ball only reacts to parts it physically touches; the move decides how the touch is interpreted.
import { bell, clamp, lerp, smoothstep } from '../core/math.js';

const mixPose = (pose, key, value, w) => { pose[key] = lerp(pose[key], value, w); };
const mixLimb = (limb, x, z, w) => { limb.x = lerp(limb.x, x, w); limb.z = lerp(limb.z, z, w); };
const envelope = (t, inT = 0.12, outT = 0.25) => Math.min(1, t / inT, (1 - t) / outT);

// side: -1 = left limb leads, 1 = right limb leads (picked from where the ball is).
export const MOVES = {
  bump: {
    label: 'BUMP!', dur: 0.46, active: [0.03, 0.32], parts: ['handL', 'handR', 'body'], shot: 'pass', power: 0.9, lunge: 4.5, moveFactor: 0.35,
    pose(p, t) {
      const w = envelope(t, 0.1, 0.3), pop = bell(t, 0.12, 0.6);
      mixPose(p, 'squash', 0.86 + pop * 0.2, w);
      mixPose(p, 'pitch', 0.18 - pop * 0.12, w);
      mixLimb(p.arms[0], -1.05 - pop * 0.5, 0.5, w);
      mixLimb(p.arms[1], -1.05 - pop * 0.5, -0.5, w);
      mixLimb(p.legs[0], -0.2, -0.15, w); mixLimb(p.legs[1], 0.15, 0.15, w);
      mixPose(p, 'headPitch', -0.15, w); mixPose(p, 'mouth', 0.6, w * pop);
    },
  },
  set: {
    label: 'SET!', dur: 0.48, active: [0.04, 0.34], parts: ['handL', 'handR', 'head'], shot: 'set', power: 0.9, lunge: 4, moveFactor: 0.3,
    pose(p, t) {
      const w = envelope(t, 0.1, 0.3), push = bell(t, 0.1, 0.65);
      mixPose(p, 'squash', 0.9 + push * 0.22, w);
      mixPose(p, 'pitch', -0.12, w);
      mixLimb(p.arms[0], -2.55 - push * 0.3, 0.28, w);
      mixLimb(p.arms[1], -2.55 - push * 0.3, -0.28, w);
      mixPose(p, 'headPitch', -0.4, w);
    },
  },
  header: {
    label: 'HEADER!', dur: 0.4, active: [0.05, 0.3], parts: ['head'], shot: 'pass', power: 1.0, lunge: 4.5, moveFactor: 0.4,
    pose(p, t) {
      const w = envelope(t, 0.08, 0.3), snap = bell(t, 0.1, 0.55), wind = bell(t, 0, 0.18);
      mixPose(p, 'pitch', -0.22 * wind + 0.32 * snap, w);
      mixPose(p, 'headPitch', -0.3 * wind + 0.5 * snap, w);
      mixPose(p, 'squash', 1 + snap * 0.12, w);
      mixLimb(p.arms[0], 0.5, -0.8, w); mixLimb(p.arms[1], 0.5, 0.8, w);
      mixPose(p, 'eyes', 0.3, w * snap);
    },
  },
  kick: {
    label: 'KICK!', dur: 0.5, active: [0.1, 0.34], parts: ['footL', 'footR'], shot: 'pass', power: 1.15, lunge: 4, moveFactor: 0.25,
    pose(p, t, ch, side) {
      const w = envelope(t, 0.08, 0.3), swing = smoothstep(0.05, 0.38, t), back = bell(t, 0, 0.2);
      const k = side > 0 ? 1 : 0;
      mixLimb(p.legs[k], 0.7 * back - 2.0 * swing * (1 - smoothstep(0.55, 1, t)), side * 0.12, w);
      mixLimb(p.legs[1 - k], 0.2, 0, w);
      mixPose(p, 'pitch', -0.32 * swing, w);
      mixPose(p, 'roll', -side * 0.18, w);
      mixPose(p, 'lift', 0.08 * swing, w);
      mixLimb(p.arms[0], 0.3, -1.1, w); mixLimb(p.arms[1], 0.3, 1.1, w);
      mixPose(p, 'mouth', 0.8, w * swing);
    },
  },
  butt: {
    label: 'BUTT BUMP!', dur: 0.52, active: [0.08, 0.36], parts: ['butt', 'body'], shot: 'pass', power: 0.95, lunge: 3.5, moveFactor: 0.3,
    pose(p, t) {
      const w = envelope(t, 0.1, 0.3), thrust = bell(t, 0.08, 0.55);
      mixPose(p, 'pitch', 0.25 + 0.35 * thrust, w);
      mixPose(p, 'lift', 0.1 * thrust, w);
      mixPose(p, 'squash', 0.9 + 0.15 * thrust, w);
      mixLimb(p.arms[0], -1.4, -0.4, w); mixLimb(p.arms[1], -1.4, 0.4, w);
      mixPose(p, 'headTwist', 0.6, w); mixPose(p, 'tailLift', -0.6 * thrust, w);
      mixPose(p, 'tongue', 0.7, w * thrust);
    },
  },
  spike: {
    label: 'SPIKE!', dur: 0.44, active: [0.04, 0.3], parts: ['handL', 'handR', 'head'], shot: 'attack', power: 1.35, lunge: 3, air: true, moveFactor: 0.6,
    pose(p, t, ch, side) {
      const w = envelope(t, 0.05, 0.3), swing = smoothstep(0.02, 0.3, t);
      const k = side > 0 ? 1 : 0, s = side > 0 ? -1 : 1;
      mixLimb(p.arms[k], lerp(-3.4, -0.4, swing), s * -0.25, w);
      mixLimb(p.arms[1 - k], lerp(-2.2, -0.6, swing), s * 0.5, w);
      mixPose(p, 'pitch', lerp(-0.4, 0.5, swing), w);
      mixPose(p, 'twist', side * lerp(-0.35, 0.3, swing), w);
      mixPose(p, 'squash', lerp(1.12, 0.9, swing), w);
      mixLimb(p.legs[0], lerp(0.5, -0.4, swing), 0, w); mixLimb(p.legs[1], lerp(0.3, -0.2, swing), 0, w);
      mixPose(p, 'mouth', 1, w); mixPose(p, 'headPitch', -0.25 * (1 - swing), w);
    },
  },
  bicycle: {
    label: 'BICYCLE KICK!', dur: 0.66, active: [0.14, 0.46], parts: ['footL', 'footR', 'body'], shot: 'attack', power: 1.5, lunge: 3, air: true, moveFactor: 0.5,
    pose(p, t, ch, side) {
      const w = envelope(t, 0.06, 0.2), flip = bell(t, 0, 1.05);
      mixPose(p, 'lift', 0.3 * flip, w);
      const scissor = smoothstep(0.15, 0.45, t);
      const k = side > 0 ? 1 : 0;
      mixLimb(p.legs[k], lerp(0.4, -2.6, scissor), 0, w);
      mixLimb(p.legs[1 - k], lerp(-1.6, 0.8, scissor), 0, w);
      mixLimb(p.arms[0], -1.6, -1.3, w); mixLimb(p.arms[1], -1.6, 1.3, w);
      mixPose(p, 'flail', 0.25, w); mixPose(p, 'mouth', 1, w);
    },
  },
  block: {
    label: 'BLOCK!', dur: 0.62, active: [0.02, 0.55], parts: ['handL', 'handR', 'head', 'body'], shot: 'block', power: 1.1, lunge: 0, air: true, moveFactor: 0.7,
    pose(p, t) {
      const w = envelope(t, 0.06, 0.25);
      mixLimb(p.arms[0], -2.95, 0.18, w); mixLimb(p.arms[1], -2.95, -0.18, w);
      mixPose(p, 'squash', 1.12, w); mixPose(p, 'headPitch', -0.15, w); mixPose(p, 'eyes', 0.5, w);
    },
  },
  serve: {
    label: 'SERVE!', dur: 0.46, active: [0.04, 0.32], parts: ['handL', 'handR', 'head'], shot: 'serve', power: 1.2, lunge: 0, moveFactor: 0,
    pose(p, t, ch, side) { MOVES.spike.pose(p, t, ch, side); },
  },
  swing: {
    label: '', dur: 0.36, active: [0.04, 0.24], parts: ['handL', 'handR', 'head'], shot: 'pass', power: 0.85, lunge: 2.5, moveFactor: 0.5,
    pose(p, t, ch, side) {
      const w = envelope(t, 0.06, 0.3), s = smoothstep(0.02, 0.3, t);
      const k = side > 0 ? 1 : 0;
      mixLimb(p.arms[k], lerp(-0.5, -2.2, s), side * -0.3, w);
      mixPose(p, 'twist', side * lerp(-0.25, 0.25, s), w);
      mixPose(p, 'flail', 0.15, w);
    },
  },
};

// Choose a move from where the ball will be relative to the body (local frame: x right, y up from feet, z forward).
export function chooseMove(local, airborne, launched) {
  const side = local.x < 0 ? -1 : 1;
  if (airborne || launched) {
    if (launched && local.z < 0.2 && local.y < 1.6) return { name: 'bicycle', side };
    if (local.z < -0.15 && local.y > 0.4) return { name: 'bicycle', side };
    if (local.y > 1.25) return { name: 'spike', side };
    return { name: local.y < 0.6 ? 'bicycle' : 'spike', side };
  }
  if (local.z < -0.25 && local.y < 1.5) return { name: 'butt', side };
  if (local.y > 2.15) return { name: 'set', side };
  if (local.y > 1.45) return { name: 'header', side };
  if (local.y > 0.65) return { name: 'bump', side };
  return { name: 'kick', side };
}

// Dances and reactions — the "entirely unnecessary" layer.
export function tauntPose(p, t, style) {
  const s = Math.sin(t * 9), c = Math.cos(t * 9);
  switch (style) {
    case 'spin': p.twist = t * 9; p.arms[0].z = -1.4; p.arms[1].z = 1.4; p.lift = Math.abs(s) * 0.15; break;
    case 'belly': p.arms[0].x = -0.6; p.arms[1].x = -0.6; p.arms[0].z = 0.9; p.arms[1].z = -0.9; p.squash = 1 + s * 0.12; p.roll = c * 0.1; break;
    case 'hop': p.lift = Math.abs(s) * 0.45; p.squash = 1 + c * 0.15; p.arms[0].x = p.arms[1].x = -2.8; break;
    case 'sneaky': p.squash = 0.84; p.pitch = 0.3; p.headTwist = s * 0.5; p.arms[0].x = p.arms[1].x = -1.3; p.legs[0].x = s * 0.5; p.legs[1].x = -s * 0.5; break;
    case 'flap': p.arms[0].z = -0.6 - Math.abs(Math.sin(t * 22)) * 1.1; p.arms[1].z = 0.6 + Math.abs(Math.sin(t * 22)) * 1.1; p.roll = s * 0.15; p.lift = Math.abs(s) * 0.1; break;
    case 'chomp': p.headPitch = Math.max(0, s) * 0.5 - 0.2; p.pitch = c * 0.1; p.arms[0].z = -0.5; p.arms[1].z = 0.5; p.mouth = Math.max(0, s); break;
    default: p.roll = s * 0.25; p.twist = c * 0.3; p.arms[0].z = -1.2 - s * 0.4; p.arms[1].z = 1.2 + s * 0.4; p.tailLift = 0.3; break;
  }
  p.wag = 0.6; p.wagSpeed = 14; p.mouth = Math.max(p.mouth, 0.5);
}

export function clampLocal(v) { return clamp(v, -3, 3); }
