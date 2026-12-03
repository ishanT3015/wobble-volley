// Marks in the sand: paw prints behind every plush, long dents where someone dived or tumbled, and a crater
// wherever the ball comes down. They are stamped into a top-down "dent map" on the GPU (no canvas uploads)
// and the sand shader lights them with the sun, so they read as real hollows and ridges.
//   R = how deep the dent is, G = how much sand is piled up as a rim.
// Stamps use MAX blending (walking the same line twice doesn't dig a trench); every quarter second the whole
// map is lowered by one step, so a mark fades away over about a minute.
import * as THREE from 'three';

// Region of sand that holds marks: the court and a margin around it.
export const MARKS_BOX = { x0: -15, z0: -10, w: 30, h: 20 };
const RES_X = 2048, RES_Y = Math.round(RES_X * MARKS_BOX.h / MARKS_BOX.w);
const POOL = 48;
const FADE_EVERY = 0.25; // seconds per fade step (1/255 of full depth)

// Shared with the sand material (built before the marks exist); SandMarks fills in the texture.
export const MARKS_UNIFORMS = {
  uMarks: { value: null },
  uMarksBox: { value: new THREE.Vector4(MARKS_BOX.x0, MARKS_BOX.z0, 1 / MARKS_BOX.w, 1 / MARKS_BOX.h) },
  uMarksTexel: { value: new THREE.Vector2(1 / RES_X, 1 / RES_Y) },
};

const STAMP_VERT = 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
// Shapes, in a stamp's own square (-1..1), the long axis along +y (the way it was travelling).
const STAMP_FRAG = /* glsl */`
  uniform float uType, uDepth, uSeed;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float ell(vec2 p, vec2 c, vec2 r) { return length((p - c) / r); }
  void main() {
    vec2 p = vUv;
    float dent = 0.0, rim = 0.0;
    if (uType < 0.5) {
      // Plush paw: one soft rounded hollow, a little wider at the toes, sand pushed up round the heel.
      float pad = ell(p, vec2(0.0, -0.05), vec2(0.62 + 0.12 * smoothstep(-0.6, 0.6, p.y), 0.78));
      dent = 1.0 - smoothstep(0.45, 1.0, pad);
      // Three faint toe dimples inside the front of the hollow.
      for (int i = 0; i < 3; i++) {
        float a = (float(i) - 1.0) * 0.6;
        vec2 c = vec2(sin(a) * 0.42, 0.42 + cos(a) * 0.12);
        dent = max(dent, (1.0 - smoothstep(0.3, 1.0, ell(p, c, vec2(0.2, 0.22)))) * 1.0);
      }
      rim = (1.0 - smoothstep(0.0, 0.25, abs(pad - 1.08))) * 0.7 * smoothstep(0.3, -0.4, p.y);
    } else if (uType < 1.5) {
      // Ball crater: a bowl with a raised lip and a few clods thrown out.
      float r = length(p);
      dent = 1.0 - smoothstep(0.15, 0.62, r);
      rim = (1.0 - smoothstep(0.0, 0.16, abs(r - 0.7))) * 0.9;
      float ang = atan(p.y, p.x);
      float spray = step(0.72, hash(vec2(floor(ang * 3.0 + uSeed * 10.0), uSeed)));
      rim = max(rim, spray * (1.0 - smoothstep(0.0, 0.12, abs(r - 0.86))) * 0.6);
    } else {
      // Slide: a long trough raked by fur and paws, ridges along both sides, a heap at the end.
      float x = abs(p.x);
      float along = smoothstep(-1.0, -0.75, p.y) * (1.0 - smoothstep(0.75, 1.0, p.y));
      float streak = 0.75 + 0.25 * sin(p.x * 22.0 + uSeed * 6.0);
      dent = (1.0 - smoothstep(0.45, 0.8, x)) * along * streak;
      rim = (1.0 - smoothstep(0.0, 0.15, abs(x - 0.86))) * along * 0.7;
      rim = max(rim, (1.0 - smoothstep(0.0, 0.3, length(vec2(p.x * 0.8, p.y - 0.88)))) * 0.8);
    }
    gl_FragColor = vec4(dent * uDepth, rim * uDepth, 0.0, 1.0);
  }`;

export class SandMarks {
  constructor(renderer) {
    this.renderer = renderer; // THREE.WebGLRenderer
    this.target = new THREE.WebGLRenderTarget(RES_X, RES_Y, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.target.texture.generateMipmaps = false;
    const B = MARKS_BOX;
    // Looking straight down the stamp plane: x = world x, y = world z.
    this.camera = new THREE.OrthographicCamera(B.x0, B.x0 + B.w, B.z0 + B.h, B.z0, -1, 1);
    this.scene = new THREE.Scene();
    const geo = new THREE.PlaneGeometry(1, 1);
    this.pool = [];
    for (let i = 0; i < POOL; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uType: { value: 0 }, uDepth: { value: 1 }, uSeed: { value: 0 } },
        vertexShader: STAMP_VERT, fragmentShader: STAMP_FRAG,
        depthTest: false, depthWrite: false, transparent: true,
        blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      });
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.frustumCulled = false;
      this.scene.add(m);
      this.pool.push(m);
    }
    // Fade: subtract one step from the whole map.
    this.fadeScene = new THREE.Scene();
    const fade = new THREE.Mesh(new THREE.PlaneGeometry(B.w, B.h), new THREE.MeshBasicMaterial({
      color: new THREE.Color(1 / 255, 1 / 255, 0), depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.ReverseSubtractEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    fade.position.set(B.x0 + B.w / 2, B.z0 + B.h / 2, 0);
    this.fadeScene.add(fade);
    this.queue = [];
    this.fadeT = 0;
    this.needsClear = true;
    MARKS_UNIFORMS.uMarks.value = this.target.texture;
    this._clear = new THREE.Color();
    this.tracks = new Map(); // character → { x, z, foot }
  }

  // type: 0 paw, 1 crater, 2 slide. angle: travel direction in the ground plane (atan2(dx, dz)).
  stamp(type, x, z, angle, width, length, depth = 1) {
    const B = MARKS_BOX;
    if (x < B.x0 + 0.5 || x > B.x0 + B.w - 0.5 || z < B.z0 + 0.5 || z > B.z0 + B.h - 0.5) return;
    if (this.queue.length >= POOL) return;
    this.queue.push({ type, x, z, angle, width, length, depth });
  }

  clear() { this.needsClear = true; this.tracks.clear(); this.wipeT = null; }

  // Fresh sand for the next rally: after `delay` seconds (time to see where the winning ball landed),
  // everything fades out over `duration`.
  wipe(delay = 1.1, duration = 1.2) { this.wipeT = -delay; this.wipeDur = duration; }

  // Watch the plushies and leave prints as they go.
  track(characters, groundY) {
    for (const ch of characters) {
      const c = ch.center;
      let t = this.tracks.get(ch);
      if (!t) { t = { x: c.x, z: c.z, foot: 1, slide: null }; this.tracks.set(ch, t); }
      const dx = c.x - t.x, dz = c.z - t.z, d = Math.hypot(dx, dz);
      const onSand = c.y - groundY(c.x, c.z) < 1.25;
      const s = ch.def?.scale ?? 1;
      const sliding = onSand && (ch.state === 'dive' && ch.grounded || ch.state === 'ragdoll' && c.y - groundY(c.x, c.z) < 0.75);
      if (sliding) {
        // A trough laid in overlapping pieces between where we were and where we are.
        if (d > 0.22) {
          const ang = Math.atan2(dx, dz);
          this.stamp(2, t.x + dx / 2, t.z + dz / 2, ang, 0.75 * s, d + 0.5, 0.9);
          t.x = c.x; t.z = c.z;
        }
        continue;
      }
      const stride = 0.42 * s;
      if (!ch.grounded || !onSand || ch.state === 'held' || ch.state === 'carried') { if (d > stride * 3) { t.x = c.x; t.z = c.z; } continue; }
      if (d < stride) continue;
      const ang = Math.atan2(dx, dz);
      t.foot = -t.foot;
      const side = 0.14 * s * t.foot;
      const px = c.x + Math.cos(ang) * side, pz = c.z - Math.sin(ang) * side;
      this.stamp(0, px, pz, ang, 0.32 * s, 0.4 * s, d > stride * 1.8 ? 1 : 0.85);
      t.x = c.x; t.z = c.z;
    }
  }

  update(dt) {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget(), prevAuto = r.autoClear;
    let drew = false;
    if (this.needsClear) {
      const alpha = r.getClearAlpha();
      r.getClearColor(this._clear);
      r.setRenderTarget(this.target);
      r.setClearColor(0x000000, 1);
      r.clear(true, false, false);
      r.setClearColor(this._clear, alpha);
      this.needsClear = false;
      drew = true;
    }
    this.fadeT += dt;
    r.autoClear = false;
    const fadeMat = this.fadeScene.children[0].material;
    if (this.wipeT != null) {
      this.wipeT += dt;
      if (this.wipeT > this.wipeDur) { this.wipeT = null; this.needsClear = true; }
      else if (this.wipeT > 0 && dt > 0) {
        const k = Math.max(1 / 255, dt / this.wipeDur);
        fadeMat.color.setRGB(k, k, 0);
        r.setRenderTarget(this.target);
        r.render(this.fadeScene, this.camera);
        drew = true;
      }
    }
    if (this.fadeT >= FADE_EVERY) {
      this.fadeT %= FADE_EVERY;
      fadeMat.color.setRGB(1 / 255, 1 / 255, 0);
      r.setRenderTarget(this.target);
      r.render(this.fadeScene, this.camera);
      drew = true;
    }
    if (this.queue.length) {
      this.queue.forEach((s, i) => {
        const m = this.pool[i];
        m.visible = true;
        m.position.set(s.x, s.z, 0);
        // Plane's +y is the stamp's "forward"; ground angle 0 points along +z, which is +y on this plane.
        m.rotation.set(0, 0, -s.angle);
        m.scale.set(s.width, s.length, 1);
        m.material.uniforms.uType.value = s.type;
        m.material.uniforms.uDepth.value = s.depth;
        m.material.uniforms.uSeed.value = Math.random();
      });
      r.setRenderTarget(this.target);
      r.render(this.scene, this.camera);
      for (let i = 0; i < this.queue.length; i++) this.pool[i].visible = false;
      this.queue.length = 0;
      drew = true;
    }
    if (drew) r.setRenderTarget(prevTarget);
    r.autoClear = prevAuto;
  }
}

// GLSL for the sand material: reads the dent map and lights it with the sun. Call sandMarksShade(world, col).
export const SAND_MARKS_GLSL = /* glsl */`
  uniform sampler2D uMarks; uniform vec4 uMarksBox; uniform vec2 uMarksTexel;
  float marksHeight(vec2 uv) { vec2 m = texture2D(uMarks, uv).rg; return m.g * 0.55 - m.r; }
  vec3 sandMarksShade(vec3 world, vec3 col, vec3 sunDir) {
    vec2 uv = (world.xz - uMarksBox.xy) * uMarksBox.zw;
    if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return col;
    vec2 m = texture2D(uMarks, uv).rg;
    if (m.r + m.g < 0.004) {
      // Cheap early out for untouched sand (also check a neighbour so ridges' sunny sides aren't clipped).
      vec2 m2 = texture2D(uMarks, uv + uMarksTexel * 2.0).rg;
      if (m2.r + m2.g < 0.004) return col;
    }
    vec2 e = uMarksTexel * 1.5;
    float hx = marksHeight(uv + vec2(e.x, 0.0)) - marksHeight(uv - vec2(e.x, 0.0));
    float hz = marksHeight(uv + vec2(0.0, e.y)) - marksHeight(uv - vec2(0.0, e.y));
    // Dents are a few centimetres deep; exaggerate the slope so they read from the camera.
    vec3 n = normalize(vec3(-hx * 7.0, 1.0, -hz * 7.0));
    vec3 L = normalize(sunDir);
    float lit = dot(n, L) - L.y;
    col *= 1.0 + clamp(lit, -0.6, 0.5) * 0.9;
    // The bottom of a hollow is a little cooler and darker; fresh rims a touch brighter.
    col = mix(col, col * vec3(0.84, 0.86, 0.95), clamp(m.r, 0.0, 1.0) * 0.45);
    col += vec3(0.03, 0.025, 0.015) * m.g;
    return col;
  }`;
