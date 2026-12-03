// Premium look tests: each look = scene lighting/material changes + one configurable post pass (depth of field,
// AO, god rays, halation, anamorphic flare, sand glints, haze, cel bands, ink lines, painterly smoothing, clay
// shading, film grade). Preview tool only: loaded into a ?debug page, the game itself is untouched.
//   const L = await import('/tools/looks.js?' + Date.now());  L.apply('film');  L.apply(null);
const g = window.__dbg.g, THREE = window.THREE;
const R = g.renderer, E = g.env;
const ShaderPass = R.grade.constructor;

// ── depth of everything, and depth of the plushies alone (a mask) ──
const mkRT = () => { const t = new THREE.WebGLRenderTarget(4, 4); t.depthTexture = new THREE.DepthTexture(4, 4); return t; };
const depthRT = mkRT(), maskRT = mkRT();
function prepass() {
  const r = R.renderer, w = r.domElement.width, h = r.domElement.height;
  for (const t of [depthRT, maskRT]) if (t.width !== w || t.height !== h) t.setSize(w, h);
  const prev = r.getRenderTarget();
  r.setRenderTarget(depthRT); r.render(R.scene, R.camera);
  const keep = new Set(g.characters.map(c => c.rig.root));
  const hidden = [];
  for (const o of R.scene.children) if (o.visible && !keep.has(o) && !o.isLight) { o.visible = false; hidden.push(o); }
  r.setRenderTarget(maskRT); r.render(R.scene, R.camera);
  for (const o of hidden) o.visible = true;
  r.setRenderTarget(prev);
}

const FRAG = /* glsl */`
uniform sampler2D tDiffuse, tDepth, tMask;
uniform vec2 uRes, uSun; uniform float uTime, uNear, uFar, uSunVis, uFocus;
uniform float uDof, uTilt, uAO, uHal, uGrain, uCA, uVig, uRays, uFlare, uCel, uOutline, uPaint, uPaintNear, uSparkle, uHaze, uPastel, uClay, uPixel, uSoft;
uniform vec3 uLift, uGain, uShadowTint, uHighTint, uHazeCol, uOutlineCol, uHalCol, uRayCol;
uniform float uSat, uCon, uExpo, uGamma;
varying vec2 vUv;
float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
float depthAt(vec2 uv) { return lin(texture2D(tDepth, uv).x); }
float maskAt(vec2 uv) { return 1.0 - step(0.99999, texture2D(tMask, uv).x); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
vec3 sat(vec3 c, float s) { return mix(vec3(lum(c)), c, s); }
vec3 bright(vec2 uv, float th) { vec3 c = texture2D(tDiffuse, uv).rgb; return c * smoothstep(th, th + 0.2, lum(c)); }
float edges(vec2 uv, float w) {
  vec2 px = w / uRes;
  float c = depthAt(uv), l = depthAt(uv - vec2(px.x, 0)), r = depthAt(uv + vec2(px.x, 0)), t = depthAt(uv + vec2(0, px.y)), b = depthAt(uv - vec2(0, px.y));
  float sil = smoothstep(0.04, 0.12, max(max(abs(l - c), abs(r - c)), max(abs(t - c), abs(b - c))) / c);
  float crease = smoothstep(0.015, 0.05, abs(l + r + t + b - 4.0 * c) / c);
  return clamp(max(sil, crease * 0.6) * (1.0 - smoothstep(50.0, 120.0, c)), 0.0, 1.0);
}
void main() {
  vec2 uv = vUv;
  float d0 = depthAt(uv);
  bool sky = d0 > 300.0;
  // HD-2D: chunky pixels on the world beyond the court.
  if (uPixel > 0.0 && d0 > 22.0 && maskAt(uv) < 0.5) { vec2 cell = uPixel / uRes; uv = (floor(uv / cell) + 0.5) * cell; }
  float d = depthAt(uv);
  // Depth of field (+ tilt-shift band): a golden-angle disc whose radius follows the circle of confusion.
  float coc = uDof * smoothstep(0.0, 1.0, abs(d - uFocus) / max(uFocus * 0.55, 1.0)) + uTilt * smoothstep(0.12, 0.45, abs(uv.y - 0.47));
  coc = min(coc, 1.0) * 14.0;
  vec3 c = vec3(0.0); float ws = 0.0;
  for (int i = 0; i < 32; i++) {
    float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 32.0);
    vec2 o = vec2(cos(a), sin(a)) * r * coc / uRes;
    vec2 cu = (uv - 0.5) * uCA * 0.004;
    vec3 s = vec3(texture2D(tDiffuse, uv + o + cu).r, texture2D(tDiffuse, uv + o).g, texture2D(tDiffuse, uv + o - cu).b);
    float w = 1.0 + lum(s) * 2.0 * step(2.0, coc); // bright bokeh blooms a little
    c += s * w; ws += w;
  }
  c /= ws;
  // Painterly smoothing (Kuwahara, 4 sectors) — flattens texture into brush-like patches.
  if (uPaint > 0.0 && !sky) {
    float amt = uPaint * smoothstep(uPaintNear, uPaintNear + 8.0, d) * (1.0 - maskAt(uv) * 0.6);
    if (amt > 0.01) {
      vec3 m0 = vec3(0), m1 = vec3(0), m2 = vec3(0), m3 = vec3(0), s0 = vec3(0), s1 = vec3(0), s2 = vec3(0), s3 = vec3(0);
      for (int j = 0; j <= 3; j++) for (int i = 0; i <= 3; i++) {
        vec2 o = vec2(float(i), float(j)) * 1.6 / uRes;
        vec3 a = texture2D(tDiffuse, uv + vec2(-o.x, -o.y)).rgb, b = texture2D(tDiffuse, uv + vec2(o.x, -o.y)).rgb;
        vec3 e = texture2D(tDiffuse, uv + vec2(-o.x, o.y)).rgb, f = texture2D(tDiffuse, uv + o).rgb;
        m0 += a; s0 += a * a; m1 += b; s1 += b * b; m2 += e; s2 += e * e; m3 += f; s3 += f * f;
      }
      float n = 16.0; vec3 best = m0 / n; float bv = 1e9; vec3 mu, v; float sv;
      mu = m0 / n; v = abs(s0 / n - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
      mu = m1 / n; v = abs(s1 / n - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
      mu = m2 / n; v = abs(s2 / n - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
      mu = m3 / n; v = abs(s3 / n - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
      c = mix(c, best, amt);
    }
  }
  float mask = maskAt(uv);
  // Ambient occlusion from depth: soft contact shadows under and between things.
  if (uAO > 0.0 && !sky && d < 70.0) {
    // Compare neighbours against the local surface plane (depth gradient), so flat ground seen at a
    // grazing angle doesn't shadow itself; only real creases and contact points darken.
    vec2 px = 1.0 / uRes;
    float xp = depthAt(uv + vec2(px.x, 0.0)), xm = depthAt(uv - vec2(px.x, 0.0)), yp = depthAt(uv + vec2(0.0, px.y)), ym = depthAt(uv - vec2(0.0, px.y));
    float gx = abs(xp - d) < abs(d - xm) ? xp - d : d - xm;
    float gy = abs(yp - d) < abs(d - ym) ? yp - d : d - ym;
    float occ = 0.0, rad = clamp(260.0 / d, 5.0, 36.0);
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 2.39996 + hash(uv * uRes) * 6.28, r = sqrt((float(i) + 0.5) / 16.0) * rad;
      vec2 o = vec2(cos(a), sin(a)) * r;
      float diff = (d + gx * o.x + gy * o.y) - depthAt(uv + o * px);
      occ += smoothstep(0.012 * d, 0.05 * d, diff) * (1.0 - smoothstep(0.6, 1.8, diff));
    }
    c *= 1.0 - uAO * clamp(occ / 16.0 * 1.4, 0.0, 0.6) * (1.0 - smoothstep(40.0, 70.0, d));
  }
  // Clay: matte modelling-clay shading on the plushies — thumbprint dents, soft sheen.
  if (uClay > 0.0 && mask > 0.5) {
    vec2 p = uv * uRes / 18.0;
    float h0 = fbm(p), hx = fbm(p + vec2(0.6, 0.0)), hy = fbm(p + vec2(0.0, 0.6));
    vec2 grad = vec2(hx - h0, hy - h0);
    float thumb = fbm(uv * uRes / 38.0);
    float shade = 1.0 + dot(grad, vec2(-0.7, 0.7)) * 0.9 + (thumb - 0.5) * 0.1;
    vec3 clay = sat(c, 0.92) * shade;
    clay += vec3(1.0, 0.9, 0.8) * pow(max(0.0, lum(c) - 0.55), 2.0) * 0.6;
    c = mix(c, clay, uClay);
  }
  // Cel bands on the world (soft 2-tone), the sky stays painted.
  if (uCel > 0.0 && !sky) {
    float L = lum(c);
    float band = smoothstep(0.36, 0.42, L) * 0.3 + smoothstep(0.68, 0.74, L) * 0.18 + 0.66;
    vec3 cel = sat(c / max(L, 1e-3) * band * 0.72, 1.18);
    c = mix(c, cel, uCel);
  }
  if (uOutline > 0.0) { float e = edges(uv, 1.5); c = mix(c, c * uOutlineCol, e * uOutline); }
  // Aerial haze.
  if (uHaze > 0.0) c = mix(c, uHazeCol, uHaze * (1.0 - exp(-d * 0.012)) * (sky ? 0.35 : 1.0));
  // Light: god rays from the sun, halation glow, anamorphic streaks, sand glints.
  if (uRays > 0.0 && uSunVis > 0.0) {
    vec2 dir = (uSun - uv) / 40.0; vec2 p = uv; vec3 acc = vec3(0.0); float decay = 1.0;
    for (int i = 0; i < 40; i++) { p += dir; float skyHere = step(250.0, depthAt(p)); acc += bright(p, 0.6) * skyHere * decay; decay *= 0.965; }
    c += acc / 40.0 * uRays * uRayCol * uSunVis * 2.2;
  }
  if (uHal > 0.0) {
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 24; i++) { float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 24.0) * 28.0; acc += bright(uv + vec2(cos(a), sin(a)) * r / uRes, 0.72); }
    c += acc / 24.0 * uHalCol * uHal;
  }
  if (uFlare > 0.0) {
    vec3 acc = vec3(0.0);
    for (int i = -20; i <= 20; i++) { float t = float(i) / 20.0; acc += bright(uv + vec2(t * 0.22, 0.0), 0.85) * (1.0 - abs(t)); }
    c += acc / 20.0 * vec3(1.0, 0.75, 0.55) * uFlare;
  }
  if (uSparkle > 0.0 && !sky && mask < 0.5 && d < 60.0) {
    vec2 cell = floor(uv * uRes / 9.0);
    float hcell = hash(cell);
    float tw = pow(max(0.0, sin(uTime * 3.0 + hcell * 60.0)), 8.0);
    vec2 f = fract(uv * uRes / 9.0) - 0.5;
    float star = (smoothstep(0.08, 0.0, abs(f.x)) * smoothstep(0.5, 0.0, abs(f.y)) + smoothstep(0.08, 0.0, abs(f.y)) * smoothstep(0.5, 0.0, abs(f.x)));
    c += vec3(1.0, 0.95, 0.85) * star * tw * step(0.975, hcell) * smoothstep(0.55, 0.8, lum(c)) * uSparkle;
  }
  if (uSoft > 0.0) { vec3 acc = vec3(0.0); for (int i = 0; i < 16; i++) { float a = float(i) * 2.39996, r = sqrt((float(i) + 0.5) / 16.0) * 10.0; acc += texture2D(tDiffuse, uv + vec2(cos(a), sin(a)) * r / uRes).rgb; } c = mix(c, max(c, acc / 16.0), uSoft); }
  // Grade.
  c *= uExpo;
  c = uGain * (c + uLift * (1.0 - c));
  c = pow(max(c, 1e-4), vec3(uGamma));
  float L = lum(c);
  c *= mix(uShadowTint, vec3(1.0), smoothstep(0.0, 0.5, L));
  c *= mix(vec3(1.0), uHighTint, smoothstep(0.5, 1.0, L));
  c = sat(c, uSat);
  c = (c - 0.5) * uCon + 0.5;
  c = mix(c, 1.0 - (1.0 - c) * 0.78, uPastel);
  vec2 v = uv - 0.5; c *= 1.0 - uVig * smoothstep(0.3, 0.85, length(v * vec2(1.25, 1.0)));
  c += (hash(uv * uRes + fract(uTime * 7.0) * 100.0) - 0.5) * uGrain * 0.09;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const DEF = {
  uDof: 0, uTilt: 0, uAO: 0, uHal: 0, uGrain: 0, uCA: 0, uVig: 0, uRays: 0, uFlare: 0, uCel: 0, uOutline: 0, uPaint: 0, uPaintNear: 0, uSparkle: 0, uHaze: 0, uPastel: 0, uClay: 0, uPixel: 0, uSoft: 0,
  uLift: [0, 0, 0], uGain: [1, 1, 1], uShadowTint: [1, 1, 1], uHighTint: [1, 1, 1], uHazeCol: [1, 0.85, 0.8], uOutlineCol: [0.3, 0.2, 0.25], uHalCol: [1, 0.45, 0.25], uRayCol: [1, 0.85, 0.6],
  uSat: 1, uCon: 1, uExpo: 1, uGamma: 1,
};
const uniforms = { tDiffuse: { value: null }, tDepth: { value: null }, tMask: { value: null }, uRes: { value: new THREE.Vector2(1920, 1080) }, uSun: { value: new THREE.Vector2() }, uTime: { value: 0 }, uNear: { value: 0.1 }, uFar: { value: 400 }, uSunVis: { value: 0 }, uFocus: { value: 12 } };
for (const [k, v] of Object.entries(DEF)) uniforms[k] = { value: Array.isArray(v) ? new THREE.Vector3(...v) : v };
const pass = new ShaderPass({ uniforms, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: FRAG });
// ShaderPass clones its uniforms (textures included): point the clones at the real depth textures.
pass.uniforms.tDepth.value = depthRT.depthTexture;
pass.uniforms.tMask.value = maskRT.depthTexture;
pass.enabled = false;
R.composer.addPass(pass);

// ── scene state we touch, so every look starts from the original ──
const furMats = [], furMeshes = [];
const scanFur = () => { furMats.length = 0; furMeshes.length = 0; R.scene.traverse(o => { if (o.name.endsWith('_Fur')) { furMeshes.push(o); if (o.material?.userData?.fur) furMats.push(o.material.userData.fur); } }); };
const snap = () => ({
  expo: R.renderer.toneMappingExposure,
  hemi: [E.hemi.color.clone(), E.hemi.groundColor.clone(), E.hemi.intensity], key: [E.key.color.clone(), E.key.intensity, E.key.shadow.radius], fill: [E.sunFill.color.clone(), E.sunFill.intensity],
  bloom: [R.bloom.strength, R.bloom.threshold, R.bloom.radius], grade: [R.grade.uniforms.uSaturation.value, R.grade.uniforms.uWarmth.value, R.grade.uniforms.uVignette.value],
  sky: Object.fromEntries(Object.entries(E.skyUniforms).filter(([, u]) => u.value?.isVector3).map(([k, u]) => [k, u.value.clone()])),
  fog: [E.scene.fog.color.clone(), E.scene.fog.near, E.scene.fog.far],
});
let base = null;
function restore() {
  if (!base) return;
  R.renderer.toneMappingExposure = base.expo;
  E.hemi.color.copy(base.hemi[0]); E.hemi.groundColor.copy(base.hemi[1]); E.hemi.intensity = base.hemi[2];
  E.key.color.copy(base.key[0]); E.key.intensity = base.key[1]; E.key.shadow.radius = base.key[2];
  E.sunFill.color.copy(base.fill[0]); E.sunFill.intensity = base.fill[1];
  [R.bloom.strength, R.bloom.threshold, R.bloom.radius] = base.bloom;
  [R.grade.uniforms.uSaturation.value, R.grade.uniforms.uWarmth.value, R.grade.uniforms.uVignette.value] = base.grade;
  for (const [k, v] of Object.entries(base.sky)) E.skyUniforms[k].value.copy(v);
  E.scene.fog.color.copy(base.fog[0]); E.scene.fog.near = base.fog[1]; E.scene.fog.far = base.fog[2];
  for (const m of furMeshes) m.visible = true;
  for (const f of furMats) { if (f.__glow !== undefined) f.uFurGlow.value = f.__glow; }
}

const V = (r, g_, b) => new THREE.Vector3(r, g_, b);
const furGlow = k => { for (const f of furMats) { f.__glow ??= f.uFurGlow.value; f.uFurGlow.value = f.__glow * k; } };
const noFur = () => { for (const m of furMeshes) m.visible = false; };

export const LOOKS = {
  film: {
    label: 'GOLDEN-HOUR FILM',
    scene() { R.renderer.toneMappingExposure = 1.04; E.key.color.set('#ffd29c'); E.key.intensity = 2.3; E.hemi.intensity = 0.95; R.bloom.strength = 0.32; },
    post: { uDof: 0.55, uHal: 0.55, uFlare: 0.35, uGrain: 0.75, uCA: 0.6, uVig: 0.38, uAO: 0.35, uLift: [0.035, 0.03, 0.045], uShadowTint: [0.86, 0.97, 1.04], uHighTint: [1.05, 0.99, 0.9], uSat: 1.04, uCon: 1.06, uGamma: 1.03 },
  },
  toy: {
    label: 'PREMIUM TOY',
    scene() { R.renderer.toneMappingExposure = 0.98; E.key.color.set('#fff0dc'); E.key.intensity = 2.5; E.key.shadow.radius = 7; E.hemi.color.set('#e2e8ff'); E.hemi.intensity = 1.1; E.sunFill.intensity = 0.8; furGlow(2.0); R.bloom.strength = 0.2; },
    post: { uDof: 0.6, uAO: 0.9, uSparkle: 0.45, uHal: 0.12, uHalCol: [1, 0.85, 0.7], uVig: 0.25, uSat: 1.22, uCon: 1.14, uGamma: 1.06, uHighTint: [1.02, 1.0, 0.97] },
  },
  ghibli: {
    label: 'GHIBLI PAINTED',
    scene() {
      E.skyUniforms.uTop.value.set(0.32, 0.55, 0.95); E.skyUniforms.uMid.value.set(0.6, 0.72, 0.98); E.skyUniforms.uLow.value.set(1.0, 0.8, 0.72); E.skyUniforms.uHorizon.value.set(1.0, 0.9, 0.72);
      E.key.color.set('#fff2d6'); E.key.intensity = 2.0; E.hemi.color.set('#cfe0ff'); E.hemi.intensity = 1.1; furGlow(0.6); R.bloom.strength = 0.25;
    },
    post: { uCel: 0.6, uOutline: 0.85, uOutlineCol: [0.42, 0.3, 0.3], uPaint: 0.9, uPaintNear: 18, uRays: 0.45, uRayCol: [1, 0.92, 0.75], uSat: 1.14, uCon: 1.04, uLift: [0.02, 0.03, 0.04], uVig: 0.15 },
  },
  dreamy: {
    label: 'DREAMY GLOW',
    scene() { R.renderer.toneMappingExposure = 0.98; E.hemi.color.set('#e6d6ff'); E.hemi.intensity = 1.3; E.key.intensity = 1.7; R.bloom.strength = 0.5; R.bloom.threshold = 0.88; R.bloom.radius = 0.8; E.scene.fog.near = 30; E.scene.fog.far = 180; E.scene.fog.color.set('#f6cfe0'); },
    post: { uRays: 0.7, uRayCol: [1, 0.86, 0.8], uHaze: 0.22, uHazeCol: [1, 0.86, 0.92], uSparkle: 1.0, uHal: 0.2, uHalCol: [1, 0.9, 0.95], uSoft: 0.2, uPastel: 0.12, uSat: 0.92, uCon: 0.94, uLift: [0.05, 0.04, 0.07], uVig: 0.12 },
  },
  pastel: {
    label: 'PASTEL MATTE',
    scene() {
      noFur(); R.renderer.toneMappingExposure = 1.12; E.hemi.color.set('#fff3f0'); E.hemi.groundColor.set('#ffd9c8'); E.hemi.intensity = 1.7; E.key.intensity = 1.5; E.key.shadow.radius = 9; R.bloom.strength = 0.1;
      E.skyUniforms.uTop.value.set(0.66, 0.78, 0.96); E.skyUniforms.uMid.value.set(0.88, 0.82, 0.96); E.skyUniforms.uLow.value.set(1.0, 0.86, 0.84);
    },
    post: { uPaint: 1.0, uPaintNear: 0, uAO: 0.6, uPastel: 0.45, uSat: 0.88, uCon: 0.86, uLift: [0.04, 0.04, 0.05], uShadowTint: [0.94, 0.95, 1.06] },
  },
  hd2d: {
    label: 'HD-2D DIORAMA',
    scene() { R.renderer.toneMappingExposure = 1.06; E.key.intensity = 2.4; R.bloom.strength = 0.75; R.bloom.threshold = 0.82; },
    post: { uPixel: 4, uTilt: 0.9, uDof: 0.35, uSparkle: 0.9, uHal: 0.25, uHalCol: [1, 0.8, 0.6], uAO: 0.4, uSat: 1.18, uCon: 1.08, uVig: 0.42, uShadowTint: [0.9, 0.92, 1.08] },
  },
  clay: {
    label: 'CLAYMATION',
    scene() { noFur(); E.hemi.intensity = 1.2; E.key.intensity = 2.2; E.key.shadow.radius = 5; R.bloom.strength = 0.12; },
    post: { uClay: 1.0, uAO: 0.85, uDof: 0.7, uGrain: 0.35, uSat: 0.95, uCon: 1.05, uVig: 0.25, uHighTint: [1.03, 1.0, 0.95] },
  },
};

export let current = null;
if (!R.composer.__looked) {
  R.composer.__looked = true;
  const render = R.composer.render.bind(R.composer);
  R.composer.render = dt => {
    if (current) {
      prepass();
      const u = pass.uniforms;
      u.uRes.value.set(R.renderer.domElement.width, R.renderer.domElement.height);
      u.uTime.value = g.time; u.uNear.value = R.camera.near; u.uFar.value = R.camera.far;
      const you = g.characters.find(c => c.human) || g.characters[0];
      u.uFocus.value = you ? R.camera.position.distanceTo(you.center) : 12;
      const s = R.camera.position.clone().add(E.skyUniforms.uSun.value.clone().normalize().multiplyScalar(300)).project(R.camera);
      u.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
      u.uSunVis.value = s.z < 1 && Math.abs(s.x) < 1.6 && Math.abs(s.y) < 1.6 ? 1 : 0;
    }
    render(dt);
  };
}

export function apply(name) {
  scanFur();
  base ??= snap();
  restore();
  current = name && LOOKS[name] ? name : null;
  pass.enabled = !!current;
  if (!current) return;
  const L = LOOKS[current];
  L.scene?.();
  const u = pass.uniforms;
  for (const [k, v] of Object.entries(DEF)) { const val = L.post[k] ?? v; if (Array.isArray(val)) u[k].value.set(...val); else u[k].value = val; }
}
export const names = Object.keys(LOOKS);
