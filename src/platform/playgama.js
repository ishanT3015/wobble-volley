// Playgama Bridge integration (playgama build only). Covers their required steps: init, game_ready,
// pause + audio state events, settings saved through bridge.storage (never localStorage), and an
// interstitial between matches (never on the first play, never during a rally).
// Everything degrades gracefully: if the Bridge can't load (offline, local file), the game just runs.
let bridge = null;

export async function initPlaygama() {
  try {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://bridge.playgama.com/v2/stable/playgama-bridge.js';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    bridge = window.bridge || null;
    await bridge?.initialize();
  } catch (err) {
    console.warn('Playgama Bridge unavailable', err);
    bridge = null;
  }
}

// Everything the player picks in the menu, plus the two volume sliders, saved as one key.
const SAVE_KEY = 'wobble_settings';

export async function hookPlaygama(game) {
  if (!bridge) return;
  const audio = game.audio;
  const ui = game.ui;
  const $ = id => document.getElementById(id);

  // ── sound: our mute button, the platform's audio setting, ads and the background all combine ──
  const applyMute = () => {
    if (audio.master) audio.master.gain.value = audio.muted || audio.sdkMuted || audio.adMuted || audio.bgMuted ? 0 : audio.volume;
  };
  audio.sdkMuted = bridge.platform.isAudioEnabled === false;
  bridge.platform.on(bridge.EVENT_NAME.AUDIO_STATE_CHANGED, on => { audio.sdkMuted = !on; applyMute(); });
  for (const name of ['start', 'setVolume', 'toggleMute']) {
    const fn = audio[name].bind(audio);
    audio[name] = (...a) => { const r = fn(...a); applyMute(); return r; };
  }

  // ── pause: the platform asks (tab switch, its own overlays), and we also go quiet when hidden ──
  let platformPaused = false;
  const syncBackground = () => { audio.bgMuted = platformPaused || document.hidden; applyMute(); };
  bridge.platform.on(bridge.EVENT_NAME.PAUSE_STATE_CHANGED, paused => {
    platformPaused = paused;
    if (paused) game.togglePause(true);
    syncBackground();
  });
  document.addEventListener('visibilitychange', syncBackground);

  // ── saved settings ──
  const sliders = { volume: 'vol', music: 'mus' };
  const snapshot = () => JSON.stringify({
    ...ui.choices,
    volume: +$('vol').value,
    music: +$('mus').value,
  });
  try {
    const [raw] = await bridge.storage.get([SAVE_KEY]);
    const saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (saved && typeof saved === 'object') {
      if (Number.isInteger(saved.character) && saved.character >= 0 && saved.character < game.roster.length) ui.selectCharacter(saved.character);
      // Segmented choices: press the saved button so every side effect (theme, quality) runs as usual.
      const segs = { mode: 'modeSeg', difficulty: 'diffSeg', chaos: 'chaosSeg', coop: 'coopSeg', quality: 'menuQualSeg', theme: 'themeSeg' };
      for (const [key, id] of Object.entries(segs)) {
        if (saved[key] == null || saved[key] === ui.choices[key]) continue;
        [...($(id)?.querySelectorAll('button') || [])].find(b => b.dataset.v === String(saved[key]))?.click();
      }
      for (const [key, id] of Object.entries(sliders)) {
        if (typeof saved[key] !== 'number') continue;
        for (const el of [$(id), $('menu' + id[0].toUpperCase() + id.slice(1))]) if (el) el.value = saved[key];
        key === 'volume' ? audio.setVolume(saved[key] / 100) : audio.setMusic(saved[key] / 100);
      }
    }
  } catch (err) { console.warn('settings load', err); }

  let lastSaved = snapshot(), saveTimer = null;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const now = snapshot();
      if (now === lastSaved) return;
      lastSaved = now;
      bridge.storage.set([SAVE_KEY], [now]).catch(err => console.warn('settings save', err));
    }, 400);
  };
  document.addEventListener('click', save);
  document.addEventListener('change', save);

  // ── interstitial before every match after the first (Bridge enforces its own minimum gap) ──
  let matches = 0, waiting = null;
  bridge.advertisement.on(bridge.EVENT_NAME.INTERSTITIAL_STATE_CHANGED, state => {
    if (state === 'opened') {
      audio.adMuted = true; applyMute();
      game.togglePause(true); // only does anything if an ad ever lands mid-match
    } else if (state === 'closed' || state === 'failed') {
      audio.adMuted = false; applyMute();
    }
    waiting?.(state);
  });
  const startMatch = game.startMatch.bind(game);
  game.startMatch = () => {
    if (waiting) return;
    if (matches++ === 0 || !bridge.advertisement.isInterstitialSupported) return startMatch();
    let shown = false, timer = null;
    const go = () => { clearTimeout(timer); waiting = null; startMatch(); };
    // No ad (throttled, no fill, blocked) shows up as nothing happening: don't keep the player waiting.
    const giveUp = ms => { clearTimeout(timer); timer = setTimeout(() => { if (!shown) go(); }, ms); };
    waiting = state => {
      if (state === 'loading') giveUp(6000);
      else if (state === 'opened') { shown = true; clearTimeout(timer); }
      else if (state === 'closed' || state === 'failed') go();
    };
    giveUp(1200);
    bridge.advertisement.showInterstitial('match_start');
  };
}

// Called once our loading screen is gone and the menu is clickable: the platform drops its own loader.
export function playgamaReady() {
  bridge?.platform.sendMessage('game_ready');
}
