import * as THREE from 'three';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
export const smoothstep = (a, b, v) => { const t = invLerp(a, b, v); return t * t * (3 - 2 * t); };
export const damp = (current, target, rate, dt) => lerp(current, target, 1 - Math.exp(-rate * dt));
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randSign = () => (Math.random() < 0.5 ? -1 : 1);
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export const chance = p => Math.random() < p;
export const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
export const dampAngle = (current, target, rate, dt) => current + wrapAngle(target - current) * (1 - Math.exp(-rate * dt));
export const easeOutBack = t => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
export const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
export const easeInOut = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const bell = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin(((t - a) / (b - a)) * Math.PI));

export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const toV3 = (o, target = new THREE.Vector3()) => target.set(o.x, o.y, o.z);
export const flatDist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Damped spring (semi-implicit). Overshoot and settle are what make things feel soft.
export class Spring {
  constructor(stiffness = 120, damping = 12, value = 0) {
    this.k = stiffness; this.c = damping; this.x = value; this.v = 0; this.target = value;
  }
  step(dt, target = this.target) {
    this.target = target;
    const a = this.k * (target - this.x) - this.c * this.v;
    this.v += a * dt;
    this.x += this.v * dt;
    return this.x;
  }
  kick(impulse) { this.v += impulse; }
  reset(value = 0) { this.x = value; this.v = 0; this.target = value; }
}

export class Spring3 {
  constructor(stiffness, damping) { this.axes = [new Spring(stiffness, damping), new Spring(stiffness, damping), new Spring(stiffness, damping)]; }
  step(dt, tx = 0, ty = 0, tz = 0) { const [a, b, c] = this.axes; a.step(dt, tx); b.step(dt, ty); c.step(dt, tz); }
  kick(x = 0, y = 0, z = 0) { const [a, b, c] = this.axes; a.kick(x); b.kick(y); c.kick(z); }
  get x() { return this.axes[0].x; } get y() { return this.axes[1].x; } get z() { return this.axes[2].x; }
  reset() { this.axes.forEach(s => s.reset(0)); }
  limit(max) { for (const s of this.axes) { if (Math.abs(s.x) > max) { s.x = Math.sign(s.x) * max; s.v *= -0.3; } } }
}

// Cheap 1D value noise for camera shake and idle fidgets.
const perm = new Float32Array(512).map(() => Math.random() * 2 - 1);
export function noise1(t) {
  const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
  return lerp(perm[i & 511], perm[(i + 1) & 511], u);
}
