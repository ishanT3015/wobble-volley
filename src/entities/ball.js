import * as THREE from 'three';
import { RAPIER } from '../core/physics.js';
import { BALL, GROUP, GRAVITY, groups } from '../core/config.js';
import { waterSurface } from '../world/shore.js';
import { Spring, clamp } from '../core/math.js';
import { addRim, RAMP_SOFT } from '../render/toon.js';

function ballTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const bands = ['#fff8ea', '#ffcf5a', '#fff8ea', '#3fb8c4', '#fff8ea', '#ff8a5c', '#fff8ea'];
  // Classic volleyball panels: three curved bands around the sphere.
  g.fillStyle = '#fff8ea'; g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < bands.length; i++) {
    g.fillStyle = bands[i];
    g.beginPath();
    const y0 = (i / bands.length) * 256, y1 = ((i + 1) / bands.length) * 256;
    for (let x = 0; x <= 512; x += 8) g.lineTo(x, y0 + Math.sin(x / 512 * Math.PI * 4) * 10);
    for (let x = 512; x >= 0; x -= 8) g.lineTo(x, y1 + Math.sin(x / 512 * Math.PI * 4) * 10);
    g.fill();
  }
  g.strokeStyle = 'rgba(80,60,40,0.25)'; g.lineWidth = 3;
  for (let i = 1; i < bands.length; i++) {
    g.beginPath();
    const y0 = (i / bands.length) * 256;
    for (let x = 0; x <= 512; x += 8) g.lineTo(x, y0 + Math.sin(x / 512 * Math.PI * 4) * 10);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

let sharedTex = null;
const TRAIL = 16;

export class Ball {
  constructor(game, x = 0, y = 3, z = 0) {
    this.game = game;
    sharedTex ||= ballTexture();
    this.radius = BALL.radius;
    this.scale = 1;
    const world = game.physics.world;
    this.rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z)
      .setCcdEnabled(true).setCanSleep(false).setGravityScale(BALL.gravityScale).setLinearDamping(0.05).setAngularDamping(0.3));
    this.collider = world.createCollider(RAPIER.ColliderDesc.ball(this.radius).setMass(0.3)
      .setRestitution(BALL.restitution).setFriction(0.4)
      .setCollisionGroups(groups(GROUP.BALL, GROUP.STATIC | GROUP.NET)), this.rb);

    this.pos = new THREE.Vector3(x, y, z);
    this.prevPos = this.pos.clone();
    this.renderPrev = this.pos.clone();
    this.vel = new THREE.Vector3();
    this.lastTeam = -1;
    this.lastToucher = null;
    this.cool = new Map();
    this.fire = 0;
    this.hot = 0;
    this.held = false;
    this.alive = true;
    this.landed = false;
    this.lastSide = Math.sign(x) || -1;

    // Visual: group → squash (oriented to the impact normal) → spin.
    this.group = new THREE.Group();
    this.squashG = new THREE.Group();
    this.spinG = new THREE.Group();
    this.group.add(this.squashG);
    this.squashG.add(this.spinG);
    const mat = new THREE.MeshToonMaterial({ map: sharedTex, gradientMap: RAMP_SOFT, emissive: new THREE.Color('#ff6a1a'), emissiveIntensity: 0 });
    addRim(mat, 0.8);
    this.mat = mat;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(this.radius, 32, 20), mat);
    this.mesh.castShadow = true;
    this.spinG.add(this.mesh);
    game.scene.add(this.group);
    this.squash = new Spring(420, 14, 1);
    this.squashNormal = new THREE.Vector3(0, 1, 0);

    // Speed trail ribbon.
    this.trailPts = Array.from({ length: TRAIL }, () => this.pos.clone());
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 2 * 3), 3));
    geo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(TRAIL * 2), 1));
    const idx = [];
    for (let i = 0; i < TRAIL - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    this.trailMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color('#fff2cc') }, uOpacity: { value: 0 } },
      vertexShader: 'attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; varying float vA; void main(){ gl_FragColor = vec4(uColor * uOpacity * vA, 1.0); }',
    });
    this.trail = new THREE.Mesh(geo, this.trailMat);
    this.trail.frustumCulled = false;
    game.scene.add(this.trail);
    this.trailOpacity = 0;
  }

  setScale(s) {
    this.scale = s;
    this.radius = BALL.radius * s;
    this.collider.setShape(new RAPIER.Ball(this.radius));
    this.collider.setMass(0.3 * s);
    this.group.scale.setScalar(s);
  }

  setVelocity(v) {
    const l = v.length();
    if (l > BALL.maxSpeed * (this.fire > 0 ? 1.5 : 1)) v.multiplyScalar((BALL.maxSpeed * (this.fire > 0 ? 1.5 : 1)) / l);
    this.rb.setLinvel(v, true);
    this.vel.copy(v);
  }

  hold(pos) {
    this.held = true;
    this.rb.setGravityScale(0, true);
    this.rb.setTranslation(pos, true);
    this.rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.rb.setAngvel({ x: 0, y: 1.5, z: 0 }, true);
  }

  release() {
    this.held = false;
    this.rb.setGravityScale(BALL.gravityScale, true);
  }

  impact(normal, strength) {
    this.squashNormal.copy(normal).normalize();
    this.squash.kick(-clamp(strength, 0, 25) * 0.55);
  }

  preStep() {
    this.prevPos.copy(this.pos);
    for (const [k, t] of this.cool) { if (t <= this.game.clock) this.cool.delete(k); }
    if (!this.held) this.floatInWater();
  }

  // In the sea the ball floats like a beach ball: buoyancy from the actual wave surface (it rides the
  // swell and gets carried by breaking waves, maybe all the way up the beach), water drag, and a splash
  // when it drops in.
  floatInWater() {
    const p = this.pos, r = this.radius;
    const surf = waterSurface(p.x, p.z);
    const sub = clamp((surf - (p.y - r)) / (2 * r), 0, 1);
    if (sub <= 0) { this.wet = false; return; }
    const dt = 1 / 60, m = this.rb.mass(), v = this.rb.linvel();
    if (!this.wet && v.y < -2) this.game.fx.splash(new THREE.Vector3(p.x, surf + 0.25, p.z));
    this.wet = true;
    const g = -GRAVITY * BALL.gravityScale * this.game.physics.gravityScale;
    // Light ball: floats with about a quarter of it under water.
    const lift = m * g * Math.min(sub / 0.25, 4);
    // Waves push it along their slope (shoreward on a breaking face, back out with the backwash).
    const e = 0.3;
    const sx = (waterSurface(p.x + e, p.z) - waterSurface(p.x - e, p.z)) / (2 * e);
    const sz = (waterSurface(p.x, p.z + e) - waterSurface(p.x, p.z - e)) / (2 * e);
    const push = m * g * 0.8 * sub;
    // Water drag: heavy on the way down, gentler sideways.
    const drag = Math.min(1, dt * 6 * sub), dragY = Math.min(1, dt * 9 * sub);
    this.rb.applyImpulse({
      x: (-sx * push) * dt - v.x * m * drag,
      y: lift * dt - v.y * m * dragY,
      z: (-sz * push) * dt - v.z * m * drag,
    }, true);
    const w = this.rb.angvel(), k = Math.max(0, 1 - dt * 3 * sub);
    this.rb.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
  }

  postStep() {
    const t = this.rb.translation();
    this.pos.set(t.x, t.y, t.z);
    const v = this.rb.linvel();
    const prevVy = this.vel.y;
    this.vel.set(v.x, v.y, v.z);
    // Bounces off the net/posts squash the ball too.
    if (Math.abs(prevVy - v.y) > 4 && this.pos.y > 0.8) this.impact(new THREE.Vector3(0, 1, 0), Math.abs(prevVy - v.y));
    if (this.fire > 0) this.fire = Math.max(0, this.fire - 1 / 60);
    if (this.hot > 0) this.hot = Math.max(0, this.hot - 1 / 60);
  }

  updateVisual(dt, alpha, camera) {
    const p = this.group.position.lerpVectors(this.prevPos, this.pos, alpha);
    this.squash.step(dt, 1);
    const s = clamp(this.squash.x, 0.6, 1.3);
    this.squashG.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.squashNormal);
    this.squashG.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
    const r = this.rb.rotation();
    this.spinG.quaternion.copy(this.squashG.quaternion).invert().multiply(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    this.mat.emissiveIntensity = this.fire > 0 ? 1.4 + Math.sin(this.game.clock * 30) * 0.4 : this.hot > 0 ? 0.45 : 0;

    // Trail.
    const speed = this.vel.length();
    const want = this.fire > 0 || this.hot > 0 ? 1 : clamp((speed - 9) / 9, 0, 0.8);
    this.trailOpacity += (want - this.trailOpacity) * Math.min(1, dt * 10);
    this.trailMat.uniforms.uOpacity.value = this.trailOpacity;
    this.trailMat.uniforms.uColor.value.set(this.fire > 0 ? '#ff7a2a' : this.hot > 0 ? '#ffb347' : '#fff1d0');
    if ((this.fire > 0 || this.hot > 0) && dt > 0 && Math.random() < 0.6) this.game.fx.sparkleTrail(p.clone(), this.fire > 0 ? '#ff8a3a' : '#ffc66b');
    if (dt > 0) { this.trailPts.pop(); this.trailPts.unshift(p.clone()); }
    const pos = this.trail.geometry.attributes.position, a = this.trail.geometry.attributes.alpha;
    const view = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (let i = 0; i < TRAIL; i++) {
      const cur = this.trailPts[i], nxt = this.trailPts[Math.min(TRAIL - 1, i + 1)];
      view.subVectors(cur, camera.position).normalize();
      side.subVectors(cur, nxt).cross(view).normalize();
      const w = this.radius * (1 - i / TRAIL) * (this.fire > 0 ? 1.3 : 0.85);
      pos.setXYZ(i * 2, cur.x + side.x * w, cur.y + side.y * w, cur.z + side.z * w);
      pos.setXYZ(i * 2 + 1, cur.x - side.x * w, cur.y - side.y * w, cur.z - side.z * w);
      const fade = 1 - i / TRAIL;
      a.setX(i * 2, fade * fade); a.setX(i * 2 + 1, fade * fade);
    }
    pos.needsUpdate = true; a.needsUpdate = true;
    this.trail.visible = this.trailOpacity > 0.02;
  }

  dispose() {
    this.alive = false;
    this.game.scene.remove(this.group, this.trail);
    this.trail.geometry.dispose();
    this.mesh.geometry.dispose();
    this.game.physics.world.removeRigidBody(this.rb);
  }
}
