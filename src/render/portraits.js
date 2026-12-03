// Menu portraits rendered from the live models, so the cards show the same fur and colours as the game.
// Fur edges are partial coverage, so each portrait is rendered over black and over white and the alpha is
// recovered from the difference (soft fuzzy edges survive on any card background).
import * as THREE from 'three';
import { Rig } from '../entities/rig.js';
import { TEAM_INFO } from '../core/config.js';

export async function renderPortraits(roster, size = 256, onProgress = () => {}) {
  const glCanvas = document.createElement('canvas');
  const r = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: false, antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(size, size, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#dfe4ff', '#e8a77f', 0.8));
  const key = new THREE.DirectionalLight('#fff0dc', 1.25);
  key.position.set(2.5, 4, 5);
  const rim = new THREE.DirectionalLight('#ffd2ad', 0.9);
  rim.position.set(-3, 2.5, -4);
  scene.add(key, rim);
  const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 60);

  const out = document.createElement('canvas');
  out.width = out.height = size;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  const grab = clear => {
    r.setClearColor(clear, 1);
    r.render(scene, cam);
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(glCanvas, 0, 0);
    return ctx.getImageData(0, 0, size, size);
  };

  const box = new THREE.Box3(), c = new THREE.Vector3(), s = new THREE.Vector3();
  for (const [i, def] of roster.entries()) {
    onProgress(i / roster.length);
    await new Promise(res => { requestAnimationFrame(() => res()); setTimeout(res, 60); });
    const rig = new Rig(def, TEAM_INFO[0].color);
    rig.root.rotation.y = 0.38;
    scene.add(rig.root);
    rig.syncMatrices();
    box.setFromObject(rig.root).getCenter(c);
    box.getSize(s);
    const half = Math.max(s.x, s.y) * 0.5 * 1.1;
    cam.position.set(c.x, c.y + 0.2, c.z + half / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) + s.z * 0.5);
    cam.lookAt(c.x, c.y, c.z);

    const black = grab(0x000000), white = grab(0xffffff);
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      // white - black = (1 - alpha) per channel; colour = black / alpha.
      const d = (white.data[i] - black.data[i] + white.data[i + 1] - black.data[i + 1] + white.data[i + 2] - black.data[i + 2]) / 3;
      const a = Math.min(255, Math.max(0, 255 - d));
      img.data[i + 3] = a;
      if (a > 0) for (let k = 0; k < 3; k++) img.data[i + k] = Math.min(255, black.data[i + k] * 255 / a);
    }
    ctx.putImageData(img, 0, 0);
    def.portrait = out.toDataURL('image/png');
    scene.remove(rig.root);
  }
  r.dispose();
  r.forceContextLoss();
}
