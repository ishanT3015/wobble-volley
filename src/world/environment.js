// The sunset beach: sky, sea, island, court, net, palms, string lights and a few locals.
import * as THREE from 'three';
import { COURT } from '../core/config.js';
import { worldMat, toon, addRim, RAMP_WORLD, rimUniforms } from '../render/toon.js';
import { clamp, rand, pick } from '../core/math.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SHORE_GLSL, SEA_LEVEL, ISLAND, shoreUniforms, updateShore, islandGround } from './shore.js';
import { rippleNormalTexture, foamTexture, sandDetailTexture } from './waterTex.js';
import { MARKS_UNIFORMS, SAND_MARKS_GLSL } from '../fx/sandmarks.js';

export const SUN_DIR = new THREE.Vector3(1, 0.14, -0.62).normalize();

// Height of the island's sand at (x, z): flat around the court, soft dunes further out, sloping into the sea.
export function groundHeight(x, z) { return islandGround(x, z); }

// Soft round glow texture for halos around lanterns, fires and the lighthouse.
let glowTexture = null;
export function haloSprite(color, size, strength = 1) {
  if (!glowTexture) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.1)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    glowTexture = new THREE.CanvasTexture(c);
  }
  const mat = new THREE.SpriteMaterial({ map: glowTexture, color: new THREE.Color(color).multiplyScalar(strength), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(size);
  s.userData.dynamic = true;
  return s;
}

function shadowed(m, cast = true, receive = true) { m.castShadow = cast; m.receiveShadow = receive; return m; }

function mesh(geo, material, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, typeof material === 'string' ? worldMat(material) : material);
  m.position.set(x, y, z);
  shadowed(m);
  parent.add(m);
  return m;
}

function rod(a, b, r, material, parent, segs = 8) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const m = mesh(new THREE.CylinderGeometry(r, r, d.length(), segs), material, parent);
  m.position.copy(A).add(B).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

function noiseCanvas(size, base, spread, extra) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const n = (Math.random() - 0.5) * spread;
    img.data[i * 4] = clamp(base[0] + n, 0, 255);
    img.data[i * 4 + 1] = clamp(base[1] + n, 0, 255);
    img.data[i * 4 + 2] = clamp(base[2] + n * 0.8, 0, 255);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (extra) extra(g, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}


// Sand detail for any sand surface: soft wind ripples lit by the low sun, broad lighter/darker patches,
// fine grain, little sparkles where grains catch the sun, and slow cloud shadows drifting across.
// One small seamless texture and a few lines of shading, chained onto the material's other shader hooks.
function addSandDetail(material, U) {
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    if (prior) prior.call(this, shader, renderer);
    Object.assign(shader.uniforms, U);
    shader.vertexShader = 'varying vec3 vDetailW;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vDetailW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const clock = shader.fragmentShader.includes('uniform float uShoreTime') ? '' : 'uniform float uShoreTime;\n';
    shader.fragmentShader = 'varying vec3 vDetailW;\nuniform sampler2D uSandDetail; uniform vec3 uDetailSun;\n' + clock + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 sdA = texture2D(uSandDetail, vDetailW.xz * 0.1);
        float sdPatch = texture2D(uSandDetail, vDetailW.xz * 0.019 + 0.3).a;
        diffuseColor.rgb *= mix(0.955, 1.035, sdPatch) * (0.975 + 0.05 * sdA.b);
        vec2 sdOut = max(abs(vDetailW.xz) - vec2(8.6, 5.6), 0.0);
        float sdRipple = mix(0.3, 1.0, smoothstep(0.0, 3.0, length(sdOut)));`)
      .replace('#include <opaque_fragment>', `{
          vec3 sunD = normalize(uDetailSun);
          vec2 sl = sdA.rg * 2.0 - 1.0;
          vec3 nn = normalize(vec3(-sl.x * 0.9, 1.0, -sl.y * 0.9));
          outgoingLight *= 1.0 + (dot(nn, sunD) - sunD.y) * 0.28 * sdRipple;
          vec3 Vd = normalize(cameraPosition - vDetailW);
          float grain = step(0.9975, fract(sin(dot(floor(vDetailW.xz * 38.0), vec2(12.9898, 78.233))) * 43758.5453));
          float glint = pow(max(dot(reflect(-Vd, nn), sunD), 1e-4), 8.0);
          outgoingLight += vec3(1.0, 0.95, 0.85) * grain * glint * 0.35 * (1.0 - smoothstep(10.0, 40.0, length(cameraPosition - vDetailW)));
          float cloud = smoothstep(0.5, 0.75, texture2D(uSandDetail, vDetailW.xz * 0.006 + vec2(uShoreTime * 0.0025, uShoreTime * 0.0012)).a);
          outgoingLight *= 1.0 - cloud * 0.1;
        }
        #include <opaque_fragment>`);
  };
  const priorKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (priorKey ? priorKey() : '') + '|sand-detail';
  return material;
}

export class Environment {
  constructor(scene) {
    this.scene = scene;
    this.time = 0;
    this.wind = 0;
    this.animated = [];
    this.root = new THREE.Group();
    scene.add(this.root);
    this.buildLights();
    this.buildSky();
    this.buildSea();
    this.buildIsland();
    this.buildCourt();
    this.buildNet();
    this.buildProps();
    this.buildLife();
  }

  buildLights() {
    const s = this.scene;
    s.background = new THREE.Color('#f6c7a8');
    s.fog = new THREE.Fog('#f2c3ae', 70, 300);
    this.hemi = new THREE.HemisphereLight('#c9d4ff', '#e9a982', 1.15);
    s.add(this.hemi);
    const key = this.key = new THREE.DirectionalLight('#ffe2bd', 2.0);
    key.position.set(5, 15, -13); // from the sun side and a little across: every plush gets a lit half and a shaded half
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -17, right: 17, top: 14, bottom: -14, near: 1, far: 60 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 4;
    key.target.position.set(0, 0, 0);
    s.add(key, key.target);
    // Warm low fill from the sun itself, so sunset colour wraps around silhouettes.
    const sunFill = this.sunFill = new THREE.DirectionalLight('#ff9c6b', 0.55);
    sunFill.position.copy(SUN_DIR).multiplyScalar(40);
    s.add(sunFill);
    this.glowScale = 1;
    rimUniforms.uSunDir.value.copy(SUN_DIR);
  }

  buildSky() {
    const geo = new THREE.SphereGeometry(330, 48, 24);
    const v3c = (r, g, b) => new THREE.Vector3(r, g, b);
    this.skyUniforms = {
      uSun: { value: SUN_DIR.clone() }, uTime: { value: 0 },
      uHorizon: { value: v3c(1.0, 0.78, 0.58) }, uLow: { value: v3c(0.98, 0.62, 0.62) }, uMid: { value: v3c(0.72, 0.62, 0.86) },
      uTop: { value: v3c(0.38, 0.52, 0.86) }, uBelow: { value: v3c(0.98, 0.7, 0.55) },
      uGlow: { value: v3c(1.0, 0.62, 0.32) }, uDisc: { value: v3c(1.6, 1.25, 0.85) }, uDiscSize: { value: 0.9965 }, uStars: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }`,
      fragmentShader: `
        uniform vec3 uSun, uHorizon, uLow, uMid, uTop, uBelow, uGlow, uDisc; uniform float uTime, uDiscSize, uStars; varying vec3 vDir;
        float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        void main(){
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 c = mix(uHorizon, uLow, smoothstep(0.0, 0.12, h));
          c = mix(c, uMid, smoothstep(0.1, 0.35, h));
          c = mix(c, uTop, smoothstep(0.3, 0.85, h));
          c = mix(c, uBelow, smoothstep(0.0, -0.08, h));
          float s = max(dot(d, normalize(uSun)), 0.0);
          c += uGlow * pow(max(s, 1e-4), 18.0) * 0.18;
          c += uGlow * 1.2 * pow(max(s, 1e-4), 90.0) * 0.4;
          float disc = smoothstep(uDiscSize, uDiscSize + 0.0017, s);
          c = mix(c, uDisc, disc);
          float streak = smoothstep(0.02, 0.0, abs(h - 0.06 - 0.01 * sin(d.x * 9.0 + d.z * 4.0))) * 0.08;
          c += uHorizon * streak;
          // Twinkling stars for the night party.
          if (uStars > 0.0) {
            vec3 cell = floor(d * 240.0);
            float r = hash(cell);
            float star = step(0.9965, r) * smoothstep(0.05, 0.3, h) * (0.6 + 0.4 * sin(uTime * 3.0 + r * 80.0));
            c += vec3(star) * uStars * 1.4;
          }
          gl_FragColor = vec4(pow(max(c, 0.0), vec3(2.2)), 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    // Big summer cumulus: a flat, shaded base row and towering domes, white with soft blue undersides.
    const cloudMat = this.cloudMat = new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap: RAMP_WORLD, emissive: '#a7bfe8', emissiveIntensity: 0.32, fog: false });
    const cloudGeo = new THREE.SphereGeometry(1, 20, 12);
    this.clouds = new THREE.Group();
    this.clouds.userData.dynamic = true;
    const spots = [[150, 26, -110, 1.4, 3], [175, 18, 30, 1.25, 2], [130, 34, 110, 1.5, 3], [60, 40, -190, 1.1, 1], [-40, 48, -200, 1.2, 1], [210, 30, -40, 1.7, 3], [-120, 44, 160, 1.2, 1], [20, 52, 210, 1.3, 2]];
    for (const [x, y, z, s, tiers] of spots) {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.scale.setScalar(s);
      const puff = (px, py, pz, sx, sy, sz) => {
        const p = new THREE.Mesh(cloudGeo, cloudMat);
        p.position.set(px, py, pz); p.scale.set(sx, sy, sz);
        g.add(p);
      };
      for (let i = 0; i < 7; i++) puff((i - 3) * 5.5 + rand(-1.5, 1.5), rand(0, 1.2), rand(-3, 3), rand(7, 10), rand(2.6, 3.6), rand(5, 7));
      for (let k = 0; k < tiers; k++) {
        const n = 3 - Math.min(2, k), w = 1 - k * 0.22;
        for (let i = 0; i < n; i++) puff((i - (n - 1) / 2) * 7 * w + rand(-2, 2), 4.5 + k * 5.2 + rand(0, 1.5), rand(-2, 2), rand(6, 8.5) * w, rand(5, 6.5) * w, rand(5, 7) * w);
      }
      g.lookAt(0, y, 0);
      this.clouds.add(g);
    }
    this.scene.add(this.clouds);
  }

  buildSea() {
    const v3c = (r, g, b) => new THREE.Vector3(r, g, b);
    this.seaUniforms = {
      ...shoreUniforms,
      uSun: { value: this.skyUniforms.uSun.value },
      uDeep: { value: v3c(0.1, 0.36, 0.56) }, uShallow: { value: v3c(0.36, 0.84, 0.8) }, uGlint: { value: v3c(1.0, 0.78, 0.5) },
      uFoam: { value: v3c(1.0, 0.97, 0.92) }, uHaze: { value: v3c(0.99, 0.76, 0.62) }, uSkyTop: { value: v3c(0.72, 0.62, 0.86) },
      uRipple: { value: rippleNormalTexture() }, uFoamTex: { value: foamTexture() }, uRippleAmt: { value: 0.45 },
    };
    // Shoreline water: one shared wave model (shore.js) for shape, depth-based clarity, breaking foam and swash.
    const mat = new THREE.ShaderMaterial({
      uniforms: this.seaUniforms, fog: false, transparent: true, premultipliedAlpha: true, depthWrite: true,
      vertexShader: SHORE_GLSL + `
        varying vec3 vWorld; varying vec4 vWave; varying vec3 vNrm;
        void main(){
          vec4 w = modelMatrix * vec4(position, 1.0);
          vec4 wv = shoreWave(w.xz, uShoreTime);
          // Wave normal per vertex (finite differences); flat beyond where the waves fade out.
          vec3 n = vec3(0.0, 1.0, 0.0);
          if (length(w.xz / vec2(${ISLAND.rx.toFixed(1)}, ${ISLAND.rz.toFixed(1)})) < 1.85) {
            float e = 0.25;
            float hx = shoreWave(w.xz + vec2(e, 0.0), uShoreTime).x, hz = shoreWave(w.xz + vec2(0.0, e), uShoreTime).x;
            n = normalize(vec3(wv.x - hx, e, wv.x - hz));
          }
          w.y += wv.x;
          vWorld = w.xyz; vWave = wv; vNrm = n;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: SHORE_GLSL + `
        uniform vec3 uSun, uDeep, uShallow, uGlint, uFoam, uHaze, uSkyTop;
        uniform sampler2D uRipple, uFoamTex; uniform float uRippleAmt;
        varying vec3 vWorld; varying vec4 vWave; varying vec3 vNrm;
        void main(){
          vec2 p = vWorld.xz;
          float t = uShoreTime;
          float rN = length(p / vec2(${ISLAND.rx.toFixed(1)}, ${ISLAND.rz.toFixed(1)}));
          if (rN < 0.7) discard;   // never inland
          vec3 V = normalize(cameraPosition - vWorld);
          float dist = length(vWorld.xz - cameraPosition.xz);
          // Ripples: two drifting samples of a seamless normal map on top of the wave shape. Mipmapping
          // averages them with distance, so the far sea becomes smooth reflected sky with a glittering
          // sun path instead of shimmering noise.
          vec2 r1 = texture2D(uRipple, p * 0.085 + vec2(t * 0.011, t * 0.006)).xy * 2.0 - 1.0;
          vec2 r2 = texture2D(uRipple, p * 0.23 + vec2(-t * 0.017, t * 0.012)).xy * 2.0 - 1.0;
          vec2 slope = r1 * 0.6 + r2 * 0.4;
          vec3 n = normalize(normalize(vNrm) + vec3(slope.x, 0.0, slope.y) * uRippleAmt);
          // Water thickness under this pixel, from the island's own height field.
          float thick = vWorld.y - islandHeight(p);
          float edge = smoothstep(0.0, 0.1, thick);
          // Body colour: clear teal over shallow sand deepening offshore.
          float deep = 1.0 - exp(-max(vWave.w, 0.0) * 0.28);
          vec3 body = mix(uShallow, uDeep, deep);
          // How much of the sea floor shows through: thin water is clear, thick water opaque.
          float pathLen = thick / max(V.y, 0.35);
          float opacity = 1.0 - exp(-pathLen * 0.5);
          // Fresnel sky reflection, a soft sun sheen and a path of tiny glints on the ripple facets.
          vec3 R = reflect(-V, n);
          float F = 0.02 + 0.75 * pow(max(1.0 - max(dot(n, V), 0.0), 1e-4), 5.0);
          vec3 sky = mix(uHaze, uSkyTop, smoothstep(0.02, 0.5, R.y));
          float s = max(dot(R, normalize(uSun)), 0.0);
          vec3 refl = sky + uGlint * (pow(max(s, 1e-4), 40.0) * 0.35 + pow(max(s, 1e-4), 900.0) * 6.0);
          // Foam from a seamless bubbly texture, drifting shoreward. How much shows depends on how much
          // whitewater there is: thin amounts leave only the lacy rims, lots of it turns solid white.
          vec2 seaward = normalize(p / vec2(${(ISLAND.rx * ISLAND.rx).toFixed(1)}, ${(ISLAND.rz * ISLAND.rz).toFixed(1)}));
          vec2 fuv = p * 0.21 - seaward * (t * 0.25);
          float ft = texture2D(uFoamTex, fuv).r * 0.65 + texture2D(uFoamTex, fuv * 2.3 + 0.37).r * 0.35;
          float front = pow(max(0.5 + 0.5 * cos(vWave.z - 0.35), 1e-4), 3.0);
          float trail = pow(max(0.5 + 0.5 * cos(vWave.z - 1.5), 1e-4), 1.5);
          float whitewater = vWave.y * max(front, trail * 0.7) * (1.0 - smoothstep(0.2, 4.5, vWave.w));
          float swashFoam = (1.0 - smoothstep(0.06, 0.24, thick)) * smoothstep(0.02, 0.07, thick);
          // Waves that are steepening (before they break) get a white cap along the crest line, so
          // each wave reads from the court as a line rolling in.
          float capLine = pow(max(0.5 + 0.5 * cos(vWave.z - 0.15), 1e-4), 10.0);
          float caps = capLine * (1.0 - smoothstep(3.0, 7.0, vWave.w)) * smoothstep(0.3, 1.2, vWave.w);
          float amount = clamp(max(max(whitewater, swashFoam * 0.9), caps), 0.0, 1.0);
          float foam = smoothstep(1.0 - amount, 1.0 - amount + 0.28, ft) * 0.95;
          // Combine (premultiplied): body tinted by depth, reflection on top, foam over all.
          float a = clamp(opacity * (1.0 - F) + F, 0.0, 1.0) * edge;
          vec3 col = body * opacity * (1.0 - F) + refl * F;
          float lit = 0.82 + 0.18 * max(dot(n, normalize(uSun)), 0.0);
          // Foam laid over the water (premultiplied "over"), so thin water under it never darkens it.
          float fa = foam * edge;
          col = col * (1.0 - fa) + uFoam * lit * fa;
          a = a * (1.0 - fa) + fa;
          // Haze toward the horizon matches the sky.
          float haze = smoothstep(90.0, 320.0, dist);
          col = mix(col, uHaze * a, haze);
          gl_FragColor = vec4(pow(max(col, 0.0), vec3(2.2)), a);
        }`,
    });
    // Rings that follow the coastline: very dense across the surf zone, coarser offshore, a few wide rings
    // out to the horizon, and nothing under the island (the sand covers it anyway).
    const rings = [];
    for (let r = 0.7; r < 0.88; r += 0.03) rings.push(r);
    for (let r = 0.88; r < 1.1; r += 0.006) rings.push(r);
    for (let r = 1.1; r < 1.85; r += 0.025) rings.push(r);
    for (let r = 1.85; r < 16; r *= 1.35) rings.push(r);
    rings.push(16);
    const seg = 480, pos = [], idx = [];
    for (const r of rings) for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * ISLAND.rx * r, 0, Math.sin(a) * ISLAND.rz * r);
    }
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < seg; i++) {
      const a = k * seg + i, b = k * seg + (i + 1) % seg, c = a + seg, d = b + seg;
      idx.push(a, b, c, b, d, c);   // counter-clockwise seen from above
    }
    const all = new THREE.BufferGeometry();
    all.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    all.setIndex(idx);
    const sea = this.sea = new THREE.Mesh(all, mat);
    sea.position.y = SEA_LEVEL;
    sea.frustumCulled = false;
    sea.renderOrder = 2;
    this.scene.add(sea);

    // Distant islands as soft silhouettes.
    const isleMat = this.isleMat = new THREE.MeshToonMaterial({ color: '#b7889d', gradientMap: RAMP_WORLD, fog: true });
    for (const [x, z, sx, sy, sz] of [[180, -120, 40, 14, 22], [210, -60, 26, 22, 18], [160, 140, 50, 10, 30], [-150, -170, 46, 12, 26], [240, 60, 36, 18, 20]]) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), isleMat);
      m.position.set(x, -2, z); m.scale.set(sx, sy, sz);
      this.scene.add(m);
    }
  }

  buildIsland() {
    const size = 96, seg = 320;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    // Soft, warm cream sand: a touch warmer on the dunes, a little deeper toward the water.
    const dry = new THREE.Color('#f6ebd2'), warm = new THREE.Color('#f2e2c2'), low = new THREE.Color('#eadabb');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const r = Math.hypot(x / ISLAND.rx, z / ISLAND.rz);
      const y = groundHeight(x, z);
      pos.setY(i, y);
      c.copy(dry).lerp(warm, clamp(y * 0.9, 0, 0.8));
      c.lerp(low, clamp((r - 0.8) * 4, 0, 1));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const sandTex = noiseCanvas(256, [242, 239, 234], 12);
    sandTex.repeat.set(16, 16);
    this.sandTex = sandTex;
    const mat = new THREE.MeshToonMaterial({ color: '#ffffff', vertexColors: true, map: sandTex, gradientMap: RAMP_WORLD });
    // Shoreline effects from the shared wave model: wet sand that follows the swash and dries slowly,
    // a little foam left behind as the water drains, and below the water the sea floor tinted by depth
    // with sunlight caustics that move with the waves.
    this.sandUniforms = { uWaterTint: { value: new THREE.Color('#3fb7b0') }, uSheen: { value: new THREE.Color('#ffd9b8') }, uSandSun: { value: this.skyUniforms.uSun.value } };
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, shoreUniforms, this.sandUniforms, MARKS_UNIFORMS);
      shader.vertexShader = 'varying vec3 vSandWorld;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n vSandWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = SHORE_GLSL + `
        varying vec3 vSandWorld;
        uniform vec3 uWaterTint, uSheen, uSandSun;
        ${SAND_MARKS_GLSL}
        float sandCaustic(vec2 p, float t) {
          vec2 q = p * 0.85;
          float a = sin(q.x * 1.3 + sin(q.y * 0.9 + t * 1.1) * 1.6 + t * 0.7);
          float b = sin(q.y * 1.5 + sin(q.x * 1.1 - t * 0.9) * 1.4 - t * 0.6);
          float c = sin((q.x + q.y) * 0.9 + sin(q.x * 0.7 - q.y * 1.2 + t) * 1.2 + t * 0.5);
          return pow(max(1.0 - abs((a + b + c) / 3.0), 1e-4), 7.0);
        }
      ` + shader.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float sandWet = 0.0, sandFilm = 0.0, sandCaust = 0.0;
          {
            vec2 sp = vSandWorld.xz;
            float rN = length(sp / vec2(${ISLAND.rx.toFixed(1)}, ${ISLAND.rz.toFixed(1)}));
            if (rN > 0.78) {
              float t = uShoreTime;
              vec4 wv = shoreWave(sp, t);
              float under = SEA_LEVEL + wv.x - vSandWorld.y;
              float since = under > 0.0 ? 0.0 : sinceWet(sp, vSandWorld.y, t);
              float jitter = (shoreNoise(sp * 2.3) - 0.5) * 2.0;
              sandWet = max(exp(-since / 6.0) * (0.85 + 0.15 * jitter), 1.0 - smoothstep(SEA_LEVEL - 0.05, SEA_LEVEL + 0.03, vSandWorld.y));
              sandWet = clamp(sandWet, 0.0, 1.0);
              // Damp sand: a little darker and richer, never black.
              vec3 col = diffuseColor.rgb;
              float l = dot(col, vec3(0.299, 0.587, 0.114));
              diffuseColor.rgb = mix(col, mix(vec3(l), col, 1.25) * 0.8, sandWet * 0.85);
              // Lacy foam left behind for a moment as the water drains away.
              float lace = smoothstep(0.55, 0.8, shoreNoise(sp * 3.1 + vec2(0.0, t * 0.1)) * 0.6 + shoreNoise(sp * 7.0) * 0.4);
              float left = (under > 0.0 ? 0.0 : exp(-since * 1.4)) * lace * 0.7;
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.98, 0.96, 0.92), left);
              if (under > 0.0) {
                // Seen through water: light travels down and back up, red goes first.
                vec3 V = normalize(cameraPosition - vSandWorld);
                float path = under * (1.0 + 1.0 / max(V.y, 0.15));
                vec3 trans = exp(-path * vec3(0.3, 0.085, 0.07));
                diffuseColor.rgb = diffuseColor.rgb * trans + uWaterTint * (1.0 - trans) * 0.6;
                float crest = 0.6 + 0.8 * pow(max(0.5 + 0.5 * cos(wv.z), 1e-4), 2.0);
                sandCaust = sandCaustic(sp, t * 1.4) * crest * exp(-under * 0.55) * smoothstep(0.0, 0.1, under);
              }
              sandFilm = smoothstep(0.0, 0.03, under) * (1.0 - smoothstep(0.05, 0.3, under)) + sandWet * 0.5;
            }
          }
          // Footprints, dive troughs and ball craters (see fx/sandmarks.js).
          diffuseColor.rgb = sandMarksShade(vSandWorld, diffuseColor.rgb, uSandSun);`)
        .replace('#include <opaque_fragment>', `
          {
            vec3 V = normalize(cameraPosition - vSandWorld);
            float fres = 0.08 + 0.92 * pow(max(1.0 - V.y, 1e-4), 4.0);
            vec3 Rs = reflect(-V, vec3(0.0, 1.0, 0.0));
            float sunR = pow(max(dot(Rs, normalize(uSandSun)), 1e-4), 60.0);
            outgoingLight = mix(outgoingLight, uSheen, clamp(sandFilm * fres * 0.6, 0.0, 0.8)) + vec3(1.0, 0.86, 0.66) * sunR * sandFilm * 1.4;
            outgoingLight += vec3(1.0, 0.95, 0.8) * sandCaust * 0.55;
          }
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'sand-shore';
    this.detailUniforms = { uSandDetail: { value: sandDetailTexture() }, uDetailSun: { value: this.skyUniforms.uSun.value }, uShoreTime: shoreUniforms.uShoreTime };
    addSandDetail(mat, this.detailUniforms);
    const sand = new THREE.Mesh(geo, mat);
    sand.receiveShadow = true;
    this.scene.add(sand);
  }

  buildCourt() {
    // Kept out of the static merge so it can be redrawn when the court size changes (3v3 is bigger).
    const g = this.court ||= Object.assign(new THREE.Group(), { userData: { dynamic: true } });
    if (!g.parent) this.scene.add(g);
    for (const m of [...g.children]) { m.geometry.dispose(); g.remove(m); }
    const L = COURT.halfLength, W = COURT.halfWidth;
    // The court is just lines on the sand (no lighter rectangle under it).
    const lineMat = this.lineMat ||= toon('#fffdf6', { params: { emissive: '#fff8ec', emissiveIntensity: 0.12 } });
    const line = (x, z, w, d) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), lineMat); m.position.set(x, 0.015, z); m.receiveShadow = true; g.add(m); };
    line(-L, 0, 0.14, W * 2 + 0.14); line(L, 0, 0.14, W * 2 + 0.14);
    line(0, -W, L * 2, 0.14); line(0, W, L * 2, 0.14);
    line(-3, 0, 0.08, W * 2); line(3, 0, 0.08, W * 2);
  }

  buildNet() {
    const n = this.net = new THREE.Group();
    n.userData.dynamic = true;
    this.scene.add(n);
    const top = COURT.netTop, bottom = COURT.netBottom, hw = COURT.netHalfWidth;
    this.netBaseHW = hw;
    // Driftwood posts wrapped in rope, each topped with a little lantern. Each post (and antenna) is its own
    // group and the mesh is one stretchable span, so the net can be resized for the bigger 3v3 court.
    this.netLanterns = [];
    this.netPosts = [];
    for (const z of [-hw - 0.15, hw + 0.15]) {
      const pg = new THREE.Group(); pg.position.z = z; n.add(pg); this.netPosts.push(pg);
      const post = mesh(new THREE.CylinderGeometry(0.13, 0.17, top + 0.5, 9), toon('#a98058', { rim: 0.5 }), pg, 0, (top + 0.5) / 2, 0);
      for (let i = 0; i < 3; i++) {
        const band = mesh(new THREE.TorusGeometry(0.16, 0.035, 6, 16), '#efdcae', pg, 0, 0.5 + i * 0.9, 0);
        band.rotation.x = Math.PI / 2;
      }
      mesh(new THREE.CylinderGeometry(0.42, 0.55, 0.2, 12), '#e3c08f', pg, 0, 0.1, 0);
      const lantern = this.lantern(pg, 0, top + 0.5, 0, 0.8);
      this.netLanterns.push(lantern);
      post.castShadow = true;
    }
    const span = this.netSpan = new THREE.Group();
    n.add(span);
    // Mesh lines.
    const verts = [];
    for (let z = -hw; z <= hw + 0.001; z += 0.3) verts.push(0, bottom, z, 0, top, z);
    for (let y = bottom; y <= top + 0.001; y += 0.25) verts.push(0, y, -hw, 0, y, hw);
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    this.netLines = new THREE.LineSegments(ng, new THREE.LineBasicMaterial({ color: '#4a3a30', transparent: true, opacity: 0.6 }));
    span.add(this.netLines);
    // A see-through panel catches light and shadow so the net reads as a surface.
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, top - bottom), new THREE.MeshBasicMaterial({ color: '#4a3a30', transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
    panel.rotation.y = Math.PI / 2; panel.position.y = (top + bottom) / 2;
    span.add(panel);
    mesh(new THREE.BoxGeometry(0.1, 0.16, hw * 2 + 0.1), toon('#ffffff', { params: { emissive: '#ffffff', emissiveIntensity: 0.15 } }), span, 0, top, 0);
    mesh(new THREE.BoxGeometry(0.06, 0.07, hw * 2), '#fff6e8', span, 0, bottom, 0);
    // Antennae.
    this.netAntennae = [];
    for (const z of [-COURT.halfWidth, COURT.halfWidth]) {
      const ag = new THREE.Group(); ag.position.z = z; n.add(ag); this.netAntennae.push(ag);
      for (let i = 0; i < 6; i++) mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 6), i % 2 ? '#ffffff' : '#e8473b', ag, 0, top - 0.1 + i * 0.2, 0);
    }
  }

  // Redraw the lines and stretch the net to the current COURT size.
  applyCourt() {
    this.buildCourt();
    const hw = COURT.netHalfWidth;
    this.netSpan.scale.z = hw / this.netBaseHW;
    this.netPosts.forEach((p, i) => { p.position.z = (i ? 1 : -1) * (hw + 0.15); });
    this.netAntennae.forEach((a, i) => { a.position.z = (i ? 1 : -1) * COURT.halfWidth; });
  }

  // A palm: one smooth curved trunk with a flared base and ringed bark segments, and a crown of feathery
  // fronds — each a spine with many drooping leaflets shaded dark green at the base to sunlit yellow-green
  // at the tips. Built as two merged meshes (+ coconuts) so it stays cheap to draw.
  palm(x, z, scale = 1, lean = 0.3, yaw = 0) {
    const g = new THREE.Group();
    g.position.set(x, groundHeight(x, z) - 0.1, z); g.scale.setScalar(scale); g.rotation.y = yaw;
    this.scene.add(g);
    this.palmMats ||= {
      trunk: toon('#ffffff', { rim: 0.45, params: { vertexColors: true } }),
      leaves: toon('#ffffff', { rim: 0.6, params: { vertexColors: true, side: THREE.DoubleSide } }),
      nut: toon('#7d6a3a', { rim: 0.4 }),
    };
    const M = this.palmMats;
    const H = 5.58, bend = lean * 4.2;
    const at = t => new THREE.Vector3(t * t * bend, t * H, 0);

    // ── trunk ──
    const rings = 56, around = 10, teeth = 14;
    const tp = [], tc = [], ti = [];
    const light = new THREE.Color('#caa477'), mid = new THREE.Color('#b08559'), groove = new THREE.Color('#86633f'), c = new THREE.Color();
    for (let k = 0; k <= rings; k++) {
      const t = k / rings, p = at(t);
      const d = new THREE.Vector3(2 * t * bend, H, 0).normalize();
      const n1 = new THREE.Vector3(d.y, -d.x, 0), n2 = new THREE.Vector3(0, 0, 1);
      const u = t * teeth, f = u - Math.floor(u);
      const r = (0.24 - 0.1 * t) * (1 + 0.1 * Math.pow(f, 3)) * (1 + 0.55 * Math.exp(-t * 22));
      c.copy(groove).lerp(mid, Math.min(1, f * 2.2)).lerp(light, Math.pow(f, 4));
      for (let a = 0; a <= around; a++) {
        const ang = (a / around) * Math.PI * 2;
        tp.push(p.x + (n1.x * Math.cos(ang) + n2.x * Math.sin(ang)) * r, p.y + (n1.y * Math.cos(ang)) * r, p.z + n2.z * Math.sin(ang) * r);
        tc.push(c.r, c.g, c.b);
      }
    }
    for (let k = 0; k < rings; k++) for (let a = 0; a < around; a++) {
      const i0 = k * (around + 1) + a, i1 = i0 + around + 1;
      ti.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
    }
    const trunkGeo = new THREE.BufferGeometry();
    trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
    trunkGeo.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    trunkGeo.setIndex(ti); trunkGeo.computeVertexNormals();
    mesh(trunkGeo, M.trunk, g);

    // ── crown ──
    const top = at(1);
    const crown = new THREE.Group();
    crown.position.copy(top);
    crown.userData.dynamic = true;
    g.add(crown);
    const lp = [], lc = [], li = [];
    const base = new THREE.Color(), tip = new THREE.Color(), col = new THREE.Color();
    const push = (v, cc) => { lp.push(v.x, v.y, v.z); lc.push(cc.r, cc.g, cc.b); return lp.length / 3 - 1; };
    const fronds = 11, K = 22;
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * Math.PI * 2 + rand(-0.18, 0.18);
      const L = rand(2.6, 3.5), lift = rand(-0.12, 0.4), old = Math.max(0, -lift) * 2;
      const fwd = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), right = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      const spine = s => fwd.clone().multiplyScalar(s * L).add(new THREE.Vector3(0, L * (0.26 * Math.sin(s * Math.PI * 0.9) + lift * s - 0.55 * s * s), 0));
      base.set('#4c8549').lerp(new THREE.Color('#9a9a4a'), old);
      tip.set('#a9cc6c').lerp(new THREE.Color('#d6c27a'), old);
      for (let k = 0; k < K; k++) {
        const s = 0.08 + 0.9 * (k / (K - 1));
        const P = spine(s), Pn = spine(Math.min(1, s + 0.02));
        const along = Pn.clone().sub(P).normalize();
        const ll = 0.64 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.08)), 0.8) + 0.06;
        col.copy(base).lerp(tip, s * 0.7);
        for (const side of [-1, 1]) {
          const D = right.clone().multiplyScalar(side).addScaledVector(along, 0.38).add(new THREE.Vector3(0, -(0.3 + 0.45 * s), 0)).normalize();
          const w = 0.055;
          const b1 = push(P.clone().addScaledVector(along, -w), col), b2 = push(P.clone().addScaledVector(along, w), col);
          const m = P.clone().addScaledVector(D, ll * 0.55).add(new THREE.Vector3(0, -0.05 * ll, 0));
          const mc = col.clone().lerp(tip, 0.5);
          const m1 = push(m.clone().addScaledVector(along, -w * 0.75), mc), m2 = push(m.clone().addScaledVector(along, w * 0.75), mc);
          const tpt = push(P.clone().addScaledVector(D, ll).add(new THREE.Vector3(0, -0.14 * ll, 0)), tip);
          li.push(b1, m1, b2, b2, m1, m2, m1, tpt, m2);
        }
      }
      // The frond's central rib.
      const rib = new THREE.Color('#7f9a52');
      for (let k = 0; k < 12; k++) {
        const s0 = k / 12, s1 = (k + 1) / 12, A = spine(s0), B = spine(s1);
        const o = right.clone().multiplyScalar(0.025);
        const v0 = push(A.clone().sub(o), rib), v1 = push(A.clone().add(o), rib), v2 = push(B.clone().sub(o), rib), v3 = push(B.clone().add(o), rib);
        li.push(v0, v2, v1, v1, v2, v3);
      }
    }
    const leafGeo = new THREE.BufferGeometry();
    leafGeo.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    leafGeo.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3));
    leafGeo.setIndex(li); leafGeo.computeVertexNormals();
    mesh(leafGeo, M.leaves, crown);
    const nuts = [];
    for (let i = 0; i < 4; i++) nuts.push(new THREE.SphereGeometry(0.17, 10, 8).scale(1, 1.15, 1).translate(Math.cos(i * 1.6) * 0.2, -0.22 - (i % 2) * 0.08, Math.sin(i * 1.6) * 0.2));
    mesh(mergeGeometries(nuts, false), M.nut, crown);
    const phase = rand(0, 6);
    this.animated.push(t => {
      const w = 1 + this.wind * 3;
      crown.rotation.z = Math.sin(t * 0.8 + x) * 0.035 * w + this.wind * 0.08;
      crown.rotation.x = Math.sin(t * 1.3 + phase) * 0.025 * w;
      crown.scale.y = 1 + Math.sin(t * 1.6 + phase) * 0.03 * w;
    });
    return g;
  }

  stringLights(a, b, sag, count, colors = ['#ffd58a', '#ffc27a', '#ffe6b0', '#ffb8a0']) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    const pts = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24; const p = A.clone().lerp(B, t); p.y -= Math.sin(t * Math.PI) * sag; pts.push(p); }
    const curve = new THREE.CatmullRomCurve3(pts);
    const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.014, 4), worldMat('#4a3a32'));
    this.scene.add(wire);
    const n = count - 1;
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 8, 6), new THREE.MeshBasicMaterial({ fog: false }), n);
    const base = [], phases = [], c = new THREE.Color(), m = new THREE.Matrix4();
    for (let i = 1; i < count; i++) {
      const p = curve.getPoint(i / count);
      m.makeTranslation(p.x, p.y - 0.1, p.z);
      bulbs.setMatrixAt(i - 1, m);
      base.push(new THREE.Color(colors[i % colors.length]).multiplyScalar(2));
      phases.push(rand(0, 6));
      bulbs.setColorAt(i - 1, base[i - 1]);
    }
    this.scene.add(bulbs);
    this.animated.push(t => {
      for (let i = 0; i < n; i++) bulbs.setColorAt(i, c.copy(base[i]).multiplyScalar((0.85 + Math.sin(t * 1.6 + phases[i]) * 0.15) * this.glowScale));
      bulbs.instanceColor.needsUpdate = true;
    });
    return curve;
  }

  // A little glass lantern with a warm flickering core and a soft halo.
  lantern(parent, x, y, z, s = 1, color = '#ffc77a') {
    const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(s); g.userData.dynamic = true; parent.add(g);
    const wood = worldMat('#5e4433');
    mesh(new THREE.BoxGeometry(0.26, 0.05, 0.26), wood, g, 0, 0, 0);
    for (const [px, pz] of [[-0.11, -0.11], [0.11, -0.11], [-0.11, 0.11], [0.11, 0.11]]) mesh(new THREE.BoxGeometry(0.03, 0.3, 0.03), wood, g, px, 0.17, pz).castShadow = false;
    const roof = mesh(new THREE.ConeGeometry(0.22, 0.14, 4), wood, g, 0, 0.39, 0); roof.rotation.y = Math.PI / 4;
    const handle = mesh(new THREE.TorusGeometry(0.05, 0.012, 5, 10), wood, g, 0, 0.5, 0); handle.castShadow = false;
    const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.4), fog: false });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.24, 10), coreMat); core.position.y = 0.17; g.add(core);
    const halo = haloSprite(color, 1.5, 0.55); halo.position.y = 0.17; g.add(halo);
    const base = coreMat.color.clone(), phase = rand(0, 10);
    const item = { g, core, halo, base, phase };
    (this.lanternList ||= []).push(item);
    return item;
  }

  // Soft beach grass in a few deliberate clumps: many short blades per tuft, muted sage, swaying together.
  buildGrass(clumps) {
    // Each tuft: 20 slightly bent blades (two segments), dark at the base and light at the tip.
    const blades = [];
    const baseC = new THREE.Color('#6f8e52'), midC = new THREE.Color('#9fbb73'), tipC = new THREE.Color('#dcdc9c');
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + rand(-0.25, 0.25), h = rand(0.3, 0.68), lean = rand(0.2, 0.55);
      const bx = Math.cos(a), bz = Math.sin(a), w = 0.04, r0 = rand(0.0, 0.08);
      const at = (t, side) => {
        const out = r0 + lean * h * t * t, ww = w * (1 - t * 0.85) * side;
        return [bx * out - bz * ww, h * t * (1 - lean * 0.25 * t), bz * out + bx * ww];
      };
      const pos = [...at(0, -1), ...at(0, 1), ...at(0.55, -1), ...at(0.55, 1), ...at(1, 0)];
      const col = [baseC, baseC, midC, midC, tipC].flatMap(c => [c.r, c.g, c.b]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex([0, 2, 1, 1, 2, 3, 2, 4, 3]);
      blades.push(geo);
    }
    const tuft = mergeGeometries(blades, false);
    const spots = [];
    for (const [cx, cz, n, spread] of clumps) {
      for (let i = 0; i < n; i++) {
        const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * spread;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        spots.push([x, groundHeight(x, z), z, rand(0.75, 1.25) * (1 - r / spread * 0.35)]);
      }
    }
    const mat = this.grassMat = new THREE.MeshToonMaterial({ color: '#ffffff', vertexColors: true, gradientMap: RAMP_WORLD, side: THREE.DoubleSide });
    const grassU = this.grassUniforms = { uTime: { value: 0 }, uWind: { value: 0 } };
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, grassU);
      shader.vertexShader = 'uniform float uTime; uniform float uWind;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec2 o = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
          float k = transformed.y * transformed.y;
          transformed.x += (sin(uTime * 1.4 + o.x * 0.35 + o.y * 0.2) * 0.1 + uWind * 0.6) * k;
          transformed.z += cos(uTime * 1.1 + o.y * 0.4) * 0.07 * k; }`);
    };
    const grass = new THREE.InstancedMesh(tuft, mat, spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    const tints = ['#ffffff', '#f2f7e6', '#e8f0dc', '#fff8e8'];
    spots.forEach(([x, y, z, s], i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rand(0, 6.28));
      grass.setMatrixAt(i, m.compose(new THREE.Vector3(x, y - 0.03, z), q, new THREE.Vector3(s, s, s)));
      grass.setColorAt(i, c.set(pick(tints)));
    });
    grass.receiveShadow = true;
    this.scene.add(grass);
  }

  // Less, but placed with care: palms framing the court, soft grass at their feet, one string of warm lights.
  buildProps() {
    const palms = [
      [19.5, -7.5, 1.3, 0.42, 2.9], [20.5, 9.8, 1.25, 0.38, -2.7],   // the far pair, framing the dock and the sunset
      [4.5, -15, 1.35, 0.35, 1.6], [-4, 15.2, 1.3, 0.35, -1.5],     // one on each side
      [-21.5, -10.5, 1.25, 0.32, 2.5], [-22.5, 11.5, 1.3, 0.3, -2.5], // behind the near baseline, leaning out to sea
    ];
    for (const [x, z, sc, lean, yaw] of palms) this.palm(x, z, sc, lean, yaw);
    this.buildGrass(palms.map(([x, z]) => [x, z, 16, 1.9]).concat([[13.5, -13.5, 10, 1.6], [-12, 14, 10, 1.6], [16, 14, 8, 1.4]]));
    // One sagging string of lights between the far palms, low enough to read against the sea.
    this.stringLights([19.3, 4.6, -7.2], [20.3, 4.4, 9.5], 1.0, 22);
  }

  buildLife() {
    const s = this.scene;
    this.crabs = [];
    // Seagulls circling lazily overhead.
    this.gulls = [];
    const gullMat = toon('#ffffff', { params: { side: THREE.DoubleSide } });
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group(); g.userData.dynamic = true; s.add(g);
      mesh(new THREE.SphereGeometry(0.18, 8, 6), gullMat, g).scale.set(1, 0.7, 2);
      const wings = [];
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group(); g.add(pivot);
        const w = mesh(new THREE.BoxGeometry(0.9, 0.03, 0.32), gullMat, pivot, side * 0.45, 0, 0);
        w.castShadow = false;
        wings.push({ pivot, side });
      }
      this.gulls.push({ g, wings, r: rand(18, 30), h: rand(13, 20), speed: rand(0.12, 0.22) * (i % 2 ? 1 : -1), phase: rand(0, 6) });
    }
  }

  // Two moods for the same beach. Returns post-processing settings for the renderer.
  setTheme(name) {
    const night = name === 'night';
    this.theme = name;
    const S = this.skyUniforms, W = this.seaUniforms;
    const set = (u, r, g, b) => u.value.set(r, g, b);
    if (night) {
      set(S.uHorizon, 0.46, 0.33, 0.66); set(S.uLow, 0.24, 0.2, 0.48); set(S.uMid, 0.09, 0.11, 0.3); set(S.uTop, 0.02, 0.03, 0.12); set(S.uBelow, 0.3, 0.22, 0.48);
      set(S.uGlow, 0.45, 0.55, 1.0); set(S.uDisc, 1.7, 1.75, 1.9); S.uDiscSize.value = 0.9988; S.uStars.value = 1;
      S.uSun.value.set(0.55, 0.42, -0.72).normalize();
      set(W.uDeep, 0.02, 0.06, 0.15); set(W.uShallow, 0.06, 0.26, 0.34); set(W.uGlint, 0.75, 0.85, 1.0); set(W.uFoam, 0.62, 0.72, 0.9); set(W.uHaze, 0.16, 0.13, 0.32); set(W.uSkyTop, 0.1, 0.12, 0.3);
      this.sandUniforms.uWaterTint.value.set('#123a52'); this.sandUniforms.uSheen.value.set('#6f7fc8');
      this.scene.background.set('#141838'); this.scene.fog.color.set('#1c1d48');
      this.hemi.color.set('#5f72c8'); this.hemi.groundColor.set('#3a2c4a'); this.hemi.intensity = 1.15;
      this.key.color.set('#b4c8ff'); this.key.intensity = 1.3;
      this.sunFill.color.set('#8a6bff'); this.sunFill.intensity = 0.35;
      this.cloudMat.color.set('#5a5a8a'); this.cloudMat.emissive.set('#2a2550');
      this.isleMat.color.set('#3a3260');
      if (this.palmMats) this.palmMats.leaves.color.set('#ffffff');
      if (this.grassMat) this.grassMat.color.set('#ffffff');
      rimUniforms.uRimColor.value.set('#9cc0ff'); rimUniforms.uSunDir.value.copy(S.uSun.value);
      this.glowScale = 1.7;
    } else {
      // Golden summer afternoon, painted: deep cerulean overhead fading to warm gold at the horizon, an
      // ultramarine-to-turquoise sea, white cumulus, lush greens and blue-hazed distant islands.
      set(S.uHorizon, 1.0, 0.88, 0.7); set(S.uLow, 0.78, 0.86, 0.95); set(S.uMid, 0.36, 0.6, 0.96); set(S.uTop, 0.11, 0.33, 0.84); set(S.uBelow, 0.96, 0.84, 0.68);
      set(S.uGlow, 1.0, 0.74, 0.4); set(S.uDisc, 1.8, 1.55, 1.1); S.uDiscSize.value = 0.9968; S.uStars.value = 0;
      S.uSun.value.copy(SUN_DIR);
      set(W.uDeep, 0.03, 0.25, 0.55); set(W.uShallow, 0.2, 0.8, 0.8); set(W.uGlint, 0.82, 0.74, 0.58); set(W.uFoam, 1.0, 1.0, 0.98); set(W.uHaze, 0.93, 0.89, 0.8); set(W.uSkyTop, 0.42, 0.63, 0.95);
      this.sandUniforms.uWaterTint.value.set('#22b2b8'); this.sandUniforms.uSheen.value.set('#fff0d6');
      this.scene.background.set('#f7dcc0'); this.scene.fog.color.set('#dfe6e6');
      this.hemi.color.set('#b6d2ff'); this.hemi.groundColor.set('#e6d4bc'); this.hemi.intensity = 0.85;
      this.key.color.set('#fff5e2'); this.key.intensity = 2.25;
      this.sunFill.color.set('#ffc890'); this.sunFill.intensity = 0.45;
      this.cloudMat.color.set('#ffffff'); this.cloudMat.emissive.set('#a7bfe8');
      this.isleMat.color.set('#7f9fb8');
      if (this.palmMats) this.palmMats.leaves.color.set('#dcffd2');
      if (this.grassMat) this.grassMat.color.set('#e2ffd6');
      rimUniforms.uRimColor.value.set('#ffd9a6'); rimUniforms.uSunDir.value.copy(SUN_DIR);
      this.glowScale = 1;
    }
    return night
      ? { bloom: 0.62, threshold: 0.9, warmth: -0.02, saturation: 1.12, vignette: 0.42 }
      : { bloom: 0.18, threshold: 1.15, warmth: 0.0, saturation: 1.22, vignette: 0.24 };
  }

  setNetOffset(x, y) {
    this.net.position.set(x, y, 0);
  }

  update(dt, t) {
    this.time = t;
    updateShore(t);
    this.skyUniforms.uTime.value = t;
    for (const fn of this.animated) fn(t);
    if (this.grassUniforms) { this.grassUniforms.uTime.value = t; this.grassUniforms.uWind.value = this.wind; }
    // Lanterns breathe with a soft candle flicker.
    for (const l of this.lanternList || []) {
      const f = (0.86 + Math.sin(t * 7.3 + l.phase) * 0.06 + Math.sin(t * 13.1 + l.phase * 2) * 0.05) * this.glowScale;
      l.core.material.color.copy(l.base).multiplyScalar(f);
      l.halo.material.opacity = Math.min(1, 0.55 + (f - 0.86) * 2);
    }
    for (const c of this.crabs) {
      const k = Math.sin(t * 0.35 + c.phase);
      c.crab.position.x = c.x + k * 2.2;
      c.crab.position.y = Math.abs(Math.sin(t * 9 + c.phase)) * 0.03;
      c.crab.rotation.y = Math.PI / 2 + Math.sin(t * 0.5 + c.phase) * 0.2;
    }
    for (const g of this.gulls) {
      const a = t * g.speed + g.phase;
      g.g.position.set(Math.cos(a) * g.r, g.h + Math.sin(t * 0.7 + g.phase) * 1.2, Math.sin(a) * g.r * 0.8);
      g.g.rotation.y = -a + (g.speed > 0 ? 0 : Math.PI);
      g.g.rotation.z = (g.speed > 0 ? -1 : 1) * 0.25;
      const flap = Math.sin(t * 6 + g.phase) * 0.5;
      for (const w of g.wings) w.pivot.rotation.z = w.side * flap;
    }
    this.clouds.rotation.y = t * 0.002;
  }
}
