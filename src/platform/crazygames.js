// CrazyGames integration (crazygames build only). SDK v3: loading + gameplay events, a midgame ad between
// matches (never on the first play, never during a rally), and their site-wide mute setting.
// Everything degrades gracefully: if the SDK can't load (offline, local file), the game just runs.
let SDK = null;

export async function initCrazy() {
  try {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    SDK = window.CrazyGames?.SDK || null;
    await SDK?.init();
    SDK?.game.loadingStart();
  } catch (err) {
    console.warn('CrazyGames SDK unavailable', err);
    SDK = null;
  }
}

export function hookCrazy(game) {
  if (!SDK) return;
  SDK.game.loadingStop();
  const audio = game.audio;

  // Their mute setting and our own mute button combine.
  const applyMute = () => { if (audio.master) audio.master.gain.value = audio.muted || audio.sdkMuted || audio.adMuted ? 0 : audio.volume; };
  audio.sdkMuted = !!SDK.game.settings?.muteAudio;
  SDK.game.addSettingsChangeListener?.(s => { audio.sdkMuted = !!s.muteAudio; applyMute(); });
  for (const name of ['start', 'setVolume', 'toggleMute']) {
    const fn = audio[name].bind(audio);
    audio[name] = (...a) => { const r = fn(...a); applyMute(); return r; };
  }

  // Gameplay events: playing = a match on screen and not paused.
  let playing = false;
  const sync = () => {
    const now = game.mode === 'play' && !game.paused && document.getElementById('results').classList.contains('hidden');
    if (now !== playing) { playing = now; now ? SDK.game.gameplayStart() : SDK.game.gameplayStop(); }
  };
  setInterval(sync, 250);

  // Midgame ad before every match after the first (CrazyGames paces how often one actually shows).
  let matches = 0, adShowing = false;
  const startMatch = game.startMatch.bind(game);
  game.startMatch = () => {
    if (adShowing) return;
    if (matches++ === 0) return startMatch();
    adShowing = true;
    const done = () => { adShowing = false; audio.adMuted = false; applyMute(); startMatch(); };
    SDK.ad.requestAd('midgame', {
      adStarted: () => { audio.adMuted = true; applyMute(); },
      adFinished: done,
      adError: done,
    });
  };
}
