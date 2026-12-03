// Shot list for the trailer. Each export builds a shot for tools/rec.js: setup (who's where), cues (scripted
// actions at sim times), moments (slow-mo + zoom punch) and a camera. Times are sim seconds from the take start.
const g = () => window.__dbg.g;

// Nori celebrates a point a little early… and eats a spike.
export function faceBonk(R, o = {}) {
  const T = o.hitAt ?? 1.0;
  let nori;
  return {
    name: o.name || 'faceBonk',
    seconds: o.seconds ?? 4.6,
    setup() {
      R.match([['nori', 'mochi'], ['reef', 'skip']]);
      R.noPoints();
      R.emptyRally();
      nori = R.place('nori', -4.2, 0.6);
      R.place('mochi', -5.6, -2.6);
      R.place('reef', 4.2, -1.8);
      R.place('skip', 4.6, 2.2);
      for (const id of ['mochi', 'reef', 'skip']) R.puppet(id, ch => ({ lookX: nori.center.x - ch.center.x, lookZ: nori.center.z - ch.center.z }));
      R.puppet('nori', () => ({ taunt: R.simT() > 0.1 && R.simT() < 0.2, lookX: 1, lookZ: 0 }));
    },
    cues: [
      { at: T - 0.4, do() {
        const from = R.V(3, 5.2, 1.6), to = R.head(nori).add(R.V(0.05, 0.05, 0));
        R.rally(from, R.aim(from, to, 0.4), 1);
      } },
    ],
    moments: [{ at: T - 0.05, lead: 0.07, hold: o.hold ?? 0.26, scale: 0.18, subject: () => R.head(nori), zoom: 0.32, dolly: 0.12, jolt: 0.05, outT: 0.5 }],
    cam: c => ({
      pos: R.V(-0.9, 1.45, 3.3).add(R.V(0, 0, -0.25 * c.outT)),
      look: nori.center.clone().add(R.V(0, 0.75, 0)),
      fov: 42, rate: 3,
    }),
  };
}

// "Mine!" "No, mine!" — Pip and Mochi go for the same ball and meet head first.
export function headBonk(R, o = {}) {
  let pip, mochi, ball, bonked = false;
  const spot = R.V(-4.6, 0, 0.3);
  return {
    name: o.name || 'headBonk',
    seconds: o.seconds ?? 4.4,
    setup() {
      R.match([['pip', 'mochi'], ['reef', 'nori']]);
      R.noPoints();
      R.emptyRally();
      pip = R.place('pip', -4.3, -3.9);
      mochi = R.place('mochi', -4.9, 4.0);
      R.place('reef', 4.2, -1.8);
      R.place('nori', 4.6, 2.2);
      const from = R.V(2.5, 5.5, 0);
      ball = R.rally(from, R.aim(from, spot.clone().setY(2.2), 1.45), 1);
      const runner = me => ch => {
        const other = me === 'pip' ? mochi : pip;
        if (!bonked && ch.center.distanceTo(other.center) < 1.2) { bonked = true; g().coop.headBonk(pip, mochi); }
        const look = { lookX: ball.pos.x - ch.center.x, lookZ: ball.pos.z - ch.center.z };
        if (R.simT() < 0.35 || bonked) return look;
        return { ...R.toward(ch, spot, 1), ...look };
      };
      R.puppet('pip', runner('pip'));
      R.puppet('mochi', runner('mochi'));
      for (const id of ['reef', 'nori']) R.puppet(id, () => ({ lookX: -1, lookZ: 0 }));
    },
    moments: [{ when: () => pip.center.distanceTo(mochi.center) < 2.0, hold: o.hold ?? 0.3, scale: 0.17, subject: () => pip.center.clone().lerp(mochi.center, 0.5).add(R.V(0, 0.9, 0)), zoom: 0.3, dolly: 0.12, jolt: 0.06, outT: 0.5 }],
    cam: c => ({ pos: R.V(-0.3, 2.1, 0.3 + 0.15 * c.outT), look: R.V(-4.6, 1.1, 0.2), fov: 56, rate: 3 }),
  };
}

// Skip launches Sprig at the ball… straight into the net.
export function palLaunch(R, o = {}) {
  let skip, sprig, launched = false, flopped = false;
  return {
    name: o.name || 'palLaunch',
    seconds: o.seconds ?? 5,
    setup() {
      R.match([['skip', 'sprig'], ['miso', 'mochi']]);
      R.noPoints();
      R.emptyRally();
      skip = R.place('skip', -5.4, 1.4);
      sprig = R.place('sprig', -5.4, 2.4);
      R.place('miso', 4.2, -1.8);
      R.place('mochi', 4.6, 2.2);
      const from = R.V(1.5, 4.0, -2.0);
      R.rally(from, R.aim(from, R.V(-5.4, 2.1, 1.4), 2.05), 1);
      R.puppet('skip', ch => launched ? { lookX: sprig.center.x - ch.center.x, lookZ: sprig.center.z - ch.center.z } : { lookX: 1, lookZ: -0.4 });
      R.puppet('sprig', ch => {
        if (launched && !flopped && ch.state === 'normal' && ch.grounded) { flopped = true; ch.knock(R.V(-1.5, 1.5, 0.3), 7, 1.4); }
        return {};
      });
      for (const id of ['miso', 'mochi']) R.puppet(id, () => ({ lookX: -1, lookZ: 0 }));
    },
    cues: [
      { at: 0.15, do() { g().coop.pickUp(skip, sprig, false); } },
      { at: o.launchAt ?? 0.95, do() {
        skip.carrying = null; sprig.carriedBy = null;
        const start = sprig.center.clone(), to = R.V(-0.4, 2.3, 0.4), T = 0.62;
        sprig.launch(R.V((to.x - start.x) / T, (to.y - start.y) / T + 0.5 * 20 * T, (to.z - start.z) / T), skip);
        launched = true;
        skip.rig.impulse('swing', 1.4); skip.rig.impulse('jump', 0.8);
        g().fx.puff(skip.feetPos(), 10, 1); g().juice.shake(0.15);
      } },
    ],
    moments: [{ when: () => launched && sprig.center.x > -1.1, hold: o.hold ?? 0.32, scale: 0.17, subject: () => sprig.center.clone().add(R.V(0, 0.5, 0)), zoom: 0.3, dolly: 0.1, jolt: 0.06, outT: 0.55 }],
    cam: () => {
      const mid = launched ? sprig.center.clone().lerp(R.V(-2.6, 1.2, 0.8), 0.45) : R.V(-4.2, 1.6, 1.2);
      mid.x = Math.min(mid.x, -2.2);
      return { pos: R.V(mid.x - 0.4, 2.7, 9.5), look: R.V(mid.x, Math.max(1.5, mid.y * 0.75), 0.6), fov: 52, rate: 2.6 };
    },
  };
}

// Miso shanks it into the sea. It floats away. Miso is sad.
export function seaShank(R, o = {}) {
  let miso, ball, shanked = false;
  const sea = R.V(-8.5, 0, -21.5), shore = R.V(-7.6, 0, -15.2);
  return {
    name: o.name || 'seaShank',
    seconds: o.seconds ?? 6.5,
    setup() {
      R.match([['miso', 'pip'], ['skip', 'reef']]);
      R.noPoints();
      R.openWalls();
      R.emptyRally();
      miso = R.place('miso', -5.2, -3.6);
      R.place('pip', -4.6, 2.4);
      R.place('skip', 4.2, -1.8);
      R.place('reef', 4.6, 2.2);
      const from = R.V(2.5, 5.2, -1.5);
      ball = R.rally(from, R.aim(from, R.V(-4.75, 1.45, -3.6), 1.3), 1);
      // Whatever Miso meant to do, the ball heads for the ocean.
      const h = g().hitting, plan = h.plan.bind(h);
      h.plan = (ch, b, active, part) => {
        const r = plan(ch, b, active, part);
        if (ch === miso && !shanked) { shanked = true; r.v = R.aim(b.pos, sea, o.flight ?? 2.1); r.kind = 'lob'; }
        return r;
      };
      const look = ch => ({ lookX: ball.pos.x - ch.center.x, lookZ: ball.pos.z - ch.center.z });
      R.puppet('miso', ch => {
        if (!shanked) {
          const l = ch.toLocal(g().predictBall(ball, 0.14));
          return { ...look(ch), hit: Math.hypot(l.x, l.z) < 1.2 && l.y < 2.6 && !ch.move };
        }
        if (R.simT() < 1.9) return look(ch);
        const go = R.toward(ch, shore, 0.85);
        if (Math.hypot(go.mx, go.mz) < 0.05 && ch.mood !== 'sad') { ch.mood = 'sad'; ch.moodTime = 20; }
        return { ...go, ...look(ch) };
      });
      for (const id of ['pip', 'skip', 'reef']) R.puppet(id, look);
    },
    moments: [{ when: () => shanked && ball.pos.y < 0.4 && ball.pos.z < -15, hold: o.hold ?? 0.16, scale: 0.3, subject: () => ball.pos.clone(), zoom: 0.45, dolly: 0, jolt: 0.03, outT: 0.6 }],
    cam: c => c.simT < 1.25
      ? { pos: R.V(-1.8, 2.4, -0.8), look: R.V(-5.2, 1.4, -3.4), fov: 46, rate: 3 }
      : { pos: R.V(-3.6, 2.6, -6.8), look: R.V(-8.4, 0.4, -19.5), fov: 38, rate: 1.6 },
  };
}

// Opening: the cove at golden hour, plushies waiting for the serve. A slow crane down to the court.
export function intro(R, o = {}) {
  let ball;
  return {
    name: o.name || 'intro',
    seconds: o.seconds ?? 5,
    setup() {
      R.match([['pip', 'mochi'], ['nori', 'reef']]);
      const m = g().match, reef = R.byId('reef');
      for (const ch of g().characters) ch.serveHold = null;
      m.server = reef;
      R.place('pip', -4.0, -2.2); R.place('mochi', -4.4, 2.2); R.place('nori', 4.0, -2.2); R.place('reef', 8.9, 0.6);
      ball = g().balls[0];
      m.holdServeBall(ball);
      R.puppet('reef', () => ({ lookX: -1, lookZ: 0 }));
      R.puppet('nori', ch => ({ lookX: -1, lookZ: 0.2, taunt: R.simT() > 1.0 && R.simT() < 1.05 }));
      R.puppet('pip', ch => ({ lookX: 1, lookZ: 0.1, taunt: R.simT() > 2.1 && R.simT() < 2.15 }));
      R.puppet('mochi', ch => ({ lookX: 1, lookZ: -0.2, jump: R.simT() > 3.0 && R.simT() < 3.05, jumpHeld: R.simT() > 3.0 && R.simT() < 3.3 }));
    },
    cam: c => ({
      pos: R.path(c.outT, [[0, R.V(-27, 10.5, 15.5)], [o.seconds ?? 5, R.V(-11.5, 2.9, 5.6)]]),
      look: R.path(c.outT, [[0, R.V(0, 3.2, 0)], [o.seconds ?? 5, R.V(-1.0, 1.3, 0)]]),
      fov: R.path(c.outT, [[0, 50], [o.seconds ?? 5, 42]]), rate: 20,
    }),
  };
}

// Reef's jump serve: the drop.
export function serve(R, o = {}) {
  let reef, ball, jumped = false;
  return {
    name: o.name || 'serve',
    seconds: o.seconds ?? 2.4,
    setup() {
      R.match([['nori', 'mochi'], ['skip', 'reef']]);
      const m = g().match;
      for (const ch of g().characters) ch.serveHold = null;
      reef = R.place('reef', 8.9, 0.4);
      m.server = reef;
      R.place('nori', -4.2, 0.6); R.place('mochi', -5.6, -2.6); R.place('skip', 4.4, 2.2);
      ball = g().balls[0];
      m.holdServeBall(ball);
      R.puppet('reef', ch => {
        const it = { lookX: -1, lookZ: 0 };
        if (!m.tossed) { if (R.simT() > (o.tossAt ?? 0.3)) it.hit = true; return it; }
        if (!jumped && ball.vel.y < 1.5 && ball.vel.y > -1 && ch.grounded) { jumped = true; it.jump = it.jumpHeld = true; }
        if (!ch.grounded) it.jumpHeld = true;
        if (ball.vel.y < 0 && ball.pos.y < ch.center.y + 2.3 && !ch.move) it.hit = true;
        return it;
      });
      for (const id of ['nori', 'mochi', 'skip']) R.puppet(id, ch => ({ lookX: ball.pos.x - ch.center.x, lookZ: ball.pos.z - ch.center.z }));
    },
    moments: [{ when: () => g().match.state === 'rally', hold: 0.1, scale: 0.28, subject: () => ball.pos.clone(), zoom: 0.25, dolly: 0.08, jolt: 0.07, outT: 0.3 }],
    cam: c => {
      const live = g().match.state === 'rally';
      const at = live ? reef.center.clone().add(R.V(0, 2, 0)).lerp(ball.pos, 0.6) : reef.center.clone().add(R.V(-0.8, 1.7, 0));
      at.y = Math.min(at.y, 3.4);
      return { pos: R.V(9.6, 1.7, 6.2), look: at, fov: 48, rate: live ? 4 : 3 };
    },
  };
}

// POWER DASH with a full meter: Reef rockets in, smashes a SUPERNOVA over the net and the blast sends the
// other team flying. Then the camera rises into the sunset (fireworks) as the outro.
export function supernova(R, o = {}) {
  let reef, ball, hitT = null, boomT = null;
  const this_ = { phase: -1 };
  return {
    name: o.name || 'supernova',
    seconds: o.seconds ?? 8,
    setup() {
      R.match([['reef', 'skip'], ['mochi', 'nori']]);
      R.emptyRally();
      reef = R.place('reef', -7.4, -2.4);
      R.place('skip', -4.6, 2.6);
      R.place('mochi', 4.8, -1.4);
      R.place('nori', 5.3, 1.5);
      g().match.combo[0] = 100;
      const from = R.V(3.5, 3.6, 1.0);
      ball = R.rally(from, R.aim(from, R.V(-4.2, 0.5, 0.4), 1.75), 1);
      const h = g().hitting, plan = h.plan.bind(h);
      h.plan = (ch, b, active, part) => {
        const r = plan(ch, b, active, part);
        if (ch === reef && hitT === null) { hitT = R.simT(); r.v = R.aim(b.pos, R.V(5.2, 0.45, 0.1), 0.45); }
        return r;
      };
      const flash = g().juice.flash.bind(g().juice);
      g().juice.flash = a => flash(a * 0.6);
      const look = ch => ({ lookX: ball.pos.x - ch.center.x, lookZ: ball.pos.z - ch.center.z });
      for (const id of ['reef', 'skip', 'mochi', 'nori']) R.puppet(id, look);
    },
    cues: [{ at: o.dashAt ?? 0.62, do() { reef.human = true; g().coop.power(reef); reef.human = false; } }],
    tick({ simT }) {
      if (boomT === null && ball.fire <= 0 && hitT !== null && simT > hitT + 0.2) boomT = simT;
      // Keep the celebration going (no reset to the next serve).
      if (g().match.state === 'point') g().match.timer = 99;
      // A few more fireworks over the sea for the outro.
      if (boomT !== null) for (const [dt, x, z] of [[1.3, 26, -6], [1.8, 30, 5], [2.4, 24, 1], [3.0, 32, -3], [3.5, 27, 8]]) {
        if (!this['fw' + dt] && simT > boomT + dt) { this['fw' + dt] = true; g().fx.firework(R.V(x, 0, z)); }
      }
    },
    moments: [
      { when: () => reef.powerDash && g().clock >= reef.powerDash.hitAt - 0.07, hold: 0.16, scale: 0.15, subject: () => reef.center.clone().lerp(ball.pos, 0.5), zoom: 0.3, dolly: 0.04, jolt: 0.08, outT: 0.3 },
      { when: () => ball.fire > 0 && ball.pos.x > 2.5 && ball.pos.y < 2.2, hold: 0.42, scale: 0.2, subject: () => R.V(5.2, 0.9, 0.1), zoom: 0.22, dolly: 0.05, jolt: 0.12, outT: 0.6 },
    ],
    // Three framings with hard cuts between them (a sweep would pass behind the net post):
    // chase behind Reef → the blast from the far side → a wide golden-hour outro.
    cam: c => {
      const phase = hitT === null || c.simT < hitT + 0.1 ? 0 : boomT === null || c.simT < boomT + 1.3 ? 1 : 2;
      const snap = phase !== this_.phase; this_.phase = phase;
      if (phase === 0) {
        const p = reef.center;
        return { pos: R.V(p.x - 4.6, p.y + 1.25, p.z - 3.0), look: R.V(p.x + 4, 1.6, p.z * 0.5 + ball.pos.z * 0.5), fov: 50, rate: reef.powerDash ? 7 : 4, snap };
      }
      if (phase === 1) return { pos: R.V(1.2, 2.9, 8.6), look: R.V(4.6, 1.0, 0), fov: 48, rate: 4.5, snap };
      const k = Math.min(1, (c.simT - boomT - 1.3) / 3.0);
      return { pos: R.V(-11.5, 3.0, 7.0).lerp(R.V(-13.5, 5.0, 9.5), k), look: R.V(3, 2.0, -0.5).lerp(R.V(5, 2.8, -0.8), k), fov: 48, rate: 3, snap };
    },
  };
}

// Pip's superman dive save, then a belly slide face-first through the sand.
export function superman(R, o = {}) {
  let pip, ball;
  return {
    name: o.name || 'superman',
    seconds: o.seconds ?? 4.2,
    setup() {
      R.match([['pip', 'reef'], ['mochi', 'sprig']]);
      R.noPoints();
      R.emptyRally();
      pip = R.place('pip', -5.6, -1.6, 0);
      R.place('reef', -3.4, -4.2);
      R.place('mochi', 4.2, -1.8);
      R.place('sprig', 4.6, 2.2);
      const from = R.V(2.0, 5.0, 3.0);
      ball = R.rally(from, R.aim(from, R.V(-5.6, 1.35, 1.9), o.flight ?? 1.2), 1);
      const look = ch => ({ lookX: ball.pos.x - ch.center.x, lookZ: ball.pos.z - ch.center.z });
      R.puppet('pip', ch => {
        const t = R.simT(), j = o.jumpAt ?? 0.62, d = o.diveAt ?? 0.74;
        return { ...look(ch), mz: t > 0.3 && t < d ? 0.25 : t >= d ? 1 : 0, jump: t >= j && t < j + 0.016, jumpHeld: t > j && t < d + 0.2, dive: t >= d && t < d + 0.05 };
      });
      for (const id of ['reef', 'mochi', 'sprig']) R.puppet(id, look);
    },
    moments: [{ when: () => pip.state === 'dive' && pip.airDive && pip.center.distanceTo(ball.pos) < 2.4, hold: o.hold ?? 0.3, scale: 0.17, subject: () => pip.center.clone().lerp(ball.pos, 0.4), zoom: 0.18, dolly: 0, jolt: 0.05, outT: 0.55 }],
    cam: () => ({ pos: R.V(0.2, 1.8, 2.2), look: pip.center.clone().lerp(R.V(-5.6, 1.2, 1.6), 0.55).setY(1.15), fov: 46, rate: 3 }),
  };
}
