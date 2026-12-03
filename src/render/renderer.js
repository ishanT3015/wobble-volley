import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { setFurQuality } from './fur.js';
import { PaintPass } from './paint.js';

// Final grade: warm sunset lift, gentle vignette, a little saturation, and a flash channel for big hits.
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.32 },
    uFlash: { value: 0 },
    uFlashColor: { value: new THREE.Color('#fff4d6') },
    uSaturation: { value: 1.08 },
    uWarmth: { value: 0.035 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uVignette, uFlash, uSaturation, uWarmth; uniform vec3 uFlashColor; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      c.rgb = mix(vec3(l), c.rgb, uSaturation);
      c.rgb += vec3(uWarmth, uWarmth * 0.45, -uWarmth * 0.4) * (1.0 - l);
      vec2 d = vUv - 0.5; d.x *= 1.25;
      c.rgb *= 1.0 - uVignette * smoothstep(0.35, 0.95, length(d));
      c.rgb = mix(c.rgb, uFlashColor, uFlash);
      gl_FragColor = vec4(c.rgb, 1.0);
    }`,
};

// The 3D scene goes into its own anti-aliased target (with a depth texture for the painted look). Every pass
// after it works on plain targets, so only the scene pays for MSAA — not each full-screen effect.
class ScenePass extends Pass {
  constructor(owner) {
    super();
    this.owner = owner;
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.target.depthTexture = new THREE.DepthTexture(1, 1);
  }
  setSize(w, h) { this.target.setSize(w, h); }
  render(renderer) {
    renderer.setRenderTarget(this.target);
    renderer.render(this.owner.scene, this.owner.camera);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    // Opaque canvas: fur writes partial alpha (alpha-to-coverage) that must not let the page show through.
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: false, powerPreference: 'high-performance' });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 0.95;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 400);
    this.quality = 'high';
    this.tier = 0;

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.composer = new EffectComposer(r, target);
    this.scenePass = new ScenePass(this);
    this.composer.addPass(this.scenePass);
    // Painted look: reads the scene (colour + depth) and resolves it into the post chain with ink, brushwork
    // and sun shafts.
    this.paint = new PaintPass(this);
    this.composer.addPass(this.paint);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.5, 1.05);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.applyPixelRatio(true);
  }

  // Quality ladder. Tier 0 is the full look; each tier down removes the next most expensive thing that
  // costs the least visually (measured on an RTX 2050 at 1920×1080: MSAA ≈ half the frame, then pixels,
  // then fur). "Speedy" in the setup starts at tier 3.
  // paint: 2 = full painted look, 1 = ink + light only (no brushwork).
  static TIERS = [
    { scale: 1.0, samples: 4, fur: 'high', bloom: true, paint: 2 },
    { scale: 1.0, samples: 2, fur: 'high', bloom: true, paint: 2 },
    { scale: 0.85, samples: 2, fur: 'high', bloom: true, paint: 2 },
    { scale: 0.75, samples: 2, fur: 'low', bloom: true, paint: 1 },
    { scale: 0.65, samples: 2, fur: 'low', bloom: false, paint: 1 },
  ];

  setQuality(q) {
    this.quality = q;
    this.renderer.shadowMap.enabled = true;
    this.setTier(q === 'low' ? 3 : 0, true);
  }

  setTier(i, force = false) {
    i = Math.max(0, Math.min(Renderer.TIERS.length - 1, i));
    if (i === this.tier && !force) return;
    this.tier = i;
    const t = Renderer.TIERS[i];
    this.bloom.enabled = t.bloom;
    this.paint.setLevel(t.paint);
    setFurQuality(t.fur);
    const rt = this.scenePass.target;
    if (rt.samples !== t.samples) { rt.samples = t.samples; rt.dispose(); }
    this.applyPixelRatio(true);
  }

  // Pixel ratio: native resolution (MSAA smooths the edges), a little higher only on very dense
  // displays, times the tier's scale.
  applyPixelRatio(force = false) {
    const base = devicePixelRatio >= 1.75 ? 1.5 : 1;
    const pr = Math.max(0.5, base * Renderer.TIERS[this.tier ?? 0].scale);
    if (force || Math.abs(pr - this.renderer.getPixelRatio()) > 0.01) { this.renderer.setPixelRatio(pr); this.resize(); }
  }

  // Steps down a tier when frames stay slower than ~48 fps (faster when it's really struggling), and only
  // tries a tier up after a long smooth stretch. If a step up turns out too slow, that tier is left alone
  // for a while, so it settles instead of flip-flopping (each change is a small hitch).
  adapt(dt) {
    if (!(dt > 0) || dt > 0.25) return;
    this.tier ??= 0;
    this.avgDt = this.avgDt ? this.avgDt * 0.94 + dt * 0.06 : dt;
    this.adaptCool = Math.max(0, (this.adaptCool || 0) - dt);
    const slow = this.avgDt > 1 / 48, awful = this.avgDt > 1 / 32, smooth = this.avgDt < 1 / 57;
    this.slowTime = slow ? (this.slowTime || 0) + dt : 0;
    this.goodTime = smooth ? (this.goodTime || 0) + dt : 0;
    this.sinceUp = (this.sinceUp ?? 1e9) + dt;
    if (this.adaptCool > 0) return;
    const floor = this.quality === 'low' ? 3 : 0;
    if (this.slowTime > (awful ? 0.8 : 2) && this.tier < Renderer.TIERS.length - 1) {
      if (this.sinceUp < 6) this.upBackoff = Math.min(240, (this.upBackoff || 20) * 2);
      this.setTier(this.tier + 1);
      this.adaptCool = awful ? 1.5 : 3; this.slowTime = 0; this.goodTime = 0;
    } else if (this.goodTime > (this.upBackoff || 20) && this.tier > floor) {
      this.setTier(this.tier - 1);
      this.adaptCool = 4; this.goodTime = 0; this.sinceUp = 0;
    }
  }

  resize() {
    const el = this.canvas.parentElement;
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.width = w; this.height = h;
  }

  render() { this.composer.render(); }
}
