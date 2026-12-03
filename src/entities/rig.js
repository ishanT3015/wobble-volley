// The visual layer of a character. The physics core moves first; everything here follows it through springs:
// body pose → limbs (overshoot = follow-through) → upper-body bend → head bobble → belly/cheek jiggle → ears/tail.
import * as THREE from 'three';
import { CHAR, LOOK } from '../core/config.js';
import { Spring, Spring3, clamp } from '../core/math.js';
import { toonFromStandard, addRim, RAMP_CEL } from '../render/toon.js';
import { createSoftState, bindSoft, softDepthMaterials } from '../render/softbody.js';
import { markFigure } from '../render/paint.js';
import { computeFurMasks, growFur, furQualityStep } from '../render/fur.js';
import { LOOKS, FUR_STYLES, FUR_MATERIALS, FUR_EXTRA, FUR_SKIP, baseName } from './looks.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _e = new THREE.Euler();
const DOWN = new THREE.Vector3(0, -1, 0);

const limbSprings = (k, c) => ({ x: new Spring(k, c), z: new Spring(k, c) });

export class Rig {
  constructor(def, teamColor, opts = {}) {
    this.def = def;
    this.feel = def.feel;
    this.root = new THREE.Group();
    this.offset = new THREE.Group();
    this.offset.position.y = -CHAR.centerHeight;
    this.squashG = new THREE.Group();
    this.poseG = new THREE.Group();
    this.inner = new THREE.Group();
    this.inner.position.y = -CHAR.centerHeight;
    this.root.add(this.offset);
    this.offset.add(this.squashG);
    this.squashG.add(this.poseG);
    this.poseG.add(this.inner);

    const model = this.model = def.template.clone(true);
    this.inner.add(model);
    const find = n => model.getObjectByName(n);
    this.bodyRig = find('BodyRig');
    this.arms = [find('Arm_L'), find('Arm_R')];
    this.legs = [find('Leg_L'), find('Leg_R')];
    this.ears = [find('Ear_L'), find('Ear_R')].filter(Boolean);
    this.tail = find('TailRig');
    this.rest = new Map();
    for (const n of [...this.arms, ...this.legs, ...this.ears, this.tail].filter(Boolean)) this.rest.set(n, n.rotation.clone());
    // Plush body skinning: each limb's skin matrix is its node's current rig-space matrix · restBindInv.
    this.skin = def.plush?.limbs.map(l => ({ node: find(l.node), restBindInv: l.restBindInv })) || [];

    // Face bits we animate (scale only — the design itself stays untouched).
    this.eyes = []; this.tongue = null; this.mouth = null;
    model.traverse(o => {
      if (!o.isMesh) return;
      if (/^Eye(Shine)?-?\d|^Eye\d|^Eye-/.test(o.name) || (o.name.startsWith('Eye') && !o.name.startsWith('EyePatch'))) this.eyes.push({ o, sy: o.scale.y });
      if (o.name === 'Tongue') this.tongue = { o, s: o.scale.clone() };
      if (o.name === 'Mouth') this.mouth = { o, s: o.scale.clone() };
    });

    // Materials: soft toon conversion, the v4 colours (TEAM parts take the team colour), per-mesh soft-body
    // binding, and shell fur on the furry parts.
    this.soft = createSoftState();
    this.soft.uHead.value.w = def.measure.neck;
    this.meshes = [];
    model.updateMatrixWorld(true);
    const look = LOOKS[def.id];
    const style = { ...FUR_STYLES[look.fur], ...look.furOverrides };
    this.furStyle = style;
    this.furForce = { value: new THREE.Vector3() };
    this.furLod = { uFurStep: { value: 1 } };
    this.furLevel = 1;
    const all = [];
    model.traverse(o => { if (o.isMesh) all.push(o); });
    const furry = o => !FUR_SKIP.test(o.name) && (FUR_MATERIALS.includes(baseName(o.material.name)) || FUR_EXTRA.test(o.name));
    const restInv = this.bodyRig.matrixWorld.clone().invert();
    const toRest = o => new THREE.Matrix4().multiplyMatrices(restInv, o.matrixWorld);
    if (LOOK.fur) def.furMasks ||= computeFurMasks(all.filter(furry), all.filter(o => !furry(o)), toRest, style.len);
    const white = new THREE.Color('#ffffff');
    const ws = new THREE.Vector3();
    for (const o of all) {
      // Tiny details (eyes, noses, fingers, frills) don't need to draw into the shadow map.
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      o.getWorldScale(ws);
      o.castShadow = o.geometry.boundingSphere.radius * Math.max(ws.x, ws.y, ws.z) > 0.16;
      o.receiveShadow = true;
      const src = o.material;
      const key = baseName(src.name);
      const paint = m => {
        if (key === 'TEAM') m.color.set(teamColor);
        else if (look.colors[key]) { m.vertexColors = false; m.color.set(look.colors[key]); }
        if (key === 'LENS') { m.emissive.set('#3fb8c4'); m.emissiveIntensity = 0.25; }
        // Brows sit on top of the fur: a deeper shade reads as a marking, not a sticker.
        if (/^Brow/.test(o.name)) look.brow ? m.color.set(look.brow) : m.color.multiplyScalar(0.22);
        return m;
      };
      // Painted look: crisp two-tone anime shading; otherwise the soft plush ramp under the fur.
      const mat = paint(toonFromStandard(src, LOOK.painted ? RAMP_CEL : undefined));
      addRim(mat, key === 'INK' ? 0.15 : 0.9);
      const plush = o.name === 'PlushBody';
      const perMesh = { uToRig: { value: new THREE.Matrix4() }, uFromRig: { value: new THREE.Matrix4() }, skin: plush };
      bindSoft(mat, this.soft, perMesh, true);
      markFigure(mat);
      o.material = mat;
      const { depth, distance } = softDepthMaterials(this.soft, perMesh);
      o.customDepthMaterial = depth;
      o.customDistanceMaterial = distance;
      this.meshes.push({ o, perMesh });
      if (LOOK.fur && furry(o)) {
        const shellMat = paint(toonFromStandard(src));
        const tip = look.tips?.[key] ? new THREE.Color(look.tips[key]) : shellMat.color.clone().lerp(white, 0.4);
        addRim(shellMat, 1.15);
        if (plush) shellMat.defines = { ...shellMat.defines, FUR_VTIP: '' };
        bindSoft(shellMat, this.soft, perMesh, 'cheap');
        const len = /^EarInner/.test(o.name) ? { ...style, len: style.len * 0.5 } : style;
        growFur(o, shellMat, len, toRest(o), this.furForce, tip, def.furMasks.get(o.geometry), this.furLod);
        // The skin under the fur reads as the shadowed roots.
        mat.color.multiplyScalar(0.7 + style.root * 0.25);
      }
    }

    const f = this.feel;
    this.sp = {
      pitch: new Spring(230, 18), roll: new Spring(230, 18), twist: new Spring(190, 15), lift: new Spring(280, 20),
      arms: f.flipper ? [limbSprings(120, 7), limbSprings(120, 7)] : [limbSprings(165, 10.5), limbSprings(165, 10.5)],
      legs: [limbSprings(320, 22), limbSprings(320, 22)],
      head: new Spring3(95 / Math.sqrt(f.jiggle), 7),
      bend: new Spring3(150, 9.5),
      belly: new Spring3(115 / f.jiggle, 5.5),
      cheeks: new Spring3(160, 7),
      ears: this.ears.map(() => limbSprings(85, 4.8)),
      tail: { x: new Spring(60, 4.2), y: new Spring(60, 4.2) },
      fur: new Spring3(70, 5.5),
      squash: new Spring(230, 11, 1),
      tilt: new Spring(140, 11, 0),
    };
    this.yaw = 0;
    this.blinkTimer = 2 + Math.random() * 3;
    this.blink = 0;
    this.time = Math.random() * 10;
    this.tiltFrom = new THREE.Quaternion();
    this.parts = {};
    this.opacity = 1;
    // Sprig's bubble exists from the start (hidden) so its shader is compiled before the first match, not mid-rally.
    if (def.id === 'sprig') { this.showBubble(true); this.showBubble(false); }
  }

  // Impulses from game events: they excite springs which then rebound and settle.
  impulse(kind, s = 1) {
    const sp = this.sp, j = this.feel.jiggle;
    if (kind === 'land') { sp.squash.kick(-3.6 * s); sp.belly.kick(0, -0.9 * s * j, 0); sp.cheeks.kick(0, -0.5 * s, 0); sp.head.kick(0.9 * s, 0, 0); sp.ears.forEach((e, i) => e.z.kick((i ? -1 : 1) * 4 * s)); }
    if (kind === 'jump') { sp.squash.kick(2.6 * s); sp.belly.kick(0, -0.5 * s * j, 0); sp.ears.forEach(e => e.x.kick(-4 * s)); sp.tail.x.kick(-3 * s); }
    if (kind === 'hit') { sp.belly.kick(0, 0, -0.8 * s * j); sp.cheeks.kick((Math.random() - 0.5) * s, 0.4 * s, 0); sp.head.kick(-1.6 * s, (Math.random() - 0.5) * 2 * s, 0); sp.squash.kick(-1.6 * s); }
    if (kind === 'bonk') { sp.head.kick(-2.6 * s, (Math.random() - 0.5) * 3 * s, (Math.random() - 0.5) * 2 * s); sp.squash.kick(-2.2 * s); sp.cheeks.kick(0, -0.8 * s, 0); }
    if (kind === 'launch') { sp.squash.kick(4 * s); sp.belly.kick(0, -1.2 * s * j, 0); sp.ears.forEach(e => e.x.kick(-6 * s)); }
    if (kind === 'swing') { sp.belly.kick((Math.random() - 0.5) * 0.4 * s * j, 0, 0.4 * s * j); sp.head.kick(0, 0, (Math.random() - 0.5) * 2 * s); }
  }

  update(dt, ch, alpha) {
    if (dt <= 0) { this.syncMatrices(); return; }
    this.time += dt;
    const sp = this.sp, pose = ch.pose, feel = this.feel;

    // Root: physics centre + (ragdoll tilt) + facing yaw.
    this.root.position.lerpVectors(ch.prevCenter, ch.center, alpha);
    this.yaw = ch.facing;
    const yawQ = _q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, this.yaw);
    if (ch.ragdoll) {
      this.root.quaternion.copy(ch.bodyQuat).multiply(yawQ);
      this.tiltFrom.copy(ch.bodyQuat);
    } else if (ch.getup > 0) {
      // Flop back upright with a little overshoot.
      const t = 1 - ch.getup / ch.getupTime;
      const e = clamp(1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2), 0, 1.08);
      _qi.identity();
      this.root.quaternion.copy(this.tiltFrom).slerp(_qi, e).multiply(yawQ);
    } else {
      this.root.quaternion.copy(yawQ);
    }

    // Accelerations in the character's own frame drive the lagging layers.
    const a = ch.accelLocal;
    const j = feel.jiggle;
    sp.pitch.step(dt, pose.pitch);
    sp.roll.step(dt, pose.roll);
    sp.twist.step(dt, pose.twist);
    sp.lift.step(dt, pose.lift);
    this.poseG.position.y = CHAR.centerHeight + sp.lift.x;
    const er = ch.extraRot;
    this.poseG.rotation.set(sp.pitch.x + er.x, sp.twist.x + er.y, sp.roll.x + er.z, 'YXZ');

    // Squash & stretch, volume preserving, pivot at the feet.
    sp.squash.step(dt, pose.squash);
    const sy = clamp(sp.squash.x, 0.62, 1.42);
    const sxz = 1 / Math.sqrt(sy);
    this.squashG.scale.set(sxz, sy, sxz);

    // Limbs: targets from the move/locomotion, plus flailing, all through springs.
    const limp = pose.limp;
    let gx = 0, gy = -1, gz = 0;
    if (limp > 0) {
      _v.copy(DOWN).applyQuaternion(_qi.copy(this.root.quaternion).invert());
      gx = _v.x; gy = _v.y; gz = _v.z;
    }
    const t = this.time;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const arm = pose.arms[i], leg = pose.legs[i];
      let ax = arm.x, az = arm.z, lx = leg.x, lz = leg.z;
      if (limp > 0) {
        const droopZ = Math.asin(clamp(gx, -1, 1)), droopX = Math.atan2(-gz, -gy);
        ax += (droopX - ax) * limp; az += (droopZ - az) * limp;
        lx += (droopX * 0.6 - lx) * limp; lz += (droopZ * 0.5 - lz) * limp;
      }
      if (pose.flail > 0) {
        const f = pose.flail;
        ax += Math.sin(t * 17 + i * 2.1) * 1.3 * f - 0.6 * f;
        az += side * (0.9 + Math.sin(t * 13 + i) * 0.7) * f;
        lx += Math.sin(t * 15 + i * 3) * 0.9 * f;
      }
      const sa = sp.arms[i], sl = sp.legs[i];
      sa.x.step(dt, ax); sa.z.step(dt, az);
      sl.x.step(dt, lx); sl.z.step(dt, lz);
      const ra = this.rest.get(this.arms[i]), rl = this.rest.get(this.legs[i]);
      this.arms[i].rotation.set(ra.x + sa.x.x, ra.y, ra.z + sa.z.x);
      this.legs[i].rotation.set(rl.x + sl.x.x, rl.y, rl.z + sl.z.x);
    }

    // Layered secondary motion.
    sp.bend.step(dt, -a.x * 0.0075 * j, -a.y * 0.0035 * j, -a.z * 0.0075 * j);
    sp.bend.limit(0.28);
    sp.head.step(dt, pose.headPitch - a.z * 0.011, a.x * 0.011 + pose.headRoll, pose.headTwist);
    sp.head.limit(0.55);
    sp.belly.step(dt, -a.x * 0.004 * j, -a.y * 0.0045 * j, -a.z * 0.004 * j);
    sp.belly.limit(0.16 * j);
    sp.cheeks.step(dt, -a.x * 0.002, -a.y * 0.003, 0);
    sp.cheeks.limit(0.08);
    const s = this.soft;
    s.uBend.value.set(sp.bend.x, sp.bend.y, sp.bend.z);
    s.uHead.value.x = sp.head.x; s.uHead.value.y = sp.head.y; s.uHead.value.z = sp.head.z;
    s.uBelly.value.set(sp.belly.x, sp.belly.y, sp.belly.z);
    s.uCheeks.value.set(sp.cheeks.x, sp.cheeks.y, sp.cheeks.z);

    // Ears flop with acceleration; tails wag and lag.
    this.ears.forEach((ear, i) => {
      const side = i ? -1 : 1, e = sp.ears[i], k = feel.ears;
      const droop = limp * 0.9 + pose.earDroop;
      e.x.step(dt, (-a.z * 0.02 - Math.abs(a.y) * 0.004) * k + Math.sin(t * 2 + i) * 0.03);
      e.z.step(dt, (side * (Math.abs(a.y) * 0.012 + droop) - a.x * 0.015) * k);
      const r = this.rest.get(ear);
      ear.rotation.set(r.x + clamp(e.x.x, -0.9, 0.9), r.y, r.z + clamp(e.z.x, -1.1, 1.1));
    });
    if (this.tail) {
      const tk = feel.tail;
      sp.tail.x.step(dt, (a.z * 0.012 - a.y * 0.008) * tk + pose.tailLift);
      sp.tail.y.step(dt, clamp(a.x * 0.02 + ch.turnRate * 0.025, -0.45, 0.45) * tk + Math.sin(t * pose.wagSpeed) * pose.wag);
      const r = this.rest.get(this.tail);
      this.tail.rotation.set(r.x + clamp(sp.tail.x.x, -0.7, 0.7), r.y + clamp(sp.tail.y.x, -0.6, 0.6), r.z);
    }

    // Fur swings against the motion and settles with a little overshoot.
    const sw = this.furStyle.sway;
    sp.fur.step(dt, -a.x * 0.022 * sw + Math.sin(t * 1.7) * 0.05, -a.y * 0.014 * sw, -a.z * 0.022 * sw + Math.cos(t * 1.3) * 0.05);
    sp.fur.limit(0.9);

    if (this.bubble?.visible) this.bubble.material.uniforms.uTime.value = t;

    // Face: blinks, squints, tongue-out bonks, effort mouth.
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) { this.blink = 0.14; this.blinkTimer = 2 + Math.random() * 3.5; }
    this.blink = Math.max(0, this.blink - dt);
    const open = Math.min(pose.eyes, this.blink > 0 ? 0.12 : 1);
    for (const e of this.eyes) e.o.scale.y = e.sy * Math.max(0.1, open);
    if (this.tongue) this.tongue.o.scale.set(this.tongue.s.x * (1 + pose.tongue * 1.2), this.tongue.s.y * (1 + pose.tongue * 3.5), this.tongue.s.z * (1 + pose.tongue * 2));
    if (this.mouth) this.mouth.o.scale.set(this.mouth.s.x * (1 + pose.mouth * 0.4), this.mouth.s.y * (1 + pose.mouth * 3), this.mouth.s.z);

    this.syncMatrices();
  }

  syncMatrices() {
    this.root.updateMatrixWorld(true);
    _m.copy(this.bodyRig.matrixWorld).invert();
    for (const { o, perMesh } of this.meshes) {
      perMesh.uToRig.value.multiplyMatrices(_m, o.matrixWorld);
      perMesh.uFromRig.value.copy(perMesh.uToRig.value).invert();
    }
    const limbs = this.soft.uLimb.value;
    this.skin.forEach((s, i) => limbs[i].multiplyMatrices(_m, s.node.matrixWorld).multiply(s.restBindInv));
    // Gravity in the body's own frame (so a tumbling ragdoll's fur still hangs down) plus the swing.
    const f = this.sp.fur;
    _v.set(0, -1, 0).transformDirection(_m).multiplyScalar(this.furStyle.droop);
    this.furForce.value.set(_v.x + f.x, _v.y + f.y, _v.z + f.z);
  }

  // World-space contact points for the ball, read from the rendered pose (what you see is what hits).
  readParts(out) {
    const m = this.def.measure;
    const body = this.bodyRig.matrixWorld;
    const set = (name, node, x, y, z, r) => {
      const p = out[name] || (out[name] = { pos: new THREE.Vector3(), prev: new THREE.Vector3(), r, vel: new THREE.Vector3() });
      p.pos.set(x, y, z).applyMatrix4(node.matrixWorld);
      p.r = r * this.root.scale.x;
    };
    set('head', this.bodyRig, m.headCenter.x, m.headCenter.y, m.headCenter.z + 0.04, m.headRadius);
    set('body', this.bodyRig, 0, 0.92, 0.14, 0.55);
    set('butt', this.bodyRig, 0, 0.6, -0.34, 0.44);
    set('handL', this.arms[0], -0.13, -0.52, 0.06, 0.27);
    set('handR', this.arms[1], 0.13, -0.52, 0.06, 0.27);
    set('footL', this.legs[0], 0, -0.27, 0.2, 0.27);
    set('footR', this.legs[1], 0, -0.27, 0.2, 0.27);
    void body;
    return out;
  }

  setVisible(v) { this.root.visible = v; }

  // Fur detail by camera distance: far characters are small on screen, so they draw every 2nd or 3rd layer.
  // A metre of hysteresis keeps it from flickering at the boundaries.
  setFurDistance(d) {
    const up = [13, 21], lv = this.furLevel;
    let want = d < up[0] ? 1 : d < up[1] ? 2 : 3;
    if (want > lv && d < up[lv - 1] + 1) want = lv;
    if (want < lv && d > up[want - 1] - 1) want = lv;
    this.furLevel = want;
    this.furLod.uFurStep.value = want * furQualityStep();
  }

  // Soap bubble (Sprig's float): thin-film rainbow fresnel, wobbling as it drifts.
  showBubble(on) {
    if (on && !this.bubble) {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 } },
        vertexShader: `uniform float uTime; varying vec3 vN; varying vec3 vV;
          void main(){ vec3 p = position * (1.0 + 0.04 * sin(uTime * 7.0 + position.y * 4.0));
            vec4 mv = modelViewMatrix * vec4(p, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uTime; varying vec3 vN; varying vec3 vV;
          void main(){ float f = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 1e-4, 1.0), 2.2);
            vec3 film = 0.5 + 0.5 * cos(6.2831 * (f * 1.6 + uTime * 0.2 + vec3(0.0, 0.33, 0.67)));
            gl_FragColor = vec4(film * f * 0.9 + vec3(0.04), 1.0); }`,
      });
      this.bubble = new THREE.Mesh(new THREE.SphereGeometry(1.2, 32, 20), mat);
      this.bubble.position.y = 0.25;
      this.root.add(this.bubble);
    }
    if (this.bubble) this.bubble.visible = on;
  }
}
