import { Renderer } from './render/renderer.js';
import { Physics } from './core/physics.js';
import { loadRoster } from './entities/assets.js';
import { Game } from './game/game.js';
import { installDebug } from './debug.js';
import { renderPortraits } from './render/portraits.js';

const $ = id => document.getElementById(id);

// Loading bar: each step owns a slice of the bar and the text says what's happening.
const text = () => $('loading').querySelector('.loading-text');
const nextFrame = () => new Promise(r => { requestAnimationFrame(() => r()); setTimeout(r, 60); });
const setBar = p => { $('loadFill').style.transform = `scaleX(${p.toFixed(3)})`; $('loadPct').textContent = Math.round(p * 100) + '%'; };
async function step(from, to, label) { setBar(from); text().textContent = label; await nextFrame(); return p => setBar(from + (to - from) * p); }

async function boot() {
  try {
    // CrazyGames build: SDK first, so their loading screen tracks ours.
    const crazy = __PLATFORM__ === 'crazygames' ? await import('./platform/crazygames.js') : null;
    if (crazy) await crazy.initCrazy();
    const playgama = __PLATFORM__ === 'playgama' ? await import('./platform/playgama.js') : null;
    if (playgama) await playgama.initPlaygama();
    await step(0.03, 0.08, 'Waking up the beach');
    const renderer = new Renderer($('game'));
    await step(0.08, 0.15, 'Raking the sand');
    const physics = await Physics.create();
    const fluff = await step(0.15, 0.7, 'Fluffing the plushies');
    const roster = await loadRoster((p, name) => { fluff(p); text().textContent = `Fluffing ${name}`; });
    // Fresh portraits from the furry models; the bundled ones stay as a fallback.
    const snap = await step(0.7, 0.88, 'Taking portraits');
    try { await renderPortraits(roster, 256, snap); } catch (err) { console.warn('portraits', err); }
    await step(0.88, 1, 'Waxing the net');
    const game = new Game(renderer, physics, roster);
    // Compile shaders up front so the first rally doesn't hitch.
    renderer.renderer.compile(renderer.scene, renderer.camera);
    game.run();
    window.__wobble = game;
    installDebug(game);
    // Touch builds (CrazyGames, Playgama, YouTube Playables, Android) get on-screen controls; the desktop file has none.
    if (__PLATFORM__ !== 'desktop') (await import('./platform/touch.js')).installTouch(game);
    if (crazy) crazy.hookCrazy(game);
    if (playgama) await playgama.hookPlaygama(game);
    document.body.dataset.ready = '1';
    setBar(1);
    text().textContent = 'Ready';
    setTimeout(() => {
      $('loading').classList.add('done');
      game.setTab('play');
      $('menu').classList.remove('hidden');
      playgama?.playgamaReady();
    }, 400);
  } catch (err) {
    console.error(err);
    $('error').classList.remove('hidden');
    $('errorText').textContent = /WebGL/i.test(err.message)
      ? 'WebGL is unavailable. Turn on hardware acceleration in your browser and reload.'
      : 'Something went wrong while loading: ' + err.message;
  }
}

boot();
