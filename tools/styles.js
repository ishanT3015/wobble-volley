// Art-style prototypes as post passes over the finished frame (display colours) plus a depth prepass for
// ink lines. Loaded into a ?debug page for previews only — the game is untouched until a style is chosen.
//   const S = await import('/tools/styles.js?' + Date.now());  S.set('comic');  S.set(null);
const g = window.__dbg.g, THREE = window.THREE;
const R = g.renderer;
const ShaderPass = R.grade.constructor;

// Depth of the same scene (same materials, so soft-skinned plush bodies deform correctly).
const depthRT = new THREE.WebGLRenderTarget(4, 4);
depthRT.depthTexture = new THREE.DepthTexture(4, 4);
function prepass() {
  const w = R.renderer.domElement.width, h = R.renderer.domElement.height;
  if (depthRT.width !== w || depthRT.height !== h) depthRT.setSize(w, h);
  const r = R.renderer, prev = r.getRenderTarget();
  r.setRenderTarget(depthRT);
  r.render(R.scene, R.camera);
  r.setRenderTarget(prev);
}

const COMMON = /* glsl */`
  uniform sampler2D tDiffuse, tDepth; uniform vec2 uRes; uniform float uTime, uNear, uFar; varying vec2 vUv;
  float lin(vec2 uv) { float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
  float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
  float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
  // Ink edges: depth silhouettes (relative jumps) + creases (depth Laplacian) + colour edges (Sobel on luma).
  float edges(vec2 uv, float w, float colourK) {
    vec2 px = w / uRes;
    float c = lin(uv), l = lin(uv - vec2(px.x, 0)), r = lin(uv + vec2(px.x, 0)), t = lin(uv + vec2(0, px.y)), b = lin(uv - vec2(0, px.y));
    float sil = smoothstep(0.03, 0.09, max(max(abs(l - c), abs(r - c)), max(abs(t - c), abs(b - c))) / c);
    float crease = smoothstep(0.012, 0.04, abs(l + r + t + b - 4.0 * c) / c);
    float tl = lum(texture2D(tDiffuse, uv + vec2(-px.x, px.y)).rgb), tr = lum(texture2D(tDiffuse, uv + px).rgb);
    float bl = lum(texture2D(tDiffuse, uv - px).rgb), br = lum(texture2D(tDiffuse, uv + vec2(px.x, -px.y)).rgb);
    float ml = lum(texture2D(tDiffuse, uv - vec2(px.x, 0)).rgb), mr = lum(texture2D(tDiffuse, uv + vec2(px.x, 0)).rgb);
    float mt = lum(texture2D(tDiffuse, uv + vec2(0, px.y)).rgb), mb = lum(texture2D(tDiffuse, uv - vec2(0, px.y)).rgb);
    float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl), gy = (tl + 2.0 * mt + tr) - (bl + 2.0 * mb + br);
    float col = smoothstep(0.25, 0.6, length(vec2(gx, gy))) * colourK;
    float near = 1.0 - smoothstep(60.0, 140.0, c); // keep the far sea and sky clean
    return clamp(max(max(sil, crease * 0.8), col) * near, 0.0, 1.0);
  }
  vec3 sat(vec3 c, float s) { return mix(vec3(lum(c)), c, s); }
`;

const SHADERS = {
  // Real toys on a tiny beach: tilt-shift miniature blur, punchy toy colours, film grain.
  toy: /* glsl */`
    void main() {
      vec2 uv = vUv;
      float band = smoothstep(0.1, 0.42, abs(uv.y - 0.42));
      vec3 acc = vec3(0.0); float wsum = 0.0;
      for (int i = 0; i < 24; i++) {
        float a = float(i) * 2.399, r = sqrt(float(i) / 24.0);
        vec2 o = vec2(cos(a), sin(a)) * r * band * 9.0 / uRes;
        acc += texture2D(tDiffuse, uv + o).rgb; wsum += 1.0;
      }
      vec3 c = acc / wsum;
      c = sat(c, 1.35);
      c = (c - 0.5) * 1.12 + 0.5 + vec3(0.02, 0.01, -0.01);
      vec2 d = uv - 0.5; c *= 1.0 - 0.35 * smoothstep(0.35, 0.85, length(d * vec2(1.3, 1.0)));
      c += (hash(uv * uRes + uTime) - 0.5) * 0.045;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
  // Spider-Verse comic: ink lines, halftone shadows, CMY misprint, flat posterized colour.
  comic: /* glsl */`
    void main() {
      vec2 uv = vUv, off = vec2(2.5, 1.0) / uRes;
      vec3 c = vec3(texture2D(tDiffuse, uv + off).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - off).b);
      c = sat(c, 1.45);
      c = floor(c * 5.0 + 0.5) / 5.0 * 0.7 + c * 0.3;
      // Halftone dots in the mid and dark tones (rotated grid).
      float L = lum(c);
      vec2 p = mat2(0.707, -0.707, 0.707, 0.707) * (uv * uRes) / 7.0;
      float dist = length(fract(p) - 0.5);
      float dot_ = 1.0 - smoothstep(0.0, 0.06, dist - (1.0 - L) * 0.62);
      c = mix(c, c * 0.45, dot_ * smoothstep(0.85, 0.35, L));
      // Hatching in the deepest shadows.
      float hatch = step(0.5, fract((uv.x + uv.y) * uRes.y / 6.0));
      c = mix(c, c * 0.5, hatch * smoothstep(0.32, 0.15, L));
      float e = edges(uv, 2.2, 0.9);
      c = mix(c, vec3(0.06, 0.04, 0.09), e);
      c *= 0.96 + 0.04 * noise(uv * uRes / 3.0);
      gl_FragColor = vec4(c, 1.0);
    }`,
  // Living sketchbook: paper, crayon fills, hatching, wobbly pencil lines that redraw ("boil") 12x a second.
  sketch: /* glsl */`
    void main() {
      vec2 uv = vUv;
      float tick = floor(uTime * 12.0);
      vec2 jit = (vec2(noise(uv * 9.0 + tick * 1.7), noise(uv * 9.0 + 31.0 + tick * 2.3)) - 0.5) * 5.0 / uRes;
      vec3 col = texture2D(tDiffuse, uv + jit * 0.6).rgb;
      vec3 paper = vec3(0.96, 0.93, 0.86) * (0.93 + 0.07 * fbm(uv * uRes / 90.0)) - 0.03 * noise(uv * uRes / 2.0);
      float L = lum(col);
      // Crayon: strokes along a diagonal, fill coverage from colour strength.
      vec2 q = mat2(0.86, -0.5, 0.5, 0.86) * uv * uRes;
      float stroke = noise(vec2(q.x / 2.2, q.y / 26.0) + tick * 0.0) * 0.6 + noise(q / 3.0) * 0.4;
      vec3 crayon = sat(col, 1.25) * 1.05;
      float cover = smoothstep(0.15, 0.55, stroke + 0.35);
      vec3 c = mix(paper, paper * crayon * 1.08, cover);
      // Pencil hatching in shadow, cross-hatching in deep shadow.
      float h1 = smoothstep(0.55, 0.0, abs(fract((q.x + q.y * 0.15) / 7.0) - 0.5) * 2.0 - 0.35);
      float h2 = smoothstep(0.55, 0.0, abs(fract((q.y - q.x * 0.2) / 7.0) - 0.5) * 2.0 - 0.35);
      c *= 1.0 - 0.32 * h1 * smoothstep(0.5, 0.25, L) - 0.3 * h2 * smoothstep(0.3, 0.12, L);
      float e = edges(uv + jit, 1.8, 0.7) * (0.7 + 0.3 * noise(uv * uRes / 4.0));
      c = mix(c, vec3(0.17, 0.16, 0.2), e * 0.9);
      gl_FragColor = vec4(c, 1.0);
    }`,
  // Anime cel shading: hard light bands on the world, painted sky left soft, thin coloured ink lines.
  anime: /* glsl */`
    void main() {
      vec2 uv = vUv;
      vec3 c = texture2D(tDiffuse, uv).rgb;
      float d = lin(uv);
      float L = lum(c);
      float bands = L < 0.32 ? 0.62 : L < 0.62 ? 0.86 : 1.06;
      vec3 hue = c / max(L, 1e-3);
      vec3 cel = sat(hue * mix(0.5, 0.78, step(0.32, L)) * bands, 1.3);
      cel = mix(cel, c * 1.05, step(0.82, L) * 0.5);
      float world = 1.0 - smoothstep(120.0, 200.0, d);
      c = mix(sat(c, 1.2), cel, world);
      float e = edges(uv, 1.3, 0.6);
      c = mix(c, c * 0.28, e);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
  // Moving watercolour: Kuwahara paint, wet-edge pigment pooling, paper grain and bleed.
  water: /* glsl */`
    void main() {
      vec2 uv = vUv + (vec2(fbm(vUv * 6.0), fbm(vUv * 6.0 + 7.0)) - 0.5) * 6.0 / uRes;
      vec3 m[4]; vec3 s[4];
      for (int k = 0; k < 4; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); }
      const int RAD = 5;
      for (int j = -RAD; j <= RAD; j++) for (int i = -RAD; i <= RAD; i++) {
        vec3 c = texture2D(tDiffuse, uv + vec2(i, j) * 1.4 / uRes).rgb;
        if (i <= 0 && j <= 0) { m[0] += c; s[0] += c * c; }
        if (i >= 0 && j <= 0) { m[1] += c; s[1] += c * c; }
        if (i <= 0 && j >= 0) { m[2] += c; s[2] += c * c; }
        if (i >= 0 && j >= 0) { m[3] += c; s[3] += c * c; }
      }
      float n = float((RAD + 1) * (RAD + 1)), best = 1e9; vec3 c = vec3(0.0);
      for (int k = 0; k < 4; k++) { vec3 mu = m[k] / n; vec3 v = abs(s[k] / n - mu * mu); float sv = v.r + v.g + v.b; if (sv < best) { best = sv; c = mu; } }
      c = sat(c, 0.92);
      c = mix(c, vec3(1.0), 0.08);
      float e = edges(vUv, 2.0, 1.0);
      c *= 1.0 - 0.28 * e;
      float paper = 0.9 + 0.1 * fbm(vUv * uRes / 60.0) + 0.04 * (noise(vUv * uRes / 1.5) - 0.5);
      c *= paper;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const passes = {};
for (const [name, frag] of Object.entries(SHADERS)) {
  const pass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, tDepth: { value: depthRT.depthTexture }, uRes: { value: new THREE.Vector2(1920, 1080) }, uTime: { value: 0 }, uNear: { value: 0.1 }, uFar: { value: 400 } },
    vertexShader: VERT,
    fragmentShader: COMMON + frag,
  });
  pass.enabled = false;
  R.composer.addPass(pass);
  passes[name] = pass;
}

export let current = null;
if (!R.composer.__styled) {
  R.composer.__styled = true;
  const render = R.composer.render.bind(R.composer);
  R.composer.render = dt => {
    if (current) {
      prepass();
      const p = passes[current];
      p.uniforms.uRes.value.set(R.renderer.domElement.width, R.renderer.domElement.height);
      p.uniforms.uTime.value = g.time;
      p.uniforms.uNear.value = R.camera.near; p.uniforms.uFar.value = R.camera.far;
    }
    render(dt);
  };
}
export function set(name) {
  current = name && passes[name] ? name : null;
  for (const [n, p] of Object.entries(passes)) p.enabled = n === current;
}
export const names = Object.keys(SHADERS);
