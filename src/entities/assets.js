import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import rosterMeta from '../../assets/roster.json';
import { buildPlush } from './plush.js';
import pip from '../../assets/models/pip.glb';
import mochi from '../../assets/models/mochi.glb';
import skip from '../../assets/models/skip.glb';
import miso from '../../assets/models/miso.glb';
import nori from '../../assets/models/nori.glb';
import reef from '../../assets/models/reef.glb';
import sprig from '../../assets/models/sprig.glb';
import pipP from '../../assets/portraits/pip.png';
import mochiP from '../../assets/portraits/mochi.png';
import skipP from '../../assets/portraits/skip.png';
import misoP from '../../assets/portraits/miso.png';
import noriP from '../../assets/portraits/nori.png';
import reefP from '../../assets/portraits/reef.png';
import sprigP from '../../assets/portraits/sprig.png';

const MODELS = { pip, mochi, skip, miso, nori, reef, sprig };
const PORTRAITS = { pip: pipP, mochi: mochiP, skip: skipP, miso: misoP, nori: noriP, reef: reefP, sprig: sprigP };

// Per-character feel. Stats come from the original roster; the soft-body numbers give each one its own weight.
const FEEL = {
  pip:   { jiggle: 1.0, ears: 1.0, tail: 1.0, waddle: 1.0, bounce: 1.0, flipper: false, taunt: 'spin' },
  mochi: { jiggle: 1.45, ears: 0.6, tail: 0.5, waddle: 1.25, bounce: 0.8, flipper: false, taunt: 'belly' },
  skip:  { jiggle: 0.9, ears: 0.35, tail: 0.6, waddle: 0.8, bounce: 1.5, flipper: false, taunt: 'hop' },
  miso:  { jiggle: 0.85, ears: 1.1, tail: 1.3, waddle: 0.9, bounce: 1.1, flipper: false, taunt: 'sneaky' },
  nori:  { jiggle: 1.15, ears: 0, tail: 0.8, waddle: 1.9, bounce: 0.7, flipper: true, taunt: 'flap' },
  reef:  { jiggle: 0.8, ears: 0, tail: 1.4, waddle: 1.1, bounce: 0.9, flipper: true, taunt: 'chomp' },
  sprig: { jiggle: 1.2, ears: 1.3, tail: 1.2, waddle: 1.0, bounce: 1.2, flipper: false, taunt: 'wiggle' },
};

export async function loadRoster(onProgress = () => {}) {
  const loader = new GLTFLoader();
  const parse = bytes => new Promise((resolve, reject) => {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    loader.parse(buffer, '', g => resolve(g.scene), reject);
  });
  const scenes = await Promise.all(rosterMeta.map(c => parse(MODELS[c.id])));
  const out = [];
  for (let i = 0; i < rosterMeta.length; i++) {
    const c = rosterMeta[i];
    onProgress(i / rosterMeta.length, c.name);
    await new Promise(r => { requestAnimationFrame(() => r()); setTimeout(r, 60); });
    const plush = buildPlush(scenes[i], c.id);
    out.push({ ...c, portrait: PORTRAITS[c.id], template: scenes[i], feel: FEEL[c.id], plush, measure: measure(scenes[i]) });
  }
  return out;
}

// Measures the head so the physical head contact matches each model.
function measure(scene) {
  scene.updateMatrixWorld(true);
  const head = scene.getObjectByName('Head');
  const box = new THREE.Box3();
  if (head) box.setFromObject(head);
  else box.set(new THREE.Vector3(-0.55, 1.3, -0.4), new THREE.Vector3(0.55, 2.15, 0.5));
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const full = new THREE.Box3().setFromObject(scene);
  return {
    headCenter: center,
    headRadius: Math.max(size.x, size.y) * 0.5 * 0.92,
    neck: Math.max(1.05, box.min.y + 0.12),
    height: full.max.y,
  };
}
