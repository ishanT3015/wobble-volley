// The one focal point beyond the court: a short wooden dock reaching into the calm water at sunset,
// two lanterns at its end and a rowboat tied alongside. Around it only sky and sea; fireflies come out
// at dusk, a sailboat drifts far off and dolphins jump now and then. No crowd: the lanterns and
// fireflies brighten on points and long rallies instead.
import * as THREE from 'three';
import { toon, worldMat, RAMP_WORLD } from '../render/toon.js';
import { rand } from '../core/math.js';
import { groundHeight } from './environment.js';

function mesh(geo, material, parent, x = 0, y = 0, z = 0, cast = true) {
  const m = new THREE.Mesh(geo, typeof material === 'string' ? worldMat(material) : material);
  m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m;
}
const box = (parent, w, h, d, material, x, y, z, cast = true) => mesh(new THREE.BoxGeometry(w, h, d), material, parent, x, y, z, cast);
function rod(parent, a, b, r, material, segs = 7) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const m = mesh(new THREE.CylinderGeometry(r, r, d.length(), segs), material, parent);
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

// Weathered wooden planks.
function plankTexture(base, line, n = 6) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(255,255,255,${rand(0, 0.08)})`; g.fillRect(0, i * 128 / n, 128, 128 / n);
    g.fillStyle = line; g.fillRect(0, i * 128 / n, 128, 2);
  }
  for (let i = 0; i < 30; i++) { g.fillStyle = 'rgba(80,50,30,0.12)'; g.fillRect(rand(0, 128), rand(0, 128), rand(6, 24), 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}

export class Venue {
  constructor(scene, env) {
    this.scene = scene;
    this.env = env;
    this.time = 0;
    this.glow = 0;
    this.swirl = 0;
    this.buildDock();
    this.buildSailboat();
    this.buildFireflies();
    this.buildDolphins();
  }

  // ───────────── the dock ─────────────
  buildDock() {
    const x0 = 20.5, z0 = 1.6;
    const g = this.dock = new THREE.Group();
    g.position.set(x0, Math.max(groundHeight(x0, z0), 0) + 0.05, z0);
    this.scene.add(g);
    const deckTex = plankTexture('#c9a57c', 'rgba(80,52,30,0.5)', 8);
    deckTex.repeat.set(1, 7);
    const deck = new THREE.MeshToonMaterial({ color: '#ffffff', map: deckTex, gradientMap: RAMP_WORLD });
    const post = toon('#7a5a40', { rim: 0.4 });
    const len = 13, y = 0.42;
    box(g, len, 0.12, 1.9, deck, len / 2, y, 0);
    for (let i = 0; i <= 4; i++) {
      const x = 0.4 + i * (len - 0.8) / 4;
      for (const z of [-0.95, 0.95]) rod(g, [x, -3, z], [x, y + (i === 4 ? 0.75 : 0.3), z], 0.1, post);
    }
    this.lanterns = [this.env.lantern(g, len - 0.4, y + 0.75, -0.95, 0.95), this.env.lantern(g, len - 0.4, y + 0.75, 0.95, 0.95)];
    // A rowboat tied alongside, bobbing on the swell.
    const boat = this.rowboat = new THREE.Group(); boat.userData.dynamic = true; boat.position.set(len - 3.2, -0.42, 1.9); boat.rotation.y = 0.08; g.add(boat);
    const hullPts = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; hullPts.push(new THREE.Vector2(0.05 + Math.sin(t * Math.PI / 2) * 0.72, -0.38 + t * 0.58)); }
    const hull = mesh(new THREE.LatheGeometry(hullPts, 20), toon('#f3ead8', { rim: 0.5 }), boat, 0, 0.2, 0);
    hull.scale.set(1, 1, 2.1); hull.material.side = THREE.DoubleSide;
    const trim = mesh(new THREE.TorusGeometry(0.77, 0.05, 6, 24), '#8fc3cf', boat, 0, 0.4, 0); trim.rotation.x = Math.PI / 2; trim.scale.set(1, 2.1, 1);
    box(boat, 1.25, 0.06, 0.3, '#c9a57c', 0, 0.26, 0.3);
    const rope = worldMat('#e6cf9e');
    const tie = new THREE.CatmullRomCurve3([new THREE.Vector3(len - 3.2, y + 0.25, 0.95), new THREE.Vector3(len - 3.2, -0.05, 1.45), new THREE.Vector3(len - 3.2, 0.0, 1.9)]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(tie, 12, 0.02, 4), rope));
  }

  buildSailboat() {
    const g = this.sail = new THREE.Group(); g.position.set(105, -0.3, 30); g.scale.setScalar(1.8); g.userData.dynamic = true; this.scene.add(g);
    const hull = mesh(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), '#fff6ea', g, 0, 0.3, 0); hull.scale.set(0.6, 0.45, 2);
    rod(g, [0, 0.3, 0.2], [0, 4.2, 0.2], 0.06, '#8a6444');
    const sail = new THREE.BufferGeometry();
    sail.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.6, 0.25, 0, 4.1, 0.25, 0, 0.6, -1.6, 0, 0.6, 0.3, 0, 3.6, 0.3, 0, 0.6, 1.4], 3));
    sail.computeVertexNormals();
    mesh(sail, new THREE.MeshToonMaterial({ color: '#fff3e6', gradientMap: RAMP_WORLD, side: THREE.DoubleSide }), g);
  }

  // ───────────── fireflies ─────────────
  buildFireflies() {
    const N = 90, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let x, z;
      do { x = rand(-22, 22); z = rand(-16, 16); } while ((Math.abs(x) < 12 && Math.abs(z) < 9) || Math.hypot(x / 24, z / 17.5) > 0.95);
      pos[i * 3] = x; pos[i * 3 + 1] = groundHeight(x, z) + rand(0.4, 2.4); pos[i * 3 + 2] = z; seed[i] = rand(0, 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.flyU = { uTime: { value: 0 }, uStrength: { value: 0.4 }, uSwirl: { value: 0 } };
    const flies = new THREE.Points(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.flyU,
      vertexShader: `attribute float seed; uniform float uTime, uStrength, uSwirl; varying float vA;
        void main(){ float s = seed * 40.0;
          vec3 p = position + vec3(sin(uTime * 0.5 + s) * 0.9, sin(uTime * 0.8 + s * 1.7) * 0.35, cos(uTime * 0.43 + s) * 0.9);
          p.y += uSwirl * (0.6 + sin(uTime * 3.0 + s) * 0.6);
          vA = uStrength * (0.35 + 0.65 * pow(max(0.5 + 0.5 * sin(uTime * (1.5 + seed) + s), 1e-3), 3.0)) * (1.0 + uSwirl);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = 70.0 / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = (smoothstep(0.5, 0.0, d) * 0.6 + smoothstep(0.12, 0.0, d)) * vA;
        gl_FragColor = vec4(vec3(1.0, 0.92, 0.55) * a, a); }`,
    }));
    flies.frustumCulled = false; flies.userData.dynamic = true;
    this.scene.add(flies);
  }

  buildDolphins() {
    this.dolphins = [];
    const mat = toon('#8fa9c8', { rim: 0.8 });
    for (let i = 0; i < 2; i++) {
      const d = new THREE.Group();
      d.userData.dynamic = true;
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat); body.scale.set(0.45, 0.45, 1.5); d.add(body);
      const fin = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.55, 6), mat); fin.position.set(0, 0.5, -0.1); fin.rotation.x = -0.4; d.add(fin);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.06, 0.35), mat); tail.position.set(0, 0, -1.45); d.add(tail);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), mat); nose.scale.set(1, 0.8, 1.6); nose.position.set(0, -0.05, 1.5); d.add(nose);
      d.visible = false;
      this.scene.add(d);
      this.dolphins.push({ d, t: rand(-8, -2), dur: 2.2, from: new THREE.Vector3(), to: new THREE.Vector3() });
    }
  }

  // ───────────── reactions (the beach glows instead of a crowd cheering) ─────────────
  setScore() {}
  cheer(team, amount = 1) { this.glow = Math.min(1.5, this.glow + 0.6 * amount); this.swirl = Math.min(1.5, this.swirl + 0.4 * amount); }
  ooh(amount = 0.5) { this.glow = Math.min(1.5, this.glow + amount * 0.4); }
  gasp() {}
  wave() { this.swirl = 1.6; }

  setTheme(night) {
    this.night = night;
    this.flyU.uStrength.value = night ? 1.2 : 0.35;
  }

  update(dt, t, game, fx) {
    this.time = t;
    this.glow = Math.max(0, this.glow - dt * 0.6);
    this.swirl = Math.max(0, this.swirl - dt * 0.35);
    for (const l of this.lanterns) l.halo.scale.setScalar(1.5 * (1 + this.glow * 0.6));
    this.flyU.uTime.value = t; this.flyU.uSwirl.value = this.swirl;
    this.rowboat.position.y = -0.42 + Math.sin(t * 1.1) * 0.05;
    this.rowboat.rotation.z = Math.sin(t * 0.9) * 0.05; this.rowboat.rotation.x = Math.sin(t * 0.7 + 1) * 0.03;
    this.sail.position.z = 30 + Math.sin(t * 0.02) * 14;
    this.sail.position.y = -0.3 + Math.sin(t * 0.9) * 0.1;
    this.sail.rotation.z = Math.sin(t * 0.7) * 0.05;
    // Dolphins jump now and then, far out.
    for (const d of this.dolphins) {
      d.t += dt;
      if (d.t < 0) { d.d.visible = false; continue; }
      if (!d.d.visible) {
        const a = rand(-0.9, 0.9), r = rand(42, 70);
        d.from.set(Math.cos(a) * r, -0.6, Math.sin(a) * r);
        const dir = rand(0, Math.PI * 2);
        d.to.set(d.from.x + Math.cos(dir) * 7, -0.6, d.from.z + Math.sin(dir) * 7);
        d.d.visible = true;
        fx.splash(d.from);
      }
      const k = d.t / d.dur;
      if (k >= 1) { d.t = -rand(6, 14); d.d.visible = false; fx.splash(d.to); continue; }
      const p = d.from.clone().lerp(d.to, k);
      p.y = -0.6 + Math.sin(k * Math.PI) * 3.4;
      d.d.position.copy(p);
      const ahead = d.from.clone().lerp(d.to, Math.min(1, k + 0.03));
      ahead.y = -0.6 + Math.sin(Math.min(1, k + 0.03) * Math.PI) * 3.4;
      d.d.lookAt(ahead);
    }
    void game;
  }
}
