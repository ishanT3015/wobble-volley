// Things to mess with: kickable inflatables, falling coconuts, and footprints in the sand.
import * as THREE from 'three';
import { RAPIER } from '../core/physics.js';
import { GROUP, groups, CHAR } from '../core/config.js';
import { toon, RAMP_SOFT, addRim } from '../render/toon.js';
import { rand, pick, clamp } from '../core/math.js';

const PROP_GROUPS = groups(GROUP.PROP, GROUP.STATIC | GROUP.CHAR | GROUP.PROP | GROUP.WALL);

function beachBallTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const cols = ['#ff6f61', '#fff8ee', '#ffd166', '#fff8ee', '#3fb8c4', '#fff8ee'];
  cols.forEach((col, i) => { g.fillStyle = col; g.fillRect((i / cols.length) * 512, 0, 512 / cols.length + 1, 256); });
  g.fillStyle = '#fff8ee'; g.fillRect(0, 0, 512, 22); g.fillRect(0, 234, 512, 22);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function footprintTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 36, 4, 32, 36, 26);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.7, 'rgba(255,255,255,0.7)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.beginPath(); g.ellipse(32, 38, 15, 22, 0, 0, Math.PI * 2); g.fill();
  for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(22 + i * 10, 12, 5, 0, Math.PI * 2); g.fill(); }
  return new THREE.CanvasTexture(c);
}

export class Playground {
  constructor(game) {
    this.game = game;
    this.scene = game.scene;
    this.world = game.physics.world;
    this.props = [];
    this.coconuts = [];
    // The cove stays uncluttered: no inflatables lying around (buildInflatables() is kept for later use).
    this.buildFootprints();
  }

  addProp(mesh, colliderDesc, home, opts = {}) {
    const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(home.x, home.y, home.z)
      .setLinearDamping(opts.damping ?? 0.5).setAngularDamping(0.6).setCcdEnabled(true));
    this.world.createCollider(colliderDesc.setCollisionGroups(PROP_GROUPS).setRestitution(opts.bounce ?? 0.7).setFriction(0.5), rb);
    this.scene.add(mesh);
    mesh.castShadow = true;
    const p = { mesh, rb, home: home.clone(), prev: home.clone(), cur: home.clone(), q: new THREE.Quaternion(), squash: 1 };
    this.props.push(p);
    return p;
  }

  buildInflatables() {
    const tex = beachBallTexture();
    const ballMat = new THREE.MeshToonMaterial({ map: tex, gradientMap: RAMP_SOFT });
    addRim(ballMat, 0.7);
    for (const [x, z, r] of [[-6, 7.4, 0.42], [5, -7.3, 0.38], [9.6, 6.6, 0.5], [-9.6, -5.4, 0.36], [2, 7.6, 0.3]]) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), ballMat);
      this.addProp(m, RAPIER.ColliderDesc.ball(r).setMass(0.06), new THREE.Vector3(x, r + 0.05, z), { bounce: 0.75, damping: 0.35 });
    }
    // Donut floats with sprinkles.
    for (const [x, z, col] of [[-12.6, 3.2, '#ff9ec4'], [12.4, -5.2, '#ffd166']]) {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.22, 12, 28), toon(col, { rim: 0.8 }));
      ring.rotation.x = Math.PI / 2; ring.castShadow = true; g.add(ring);
      for (let i = 0; i < 14; i++) {
        const a = rand(0, Math.PI * 2);
        const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.06, 2, 4), toon(pick(['#ffffff', '#7fe7ee', '#ff6f61', '#9be38a'])));
        s.position.set(Math.cos(a) * 0.5, 0.2, Math.sin(a) * 0.5); s.rotation.set(rand(0, 3), rand(0, 3), 0); g.add(s);
      }
      this.addProp(g, RAPIER.ColliderDesc.cylinder(0.2, 0.7).setMass(0.1), new THREE.Vector3(x, 0.25, z), { bounce: 0.6 });
    }
    // An inflatable flamingo, the true MVP.
    const f = new THREE.Group();
    const pink = toon('#ff8fb1', { rim: 0.9 });
    const body = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.28, 12, 26), pink); body.rotation.x = Math.PI / 2; f.add(body);
    const neckCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.5, 0.15, 0), new THREE.Vector3(0.75, 0.8, 0), new THREE.Vector3(0.6, 1.4, 0), new THREE.Vector3(0.8, 1.6, 0)]);
    f.add(new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 16, 0.12, 8), pink));
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), pink); head.position.set(0.85, 1.62, 0); f.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.28, 8), toon('#2d2433')); beak.position.set(1.08, 1.56, 0); beak.rotation.z = -1.9; f.add(beak);
    for (const z of [-0.1, 0.1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 5), toon('#1d1b22')); e.position.set(0.92, 1.7, z); f.add(e); }
    f.traverse(o => { if (o.isMesh) o.castShadow = true; });
    this.addProp(f, RAPIER.ColliderDesc.cylinder(0.28, 0.85).setMass(0.15), new THREE.Vector3(-12.2, 0.32, -4), { bounce: 0.5 });
  }

  // Push every prop away from a blast (ground pounds, supernovas).
  blast(pos, radius, power) {
    for (const p of this.props) {
      const d = p.cur.distanceTo(pos);
      if (d > radius) continue;
      const dir = p.cur.clone().sub(pos).setY(0).normalize();
      const k = power * (1 - d / radius) * p.rb.mass();
      p.rb.applyImpulse({ x: dir.x * k, y: k * 0.9, z: dir.z * k }, true);
      p.rb.applyTorqueImpulse({ x: rand(-1, 1) * k * 0.1, y: rand(-1, 1) * k * 0.1, z: rand(-1, 1) * k * 0.1 }, true);
    }
  }

  // ───────────── coconut storm ─────────────
  dropCoconut(x, z) {
    const m = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), toon('#6b4a2c', { rim: 0.5 }));
    shell.scale.set(1, 1.1, 1); shell.castShadow = true; m.add(shell);
    for (let i = 0; i < 3; i++) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), toon('#2d2018')); d.position.set(Math.cos(i * 2.1) * 0.08, 0.24, Math.sin(i * 2.1) * 0.08); m.add(d); }
    this.scene.add(m);
    const rb = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, 15, z).setLinvel(rand(-1, 1), -4, rand(-1, 1)).setCcdEnabled(true));
    this.world.createCollider(RAPIER.ColliderDesc.ball(0.24).setMass(0.5).setRestitution(0.35).setCollisionGroups(PROP_GROUPS), rb);
    this.coconuts.push({ m, rb, life: 6, prev: new THREE.Vector3(x, 15, z), cur: new THREE.Vector3(x, 15, z), hit: new Set() });
  }

  clearCoconuts() {
    for (const c of this.coconuts) { this.scene.remove(c.m); this.world.removeRigidBody(c.rb); }
    this.coconuts = [];
  }

  // ───────────── footprints ─────────────
  buildFootprints() {
    const cap = this.fpCap = 360;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    geo.setIndex([0, 2, 1, 0, 3, 2]);
    this.fpData = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); // x, z, angle, birth
    this.fpData.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('fp', this.fpData);
    geo.instanceCount = 0;
    this.fpUniforms = { uTime: { value: 0 }, map: { value: footprintTexture() }, uColor: { value: new THREE.Color('#9a6f45') } };
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.fpUniforms,
      polygonOffset: true, polygonOffsetFactor: -2,
      vertexShader: `attribute vec4 fp; uniform float uTime; varying vec2 vUv; varying float vA;
        void main(){ float c = cos(fp.z), s = sin(fp.z); vec3 p = vec3(position.x * 0.24, 0.0, position.z * 0.36);
          p = vec3(p.x * c + p.z * s, 0.0, -p.x * s + p.z * c);
          vUv = uv; vA = clamp(1.0 - (uTime - fp.w) / 9.0, 0.0, 1.0) * step(0.0001, fp.w);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + vec3(fp.x, 0.03, fp.y), 1.0); }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 uColor; varying vec2 vUv; varying float vA;
        void main(){ float a = texture2D(map, vUv).a * vA * 0.32; if (a < 0.01) discard; gl_FragColor = vec4(uColor * 0.55, a); }`,
    });
    this.fpMesh = new THREE.Mesh(geo, mat);
    this.fpMesh.frustumCulled = false;
    this.fpMesh.renderOrder = 1;
    this.scene.add(this.fpMesh);
    this.fpNext = 0;
  }

  footprint(x, z, angle, t) {
    const i = this.fpNext;
    this.fpData.setXYZW(i, x, z, angle, t);
    this.fpNext = (i + 1) % this.fpCap;
    this.fpMesh.geometry.instanceCount = Math.max(this.fpMesh.geometry.instanceCount, i + 1);
    this.fpData.needsUpdate = true;
  }

  step(dt) {
    const g = this.game;
    for (const p of this.props) {
      p.prev.copy(p.cur);
      const t = p.rb.translation();
      p.cur.set(t.x, t.y, t.z);
      // Escaped into the sea? Wash back up.
      if (t.y < -3 || Math.abs(t.x) > 13 || Math.abs(t.z) > 10) {
        p.rb.setTranslation(p.home, true); p.rb.setLinvel({ x: 0, y: 0, z: 0 }, true); p.rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        p.cur.copy(p.home); p.prev.copy(p.home);
      }
    }
    for (let i = this.coconuts.length - 1; i >= 0; i--) {
      const c = this.coconuts[i];
      c.life -= dt;
      c.prev.copy(c.cur);
      const t = c.rb.translation(), v = c.rb.linvel();
      c.cur.set(t.x, t.y, t.z);
      // Bonk anyone it lands on.
      if (v.y < -4) {
        for (const ch of g.characters) {
          if (c.hit.has(ch) || ch.state === 'ragdoll' || !ch.parts.head) continue;
          if (ch.parts.head.pos.distanceTo(c.cur) < ch.parts.head.r + 0.3) {
            c.hit.add(ch);
            ch.knock(new THREE.Vector3(rand(-2, 2), 2, rand(-2, 2)), 8, 0.9);
            g.fx.stars(c.cur.clone(), 1.1);
            g.ui.callout(pick(['COCONUT!', 'BONK!', 'NUTTED!']), ch.center, 'bad');
            g.audio.bonk(1.4, 'head');
            c.rb.setLinvel({ x: rand(-3, 3), y: 4, z: rand(-3, 3) }, true);
          }
        }
        // Coconuts can knock the volleyball off course too.
        for (const b of g.balls) {
          if (b.held || b.pos.distanceTo(c.cur) > b.radius + 0.3) continue;
          const v2 = b.vel.clone(); v2.x += rand(-3, 3); v2.y = Math.min(v2.y, 0) - 2; v2.z += rand(-3, 3);
          b.setVelocity(v2);
          g.ui.callout('COCONUT DEFLECTION!', b.pos, 'good');
        }
      }
      if (c.life <= 0) { this.scene.remove(c.m); this.world.removeRigidBody(c.rb); this.coconuts.splice(i, 1); }
    }
    // Footprints from everyone walking on the sand.
    for (const ch of g.characters) {
      if (!ch.grounded || ch.state === 'held' || ch.state === 'ragdoll') { ch.fpDist = 0; continue; }
      const h = Math.hypot(ch.vel.x, ch.vel.z);
      if (h < 0.8) continue;
      ch.fpDist = (ch.fpDist || 0) + h * dt;
      if (ch.fpDist > 0.48) {
        ch.fpDist = 0;
        ch.fpSide = -(ch.fpSide || 1);
        const ang = Math.atan2(ch.vel.x, ch.vel.z);
        const ox = Math.cos(ang) * 0.17 * ch.fpSide, oz = -Math.sin(ang) * 0.17 * ch.fpSide;
        this.footprint(ch.center.x + ox, ch.center.z + oz, ang, g.clock + 0.0001);
      }
    }
  }

  update(dt, alpha, t) {
    this.fpUniforms.uTime.value = this.game.clock;
    for (const p of this.props) {
      p.mesh.position.lerpVectors(p.prev, p.cur, alpha);
      const r = p.rb.rotation();
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
    for (const c of this.coconuts) {
      c.m.position.lerpVectors(c.prev, c.cur, alpha);
      const r = c.rb.rotation();
      c.m.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }
}

export { CHAR, clamp };
