// CLASH: the counter to a Supernova / Tidal Slam. When one team fires its full-meter fireball and the other
// team has at least half a Team Spirit meter, time nearly stops and the defenders get a second to press E.
// If they do, they rocket into the fireball and the two meet in mid-air with a blast. Then it's a timing duel:
// three rings close in on the ball, one after another, and whoever's human presses HIT as each ring closes
// wins that beat. Best of three; the ball is shoved toward whoever is losing, and at the end it blasts down
// onto the loser's court, still on fire.
import * as THREE from 'three';
import { TEAM_INFO } from '../core/config.js';
import { clamp, chance, rand, pick } from '../core/math.js';
import { attackTarget, solveShot } from './shots.js';

const WINDOW = 1.0;      // REAL seconds to answer with E (the game crawls at SLOW while it's open)
const SLOW = 0.12;       // time scale during the window, so the fireball hangs in the air
const COST = 50;         // Team Spirit a clash costs (a Supernova needs 100, so you can save up for both)
const BEATS = 3;         // rings in the duel (best of)
const RING = 0.85;       // real seconds for a ring to close
const GAP = 0.4;         // pause between rings
const PERFECT = 0.07;    // seconds either side of the close for a PERFECT
const SHOVE = 1.5;       // metres the ball slides toward the losing side per beat lead

export class Clash {
  constructor(game) {
    this.game = game;
    this.window = null;  // { ball, atkTeam, defTeam, until, aiAt }
    this.active = null;  // { ball, atkTeam, defTeam, defSide, center, beat, beatStart, wins, results }
  }

  get busy() { return !!(this.window || this.active); }

  reset() {
    if (this.active?.ball.alive) this.active.ball.release();
    this.window = this.active = null;
    this.game.ui.clash(null);
  }

  // Called when a Supernova fireball leaves the attacker's hand.
  offer(ball, atkTeam) {
    const g = this.game, m = g.match;
    const defTeam = 1 - atkTeam;
    if (this.busy || m.state !== 'rally') return;
    const defenders = g.teamOf(defTeam);
    if (!defenders.length) return;
    const human = defenders.some(c => c.human);
    if (m.combo[defTeam] < COST) {
      if (human) g.ui.hint(`Save ${COST}% Team Spirit to CLASH their Supernova with E!`);
      return;
    }
    // AI defenders answer after a human-ish reaction (in real time), more often the better they are.
    const aiAt = human ? null : chance(0.35 + 0.5 * g.ai.skill) ? g.time + rand(0.25, 0.6) : Infinity;
    this.window = { ball, atkTeam, defTeam, until: g.time + WINDOW, aiAt };
    g.juice.slowmo(SLOW, WINDOW * 1.6);
    if (human) g.ui.clash({ phase: 'prompt' });
  }

  // E pressed by a human during the window. Returns true if it started a clash (so it isn't a Power Dash).
  tryAnswer(ch) {
    const w = this.window;
    if (!w || ch.team !== w.defTeam) return false;
    this.start(ch);
    return true;
  }

  start(defender) {
    const g = this.game, m = g.match, w = this.window;
    this.window = null;
    const ball = w.ball;
    if (!ball.alive || ball.held) { g.ui.clash(null); return; }
    m.combo[w.defTeam] = Math.max(0, m.combo[w.defTeam] - COST);
    g.ui.setCombo(m.combo);
    // Meet it in the air just on the defenders' side of the net.
    const defSide = TEAM_INFO[w.defTeam].side;
    const center = new THREE.Vector3(g.netX() + defSide * 1.6, clamp(ball.pos.y, 3.2, 4.6), clamp(ball.pos.z, -3.5, 3.5));
    ball.hold(ball.pos.clone());
    ball.fire = 3;
    for (const c of g.characters) ball.cool.set(c, g.clock + 6);
    // The defender rockets up into it.
    if (defender && !defender.carriedBy && defender.state !== 'ragdoll') {
      const T = 0.32, gy = -g.physics.world.gravity.y;
      const target = center.clone().add(new THREE.Vector3(defSide * 0.9, -0.8, 0));
      const v = target.sub(defender.center).divideScalar(T);
      v.y += 0.5 * gy * T;
      if (defender.carrying) g.coop.drop(defender);
      defender.move = null;
      defender.launch(v, null);
    }
    const humanTeam = [w.defTeam, w.atkTeam].find(t => g.teamOf(t).some(c => c.human)) ?? null;
    this.active = { ball, atkTeam: w.atkTeam, defTeam: w.defTeam, defSide, center, from: ball.pos.clone(), t0: g.time,
      humanTeam, beat: 0, beatStart: g.time + 0.5, wins: { [w.defTeam]: 0, [w.atkTeam]: 0 }, results: [], flash: null };
    // The two fireballs meet.
    g.juice.slowmo(1, 0.01);
    g.juice.hitstop(0.14);
    g.juice.flash(0.7);
    g.juice.shake(0.85);
    g.juice.punch(0.6);
    g.fx.shockwave(center.clone(), 4);
    g.fx.hitBurst(center.clone(), 2.2, true);
    g.fx.stars(center.clone(), 2);
    g.audio.boom();
    g.venue.ooh(1);
    g.ui.banner('CLASH!!', 'combo', humanTeam !== null ? 'Hit J as the rings close!' : '');
    this.showUi();
  }

  // Grace (seconds) either side of a ring closing that still counts. Tighter against better AI.
  get good() { return 0.19 - 0.06 * this.game.ai.skill; }

  showUi() {
    const g = this.game, a = this.active;
    const now = g.time;
    const t = now - a.beatStart;
    const ring = t < 0 ? null : Math.max(0.55, 1 + 2.2 * (1 - t / RING));
    // Results from the human's point of view (or the defenders', when only AI is playing).
    const me = a.humanTeam ?? a.defTeam;
    g.ui.clash({ phase: 'ring', ring, results: a.results.map(r => r === me ? 'win' : 'lose'), flash: a.flash && now < a.flash.until ? a.flash.kind : null });
  }

  // Each simulation step, with this step's intents.
  step(dt, intents) {
    const g = this.game;
    const w = this.window;
    if (w) {
      if (!w.ball.alive || g.match.state !== 'rally') { this.window = null; g.ui.clash(null); }
      else if (w.aiAt !== null && g.time >= w.aiAt) {
        const def = g.teamOf(w.defTeam).filter(c => c.state === 'normal' || c.state === 'launched')
          .sort((a, b) => a.center.distanceTo(w.ball.pos) - b.center.distanceTo(w.ball.pos))[0];
        this.start(def || null);
      } else if (g.time > w.until || ((w.ball.pos.x - g.netX()) * TEAM_INFO[w.defTeam].side > 3 && w.ball.pos.y < 1.6)) {
        this.window = null;
        g.ui.clash(null);
        g.juice.slowmo(1, 0.01);   // missed it: back to full speed
      }
    }
    const a = this.active;
    if (!a) return;
    const ball = a.ball;
    if (!ball.alive) { this.active = null; g.ui.clash(null); return; }
    const now = g.time, close = a.beatStart + RING;
    if (now >= a.beatStart) {
      if (a.humanTeam !== null) {
        const pressed = g.teamOf(a.humanTeam).some(h => h.human && intents.get(h)?.hit);
        const off = now - close;
        if (pressed) this.resolve(a.humanTeam, Math.abs(off) <= PERFECT ? 'perfect' : Math.abs(off) <= this.good ? 'good' : 'early');
        else if (off > this.good) this.resolve(a.humanTeam, 'late');
      } else if (now >= close) {
        this.resolve(chance(0.5) ? a.defTeam : a.atkTeam, 'good');
      }
    }
    if (!this.active) return;
    // The ball strains toward whoever is losing, trembling.
    const lead = (a.wins[a.defTeam] - a.wins[a.atkTeam]) / 2;
    const k = clamp((now - a.t0) / 0.15, 0, 1);
    const pos = a.from.clone().lerp(a.center, k);
    pos.x -= a.defSide * lead * SHOVE;
    const shake = now >= a.beatStart ? 0.03 + 0.07 * clamp((now - a.beatStart) / RING, 0, 1) : 0.03;
    pos.x += rand(-shake, shake); pos.y += rand(-shake, shake);
    ball.rb.setTranslation(pos, true);
    ball.rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
    ball.pos.copy(pos);
    ball.fire = 3;
    if (Math.random() < 0.4) g.fx.sparkleTrail(pos.clone(), '#ff8a3a');
    this.showUi();
  }

  // One ring is decided. kind is from the human team's side: perfect / good win it, early / late lose it.
  resolve(team, kind) {
    const g = this.game, a = this.active;
    const won = kind === 'perfect' || kind === 'good';
    const winner = won ? team : (team === a.defTeam ? a.atkTeam : a.defTeam);
    a.wins[winner]++;
    a.results.push(winner);
    a.flash = { kind: won ? kind : 'miss', until: g.time + 0.35 };
    const at = a.ball.pos.clone();
    if (a.humanTeam !== null) g.ui.callout(kind === 'perfect' ? 'PERFECT!' : kind === 'good' ? pick(['NICE!', 'GOT IT!']) : kind === 'early' ? 'TOO EARLY!' : 'TOO LATE!', at, won ? (kind === 'perfect' ? 'perfect' : 'big') : 'bad');
    g.juice.shake(kind === 'perfect' ? 0.5 : 0.3);
    g.juice.punch(kind === 'perfect' ? 0.45 : 0.25);
    if (kind === 'perfect') g.juice.flash(0.35);
    g.fx.hitBurst(at, kind === 'perfect' ? 1.6 : 1, true);
    g.audio.bonk(kind === 'perfect' ? 1.3 : 0.9, 'body');
    const need = Math.ceil(BEATS / 2);
    if (a.wins[winner] >= need) { this.finish(winner); return; }
    a.beat++;
    a.beatStart = g.time + GAP;
  }

  finish(winner) {
    const g = this.game, m = g.match, a = this.active;
    this.active = null;
    const ball = a.ball;
    const loser = winner === a.defTeam ? a.atkTeam : a.defTeam;
    ball.release();
    // A short grace so nobody still flying from the clash bumps it on the way out.
    for (const c of g.characters) ball.cool.set(c, g.clock + 0.35);
    // Credit the winners with the touch, so the point (or an out) is scored the right way.
    const toucher = g.teamOf(winner).sort((x, y) => x.center.distanceTo(ball.pos) - y.center.distanceTo(ball.pos))[0] || null;
    m.touches[loser] = 0; m.touches[winner] = 1;
    m.lastTouchTeam = winner; m.lastToucher = toucher;
    ball.lastTeam = winner; ball.lastToucher = toucher; ball.intent = null;
    for (const c of g.teamOf(winner)) ball.cool.set(c, g.clock + 0.6);
    g.ui.setTouches(m.touches);
    const target = attackTarget(winner, g.teamOf(loser), null, 2, 0.4);
    const { v } = solveShot(ball.pos.clone(), target, 0.5, g.ballAccel(), g.netX(), ball.radius);
    ball.setVelocity(v);
    ball.fire = 3;
    ball.spiked(1.4);
    g.juice.flash(0.5);
    g.juice.shake(0.7);
    g.juice.punch(0.5);
    g.juice.slowmo(0.4, 0.35);
    g.fx.shockwave(ball.pos.clone(), 3);
    g.audio.boom();
    const humanWon = g.teamOf(winner).some(c => c.human), humanLost = g.teamOf(loser).some(c => c.human);
    g.ui.banner(humanWon ? 'CLASH WON!' : humanLost ? 'CLASH LOST…' : 'CLASH!', humanWon ? 'win' : humanLost ? 'lose' : 'combo', '');
    if (humanWon) g.venue.cheer(winner, 2);
    g.ui.clash(null);
  }
}
