// Particles: sand puffs, impact stars, sparkles, confetti, shockwave rings, landing marks.
// Two instanced billboard systems (soft + additive), one draw call each.
import * as THREE from 'three';
import { rand, clamp, pick } from '../core/math.js';

const FRAMES = 4; // 0 soft puff, 1 star, 2 sparkle, 3 confetti square

function atlas() {
  const s = 128, c = document.createElement('canvas'); c.width = s * FRAMES; c.height = s;
  const g = c.getContext('2d');
  // Soft puff.
  let grad = g.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.55, 'rgba(255,255,255,0.75)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, s, s);
  // Star.
  g.save(); g.translate(s * 1.5, s / 2); g.fillStyle = '#fff'; g.beginPath();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? s * 0.2 : s * 0.46, a = (i / 10) * Math.PI * 2 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  g.closePath(); g.fill(); g.restore();
  // Sparkle (4-point glint with glow).
  g.save(); g.translate(s * 2.5, s / 2);
  grad = g.createRadialGradient(0, 0, 0, 0, 0, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.2, 'rgba(255,255,255,0.6)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(-s / 2, -s / 2, s, s);
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -s * 0.48); g.lineTo(s * 0.06, 0); g.lineTo(0, s * 0.48); g.lineTo(-s * 0.06, 0); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(-s * 0.48, 0); g.lineTo(0, s * 0.06); g.lineTo(s * 0.48, 0); g.lineTo(0, -s * 0.06); g.closePath(); g.fill();
  g.restore();
  // Confetti.
  g.fillStyle = '#fff'; g.fillRect(s * 3 + s * 0.25, s * 0.35, s * 0.5, s * 0.3);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class Billboards {
  constructor(scene, tex, capacity, additive) {
    this.capacity = capacity;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.offset = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.params = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4); // size, rotation, alpha, frame
    this.color = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    for (const a of [this.offset, this.params, this.color]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('offset', this.offset);
    geo.setAttribute('params', this.params);
    geo.setAttribute('pcolor', this.color);
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { map: { value: tex } },
      vertexShader: `
        attribute vec3 offset; attribute vec4 params; attribute vec3 pcolor;
        varying vec2 vUv; varying float vA; varying vec3 vC;
        void main(){
          float c = cos(params.y), s = sin(params.y);
          vec2 p = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * params.x;
          vec4 mv = modelViewMatrix * vec4(offset, 1.0);
          mv.xy += p;
          gl_Position = projectionMatrix * mv;
          vUv = vec2((uv.x + params.w) / ${FRAMES}.0, uv.y);
          vA = params.z; vC = pcolor;
        }`,
      fragmentShader: `
        uniform sampler2D map; varying vec2 vUv; varying float vA; varying vec3 vC;
        void main(){ vec4 t = texture2D(map, vUv); float a = t.a * vA; if (a < 0.01) discard; gl_FragColor = vec4(vC * t.rgb${additive ? ' * a' : ''}, a); }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.list = [];
  }

  add(p) {
    if (this.list.length >= this.capacity) this.list.shift();
    this.list.push(p);
  }

  update(dt) {
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.life -= dt;
      if (p.life <= 0) { this.list.splice(i, 1); continue; }
      p.vel.y -= p.gravity * dt;
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      if (p.floor !== undefined && p.pos.y < p.floor) { p.pos.y = p.floor; p.vel.y *= -0.3; p.vel.x *= 0.6; p.vel.z *= 0.6; }
      p.rot += p.spin * dt;
    }
    for (const p of this.list) {
      const t = 1 - p.life / p.max;
      const size = p.size * (p.grow ? 1 + t * p.grow : 1) * (p.shrink ? 1 - t * t : 1) * (p.flutter ? 0.6 + Math.abs(Math.sin(p.rot * 2)) * 0.4 : 1);
      const alpha = p.alpha * (p.fadeIn ? Math.min(1, t * 8) : 1) * (1 - Math.pow(t, p.fadePow || 2));
      this.offset.setXYZ(n, p.pos.x, p.pos.y, p.pos.z);
      this.params.setXYZW(n, size, p.rot, alpha, p.frame);
      this.color.setXYZ(n, p.color.r, p.color.g, p.color.b);
      n++;
    }
    this.mesh.geometry.instanceCount = n;
    this.offset.needsUpdate = this.params.needsUpdate = this.color.needsUpdate = true;
  }
}

const SAND = ['#f6e2bd', '#efd3a3', '#fff1d6'];
const CONFETTI = ['#ff8a5c', '#ffd166', '#3fb8c4', '#ff6f91', '#9be38a', '#ffffff'];

export class Effects {
  constructor(scene) {
    this.scene = scene;
    const tex = atlas();
    this.soft = new Billboards(scene, tex, 900, false);
    this.glow = new Billboards(scene, tex, 1600, true);
    this.rockets = [];
    this.rings = [];
    this.ringGeo = new THREE.RingGeometry(0.85, 1, 48);
    this.marker = this.makeMarker();
    this.c = new THREE.Color();
  }

  particle(sys, o) {
    sys.add({
      pos: o.pos.clone(), vel: o.vel || new THREE.Vector3(), life: o.life, max: o.life, size: o.size, rot: o.rot ?? rand(0, 6),
      spin: o.spin ?? 0, gravity: o.gravity ?? 0, drag: o.drag ?? 0, alpha: o.alpha ?? 1, frame: o.frame ?? 0,
      color: new THREE.Color(o.color || '#ffffff'), grow: o.grow, shrink: o.shrink, floor: o.floor, fadeIn: o.fadeIn, flutter: o.flutter, fadePow: o.fadePow,
    });
  }

  puff(pos, count = 8, power = 1) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, Math.PI * 2), sp = rand(1, 3.2) * power;
      this.particle(this.soft, {
        pos: pos.clone().add(new THREE.Vector3(Math.cos(a) * 0.2, rand(0, 0.15), Math.sin(a) * 0.2)),
        vel: new THREE.Vector3(Math.cos(a) * sp, rand(0.6, 2.4) * power, Math.sin(a) * sp),
        life: rand(0.45, 0.85), size: rand(0.35, 0.65) * (0.7 + power * 0.3), gravity: 3, drag: 3.2, grow: 1.4,
        color: pick(SAND), alpha: 0.85, frame: 0, fadePow: 1.6,
      });
    }
  }

  stars(pos, power = 1) {
    const n = Math.round(6 + power * 5);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2), up = rand(-0.3, 1);
      const sp = rand(3, 6) * power;
      this.particle(this.glow, {
        pos, vel: new THREE.Vector3(Math.cos(a) * sp, up * sp * 0.8 + 2, Math.sin(a) * sp),
        life: rand(0.45, 0.75), size: rand(0.35, 0.55) * Math.sqrt(power), spin: rand(-8, 8), gravity: 9, drag: 2,
        color: pick(['#ffe066', '#fff3b0', '#ffc94d']), frame: 1, shrink: true,
      });
    }
  }

  hitBurst(pos, power = 1, big = false) {
    // Flash.
    this.particle(this.glow, { pos, life: big ? 0.14 : 0.1, size: big ? 1.5 : 0.9, color: '#ffe7b8', frame: 2, alpha: big ? 0.7 : 0.45, grow: 0.5 });
    // Sparkles.
    const n = big ? 14 : 6;
    for (let i = 0; i < n; i++) {
      const dir = new THREE.Vector3(rand(-1, 1), rand(-0.4, 1), rand(-1, 1)).normalize().multiplyScalar(rand(3, 7) * power);
      this.particle(this.glow, { pos, vel: dir, life: rand(0.25, 0.45), size: rand(0.18, 0.32), color: pick(['#fff3c4', '#ffd27a', '#ffffff']), frame: 2, drag: 4, shrink: true });
    }
    if (big) this.stars(pos, 0.7);
    // A soft ring facing everywhere = puff of air.
    for (let i = 0; i < (big ? 6 : 3); i++) this.particle(this.soft, { pos, vel: new THREE.Vector3(rand(-2, 2), rand(-1, 2), rand(-2, 2)), life: 0.35, size: 0.5, grow: 2, color: '#ffffff', alpha: 0.45, frame: 0, drag: 5 });
  }

  confetti(pos, count = 60) {
    for (let i = 0; i < count; i++) {
      this.particle(this.soft, {
        pos: pos.clone().add(new THREE.Vector3(rand(-3, 3), rand(0, 2), rand(-4, 4))),
        vel: new THREE.Vector3(rand(-3, 3), rand(5, 11), rand(-3, 3)),
        life: rand(1.6, 2.6), size: rand(0.18, 0.28), spin: rand(-10, 10), gravity: 7, drag: 1.4,
        color: pick(CONFETTI), frame: 3, floor: 0.05, flutter: true, fadePow: 4,
      });
    }
  }

  sparkleTrail(pos, color = '#ffd27a') {
    this.particle(this.glow, { pos, vel: new THREE.Vector3(rand(-0.5, 0.5), rand(0, 1), rand(-0.5, 0.5)), life: 0.4, size: rand(0.2, 0.4), color, frame: 2, shrink: true });
  }

  bubbles(pos) {
    this.particle(this.soft, { pos, vel: new THREE.Vector3(rand(-0.4, 0.4), rand(0.4, 1.2), rand(-0.4, 0.4)), life: rand(0.8, 1.4), size: rand(0.15, 0.32), color: '#e9fbff', alpha: 0.7, frame: 0, fadeIn: true });
  }

  windStreak(pos, dir) {
    this.particle(this.soft, { pos, vel: dir.clone().multiplyScalar(rand(10, 16)), life: rand(0.5, 0.9), size: rand(0.12, 0.2), color: '#ffffff', alpha: 0.5, frame: 0, fadeIn: true, grow: 0.5 });
  }

  splash(pos) {
    for (let i = 0; i < 14; i++) {
      const a = rand(0, Math.PI * 2), sp = rand(1, 3);
      this.particle(this.soft, { pos: pos.clone().setY(-0.2), vel: new THREE.Vector3(Math.cos(a) * sp, rand(3, 6), Math.sin(a) * sp), life: rand(0.6, 1), size: rand(0.4, 0.8), gravity: 9, color: '#f2fbff', alpha: 0.85, frame: 0, grow: 0.8 });
    }
  }

  // Small kicks of spray from running through the shallows (at the water surface, unlike splash()).
  wade(pos, n = 3, power = 1) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2), sp = rand(0.5, 1.6) * power;
      this.particle(this.soft, { pos: pos.clone(), vel: new THREE.Vector3(Math.cos(a) * sp, rand(1.5, 3.5) * power, Math.sin(a) * sp), life: rand(0.4, 0.7), size: rand(0.22, 0.45), gravity: 9, color: '#f2fbff', alpha: 0.8, frame: 0, grow: 0.6 });
    }
  }

  // Afterimage blob left behind by a dash.
  ghost(pos, color) {
    this.particle(this.soft, { pos, life: 0.28, size: 1.7, color, alpha: 0.32, frame: 0, grow: -0.3 });
  }

  sparkRing(pos, color = '#fff3c4') {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      this.particle(this.glow, { pos: pos.clone().setY(pos.y + 0.1), vel: new THREE.Vector3(Math.cos(a) * 4, 0.6, Math.sin(a) * 4), life: 0.35, size: 0.28, color, frame: 2, drag: 4, shrink: true });
    }
  }

  // Fireworks: a rising rocket that bursts into a sphere of colourful sparks.
  firework(pos, color) {
    this.rockets.push({ pos: pos.clone(), vel: new THREE.Vector3(rand(-1.5, 1.5), rand(17, 22), rand(-1.5, 1.5)), fuse: rand(0.75, 1.05), t: 0, color: color || pick(['#ff8a5c', '#ffd166', '#7fe7ee', '#ff6f91', '#b9a7ff', '#9be38a']) });
  }

  burst(pos, color) {
    const n = 70;
    for (let i = 0; i < n; i++) {
      const dir = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(7, 11));
      this.particle(this.glow, { pos, vel: dir, life: rand(1.1, 1.7), size: rand(0.35, 0.6), color: i % 5 === 0 ? '#ffffff' : color, frame: 2, gravity: 3, drag: 1.3, shrink: true, fadePow: 3 });
    }
    this.particle(this.glow, { pos, life: 0.25, size: 7, color, frame: 0, alpha: 0.5, grow: 0.5 });
  }

  shockwave(pos, radius = 3) {
    const mat = new THREE.MeshBasicMaterial({ color: '#fff4cf', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x, 0.06, pos.z);
    this.scene.add(m);
    this.rings.push({ m, life: 0.5, max: 0.5, radius });
  }

  landing(pos, inside) {
    this.puff(new THREE.Vector3(pos.x, 0.1, pos.z), 18, 1.4);
    this.shockwave(pos, 1.6);
    const mat = new THREE.MeshBasicMaterial({ color: inside ? '#ffffff' : '#ff6b5a', transparent: true, opacity: 0.8, depthWrite: false });
    const mark = new THREE.Mesh(new THREE.CircleGeometry(0.45, 24), mat);
    mark.rotation.x = -Math.PI / 2; mark.position.set(pos.x, 0.035, pos.z);
    this.scene.add(mark);
    this.rings.push({ m: mark, life: 2.4, max: 2.4, radius: 0, mark: true });
  }

  makeMarker() {
    // Predicted landing spot for the ball: ring + inner dot, team-tinted.
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false }));
    dot.rotation.x = -Math.PI / 2;
    g.add(ring, dot);
    g.position.y = 0.05;
    g.renderOrder = 3;
    g.visible = false;
    this.scene.add(g);
    // "Spike here" marker for sets aimed at the player.
    const spike = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 40), new THREE.MeshBasicMaterial({ color: '#ffcf4d', transparent: true, opacity: 0.9, depthWrite: false }));
    spike.rotation.x = -Math.PI / 2; spike.position.y = 0.06; spike.visible = false;
    this.scene.add(spike);
    this.spikeMarker = spike;
    return { g, ring, dot };
  }

  showMarker(pos, color, pulse) {
    const m = this.marker;
    m.g.visible = !!pos;
    if (!pos) return;
    m.g.position.set(pos.x, 0.05, pos.z);
    m.ring.material.color.set(color);
    m.dot.material.color.set(color);
    m.g.scale.setScalar(pulse);
  }

  showSpikeMarker(pos, t) {
    this.spikeMarker.visible = !!pos;
    if (!pos) return;
    this.spikeMarker.position.set(pos.x, 0.06, pos.z);
    this.spikeMarker.scale.setScalar(1 + Math.sin(t * 10) * 0.08);
  }

  update(dt) {
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.t += dt;
      r.vel.y -= 9 * dt;
      r.pos.addScaledVector(r.vel, dt);
      if (Math.random() < 0.9) this.particle(this.glow, { pos: r.pos, vel: new THREE.Vector3(rand(-0.3, 0.3), -1, rand(-0.3, 0.3)), life: 0.4, size: 0.3, color: '#fff2c4', frame: 2, shrink: true });
      if (r.t >= r.fuse) { this.burst(r.pos, r.color); this.onBurst?.(r.pos); this.rockets.splice(i, 1); }
    }
    this.soft.update(dt);
    this.glow.update(dt);
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const t = 1 - r.life / r.max;
      if (r.mark) r.m.material.opacity = 0.8 * clamp(r.life / 0.8, 0, 1);
      else { r.m.scale.setScalar(0.3 + t * r.radius); r.m.material.opacity = 0.9 * (1 - t); }
      if (r.life <= 0) { this.scene.remove(r.m); r.m.material.dispose(); if (r.mark) r.m.geometry.dispose(); this.rings.splice(i, 1); }
    }
  }
}
