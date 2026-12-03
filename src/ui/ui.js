// DOM side of the game: menus, HUD, callouts, banners, world labels and results.
import * as THREE from 'three';
import { MATCH } from '../core/config.js';
import { specialFor } from '../entities/specials.js';

const $ = id => document.getElementById(id);
const _v = new THREE.Vector3();

export class UI {
  constructor(game) {
    this.game = game;
    this.camera = game.renderer.camera;
    this.calloutsEl = $('callouts');
    this.labelsEl = $('labels');
    this.labels = new Map();
    this.lastHint = '';
    this.bannerTimer = null;
    this.hintTimer = null;
    this.calloutBudget = 0;
    this.choices = { character: 0, mode: '2', difficulty: 'normal', chaos: 'on', coop: 'off', theme: 'sunset' };
  }

  // ── menus ──
  buildRoster(roster) {
    const el = $('roster');
    el.innerHTML = roster.map((c, i) => `<button class="card" data-i="${i}" title="${c.name} the ${c.species}" aria-label="${c.name} the ${c.species}"><img src="${c.portrait}" alt=""></button>`).join('');
    el.querySelectorAll('.card').forEach(b => b.addEventListener('click', () => { this.selectCharacter(+b.dataset.i); this.game.audio.squeak(0.9 + Math.random() * 0.4); }));
    this.roster = roster;
    this.selectCharacter(0);
  }

  selectCharacter(i) {
    this.choices.character = i;
    document.querySelectorAll('#roster .card').forEach((b, j) => b.classList.toggle('on', i === j));
    const c = this.roster[i];
    const bar = (label, v) => `<span class="stat">${label}<i><b style="width:${Math.round(Math.min(100, Math.max(12, 30 + (v - 0.85) * 150)))}%"></b></i></span>`;
    $('charInfo').innerHTML = `<div class="pc-top"><img src="${c.portrait}" alt=""><div><div class="pc-name">${c.name}</div><div class="pc-role">${c.species} · ${c.role}</div></div></div>
      <p class="pc-line">“${c.line}”</p>
      <div class="stats">${bar('SPEED', c.speed)}${bar('JUMP', c.jump)}${bar('REACH', c.reach)}${bar('WEIGHT', c.mass * 0.75)}${bar('SMASH', c.smash)}</div>`;
    this.game.previewCharacter?.(i);
  }

  wireSegments() {
    const seg = (id, key) => {
      const el = $(id);
      el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        this.choices[key] = b.dataset.v;
        // The graphics choice lives in both the menu and the pause screen: keep them in step.
        if (key === 'quality') for (const other of ['qualSeg', 'menuQualSeg']) $(other)?.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === b.dataset.v));
        this.game.audio.tone?.(520 + Math.random() * 120, 0.07, 'sine', 0.05);
        if (key === 'quality') this.game.renderer.setQuality(b.dataset.v);
        if (key === 'theme') this.game.applyTheme(b.dataset.v);
      }));
    };
    seg('modeSeg', 'mode'); seg('diffSeg', 'difficulty'); seg('chaosSeg', 'chaos'); seg('coopSeg', 'coop'); seg('qualSeg', 'quality'); seg('menuQualSeg', 'quality'); seg('themeSeg', 'theme');
  }

  show(id) { $(id).classList.remove('hidden'); }
  hide(id) { $(id).classList.add('hidden'); }

  // ── HUD ──
  startMatch(human, mode) {
    this.show('hud');
    $('goal').textContent = mode === 'practice' ? 'PRACTICE · NO SCORE, ALL VIBES' : `FIRST TO ${MATCH.pointsToWin} · ${mode === '3' ? '3 VS 3' : '2 VS 2'}`;
    $('badge').innerHTML = `<img src="${human.def.portrait}" alt=""><span>${human.def.name}<small>${human.def.role}</small></span>`;
    if (MATCH.specials) {
      const sp = specialFor(human.def.id);
      $('specialIcon').textContent = sp.icon;
      $('specialName').textContent = sp.name;
    } else {
      // The ring shows the Power Dash (E) recharging.
      $('specialIcon').textContent = '⚡';
      $('specialName').textContent = 'POWER DASH';
      $('specialKey').textContent = 'E · RB';
    }
    this.specialWasReady = true;
    this.setScore([0, 0], true);
    this.setCombo([0, 0]);
    this.setEvent(null);
    this.clearLabels();
  }

  setScore(s, silent) {
    for (const i of [0, 1]) {
      const el = $('s' + i);
      if (el.textContent !== String(s[i]) && !silent) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
      el.textContent = s[i];
    }
  }
  flashScore() {}

  setCombo(c) {
    $('m0').style.width = c[0] + '%';
    $('m1').style.width = c[1] + '%';
    $('m0v').textContent = Math.round(c[0]) + '%';
    $('meter0').classList.toggle('full', c[0] >= 100);
  }

  setTouches(t) {
    const g = this.game, el = $('touches');
    const n = t[0];
    el.classList.toggle('show', g.match.state === 'rally' && n > 0);
    el.querySelectorAll('i').forEach((d, i) => { d.classList.toggle('used', i < n); d.classList.toggle('last', n >= MATCH.maxTouches && i === MATCH.maxTouches - 1); });
  }

  // The CLASH prompt ("press E") and the tug-of-war bar while both sides mash. p > 0 favours the defenders.
  clash(s) {
    const el = $('clash');
    if (!s) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.dataset.phase = s.phase;
    if (s.phase === 'ring') {
      const r = $('clashRing');
      r.style.opacity = s.ring === null ? '0' : '1';
      if (s.ring !== null) r.style.transform = `scale(${s.ring.toFixed(3)})`;
      [...$('clashPips').children].forEach((p, i) => { p.className = s.results[i] || ''; });
      if (s.flash) el.dataset.flash = s.flash; else delete el.dataset.flash;
    }
  }

  rally(n) { $('rally').textContent = n >= 4 ? `${n} HIT RALLY` : ''; }

  setEvent(name, icon) {
    const el = $('event');
    if (!name) { el.classList.add('hidden'); return; }
    el.textContent = `${icon} ${name} · THIS RALLY`;
    el.classList.remove('hidden');
  }

  hint(text) {
    if (this.game.demo) return;
    if (text === this.lastHint) return;
    this.lastHint = text;
    $('hint').textContent = text;
    clearTimeout(this.hintTimer);
    if (text) this.hintTimer = setTimeout(() => { if (this.lastHint === text) { $('hint').textContent = ''; this.lastHint = ''; } }, 6500);
  }

  banner(title, style = '', sub = '') {
    if (this.game.demo) return;
    const el = $('banner');
    el.className = 'banner';
    el.querySelector('.banner-title').textContent = title;
    el.querySelector('.banner-sub').textContent = sub || '';
    void el.offsetWidth;
    el.className = `banner show ${style}`;
  }

  callout(text, worldPos, style = 'good') {
    if (!text || this.game.demo) return;
    if (this.calloutBudget > 4) return;
    this.calloutBudget++;
    _v.set(worldPos.x, worldPos.y + 1.1, worldPos.z).project(this.camera);
    if (_v.z > 1) return;
    const el = document.createElement('div');
    el.className = `callout ${style}`;
    el.textContent = text;
    el.style.left = `${(_v.x * 0.5 + 0.5) * 100}%`;
    el.style.top = `${(-_v.y * 0.5 + 0.5) * 100}%`;
    this.calloutsEl.appendChild(el);
    setTimeout(() => el.remove(), 1150);
  }

  flash(v) { $('flash').style.opacity = v; }

  // Name tags above players and a "SPIKE!" tag when a set is coming to you.
  updateLabels() {
    this.calloutBudget = Math.max(0, this.calloutBudget - 0.15);
    const g = this.game;
    const want = new Map();
    for (const ch of g.characters) {
      if (!ch.human) continue;
      const coop = g.characters.filter(c => c.human).length > 1;
      const spike = g.balls.some(b => b.intent?.recipient === ch && b.intent.kind === 'set');
      want.set(ch, { text: spike ? 'SPIKE IT!' : coop ? `P${ch.padIndex + 1}` : 'YOU', cls: spike ? 'spike' : ch.padIndex === 1 ? 'p2' : 'sun' });
    }
    for (const [ch, el] of this.labels) if (!want.has(ch)) { el.remove(); this.labels.delete(ch); }
    for (const [ch, w] of want) {
      let el = this.labels.get(ch);
      if (!el) { el = document.createElement('div'); this.labelsEl.appendChild(el); this.labels.set(ch, el); }
      if (el.textContent !== w.text) el.textContent = w.text;
      el.className = `label ${w.cls}`;
      _v.copy(ch.rig.root.position); _v.y += 1.85;
      _v.project(this.camera);
      el.style.display = _v.z > 1 ? 'none' : '';
      el.style.left = `${(_v.x * 0.5 + 0.5) * 100}%`;
      el.style.top = `${(-_v.y * 0.5 + 0.5) * 100}%`;
    }
  }

  updateSpecial(ch) {
    if (!ch) return;
    if (!MATCH.specials) {
      const el = $('special'), g = this.game;
      const left = Math.max(0, (ch.powerReadyAt || 0) - g.clock);
      el.style.setProperty('--p', (1 - left / MATCH.powerCooldown).toFixed(3));
      const ready = left <= 0, nova = g.match.combo[ch.team] >= 100;
      el.classList.toggle('ready', ready);
      $('specialName').textContent = nova ? 'SUPERNOVA DASH' : 'POWER DASH';
      if (ch.powerDash && !el.classList.contains('used')) { el.classList.add('used'); setTimeout(() => el.classList.remove('used'), 400); }
      this.specialWasReady = ready;
      return;
    }
    const el = $('special');
    const def = specialFor(ch.def.id);
    const p = 1 - ch.specialCooldown / def.cooldown;
    el.style.setProperty('--p', p.toFixed(3));
    const ready = ch.specialCooldown <= 0 && !ch.special;
    el.classList.toggle('ready', ready);
    if (ch.special && !el.classList.contains('used')) { el.classList.add('used'); setTimeout(() => el.classList.remove('used'), 400); }
    if (ready && !this.specialWasReady) this.game.audio.cue();
    this.specialWasReady = ready;
  }

  clearLabels() { for (const el of this.labels.values()) el.remove(); this.labels.clear(); }

  results(scores, stats, human) {
    const won = scores[0] > scores[1];
    const panel = document.querySelector('.results-panel');
    panel.classList.toggle('won', won);
    $('resKicker').textContent = won ? 'Victory' : 'Full time';
    $('resTitle').textContent = won ? pickLine(['Sun Club, absolute legends.', 'Victory tastes like sunscreen.', 'Sand everywhere. Trophy in hand.']) : pickLine(['A glorious, sandy defeat.', 'High Tide washed you out.', 'Next time. Probably.']);
    $('resSub').textContent = won ? 'The ocean salutes you.' : 'At least you looked fabulous.';
    $('resImg').src = human.def.portrait;
    $('resS0').textContent = scores[0];
    $('resS1').textContent = scores[1];
    document.querySelector('.rs-sun').classList.toggle('lead', scores[0] >= scores[1]);
    document.querySelector('.rs-tide').classList.toggle('lead', scores[1] >= scores[0]);
    const s = stats.get(human) || {};
    const tiles = [
      ['hit', 'Hits', s.hits || 0],
      ['star', 'Perfect hits', s.perfects || 0],
      ['bolt', 'Power dashes', s.dashes || 0],
      ['target', 'Aces', s.aces || 0],
      ['wave', 'Dives & saves', s.flops || 0],
      ['heart', 'Assists & launches', (s.assists || 0) + (s.launches || 0)],
    ];
    // Highlight what you did most of (relative to how often it usually happens).
    const weight = { hit: 0.25, star: 0.5, bolt: 1, target: 2, wave: 0.6, heart: 1.5 };
    let best = -1, bestScore = 0;
    tiles.forEach(([k, , v], i) => { const sc = v * weight[k]; if (sc > bestScore) { bestScore = sc; best = i; } });
    $('awards').innerHTML = tiles.map(([k, w, v], n) => `<div class="award${n === best ? ' best' : ''}" style="animation-delay:${0.08 + n * 0.06}s"><span class="ico">${ICONS[k]}</span><b>${v}</b><span class="what">${w}</span></div>`).join('');
    this.show('results');
  }
}

const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  hit: svg('<circle cx="12" cy="12" r="8.5"/><path d="M5 9.5c4 1.5 9.5 1 14-1.5M6.5 17c2-4 6.5-7 11.5-7.5M12 3.5c-2 4-2 11 1 17"/>'),
  star: svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  bolt: svg('<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>'),
  target: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>'),
  wave: svg('<path d="M2.5 15c2.5 0 2.5-2.5 5-2.5s2.5 2.5 5 2.5 2.5-2.5 5-2.5 2.5 2.5 4 2.5M2.5 19.5c2.5 0 2.5-2.5 5-2.5s2.5 2.5 5 2.5 2.5-2.5 5-2.5 2.5 2.5 4 2.5M7 9.5a5 5 0 0 1 10 0"/>'),
  heart: svg('<path d="M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10z"/>'),
};

function pickLine(a) { return a[Math.floor(Math.random() * a.length)]; }
