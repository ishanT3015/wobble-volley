// Ball trajectory maths: prediction, arc solving with net clearance, and where a shot should go.
import * as THREE from 'three';
import { COURT, BALL } from '../core/config.js';
import { clamp, rand, flatDist } from '../core/math.js';

// Constant-acceleration flight (gravity on the ball + wind).
export function predict(pos, vel, accel, t, out = new THREE.Vector3()) {
  return out.set(
    pos.x + vel.x * t + 0.5 * accel.x * t * t,
    pos.y + vel.y * t + 0.5 * accel.y * t * t,
    pos.z + vel.z * t + 0.5 * accel.z * t * t);
}

// Time until the ball falls to height h (null if it never does).
export function timeToHeight(pos, vel, accelY, h) {
  const a = 0.5 * accelY, b = vel.y, c = pos.y - h;
  const disc = b * b - 4 * a * c;
  if (disc < 0 || Math.abs(a) < 1e-6) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
  const t = Math.max(t1, t2);
  return t > 0 ? t : null;
}

// Velocity that flies from `from` to `to` in time T under acceleration `accel` (accel.y negative).
export function velocityFor(from, to, T, accel, out = new THREE.Vector3()) {
  return out.set(
    (to.x - from.x) / T - 0.5 * accel.x * T,
    (to.y - from.y) / T - 0.5 * accel.y * T,
    (to.z - from.z) / T - 0.5 * accel.z * T);
}

// Height of a trajectory when it crosses the net plane (x = netX).
function heightAtNet(from, v, accel, netX) {
  if (Math.abs(v.x) < 1e-3) return Infinity;
  const t = (netX - from.x) / v.x;
  if (t <= 0) return Infinity;
  return from.y + v.y * t + 0.5 * accel.y * t * t;
}

// Solve a shot: start with the desired flight time and lengthen it until the ball clears the net.
export function solveShot(from, to, T, accel, netX, radius) {
  const crosses = (from.x - netX) * (to.x - netX) < 0;
  const v = new THREE.Vector3();
  let time = T;
  for (let i = 0; i < 18; i++) {
    velocityFor(from, to, time, accel, v);
    if (!crosses || heightAtNet(from, v, accel, netX) > COURT.netTop + radius + 0.25) return { v, T: time };
    time += 0.08;
  }
  return { v, T: time };
}

// Pick a spot on the opponent's court: aimed if the player is steering, otherwise the emptiest spot.
export function attackTarget(team, opponents, aim, power, rng = 0) {
  const s = team === 0 ? 1 : -1; // direction of the opponent's side
  const L = COURT.halfLength, W = COURT.halfWidth;
  let x, z;
  if (aim && (Math.abs(aim.x) > 0.2 || Math.abs(aim.z) > 0.2)) {
    // aim.x = toward/away from the net (deep vs short), aim.z = sideways, both in world terms.
    const depth = clamp(0.55 + aim.x * s * 0.35, 0.18, 0.92);
    x = s * depth * L;
    z = clamp(aim.z * W * 0.95, -W + 0.6, W - 0.6);
  } else {
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 14; i++) {
      const cx = s * rand(0.22, 0.88) * L, cz = rand(-W + 0.7, W - 0.7);
      let score = 0;
      for (const o of opponents) score += Math.min(6, Math.hypot(o.center.x - cx, o.center.z - cz));
      score += rand(0, 1.5) + (power > 1.2 ? Math.abs(cx) * 0.2 : 0);
      if (score > bestScore) { bestScore = score; best = [cx, cz]; }
    }
    [x, z] = best;
  }
  if (rng > 0) { x += rand(-rng, rng); z += rand(-rng, rng) * 1.2; }
  return new THREE.Vector3(x, BALL.radius, z);
}

export function setterSpot(team, z) {
  const s = team === 0 ? -1 : 1;
  const w = COURT.halfWidth - 1.8;
  return new THREE.Vector3(s * 1.7, 3.0, clamp(z, -w, w));
}

export function spikerSpot(team, z) {
  const s = team === 0 ? -1 : 1;
  const w = COURT.halfWidth - 1.4;
  return new THREE.Vector3(s * 2.1, 3.6, clamp(z, -w, w));
}

export function inCourt(x, z, margin = 0) {
  return Math.abs(x) <= COURT.halfLength + margin && Math.abs(z) <= COURT.halfWidth + margin;
}

export { flatDist };
