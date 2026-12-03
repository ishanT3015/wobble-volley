// Every gameplay number lives here so tuning never means hunting through systems.

export const COURT = {
  halfLength: 8,      // x: -8..8, net at x = 0
  halfWidth: 5,       // z: -5..5
  netTop: 2.95,
  netBottom: 1.55,
  netHalfWidth: 5.7,
};
// 3v3 (Big Splash) plays on a bigger court. Copied into COURT when a match starts.
export const COURT_SIZES = {
  2: { halfLength: 8, halfWidth: 5, netHalfWidth: 5.7 },
  3: { halfLength: 9, halfWidth: 6, netHalfWidth: 6.7 },
};

export const GRAVITY = -20;

export const BALL = {
  radius: 0.42,
  gravityScale: 0.52,  // floaty beach ball: readable arcs, generous reaction time
  restitution: 0.55,
  sandRestitution: 0.35,
  maxSpeed: 26,
  passiveBounce: 0.6,
};

export const CHAR = {
  centerHeight: 0.92,  // physics center above the feet when standing
  capsuleHalf: 0.36,
  capsuleRadius: 0.52,
  headRadius: 0.48,
  headOffset: 0.72,
  runSpeed: 6.6,
  groundAccel: 46,
  groundDecel: 38,
  airAccel: 14,
  jumpSpeed: 9.6,
  coyoteTime: 0.1,
  jumpBuffer: 0.14,
  turnRate: 13,
  diveSpeed: 10.5,
  diveLift: 3.6,
  poundSpeed: -19,
};

export const MATCH = {
  pointsToWin: 7,
  maxTouches: 4,
  chaosEvery: 3,
  pointPause: 2.6,
  serveDelayAI: 1.25,
  // Character signature specials (old E button). Off for simpler controls; flip to true to bring them back.
  specials: false,
  // E: Power Dash recharge time (seconds).
  powerCooldown: 6,
};

// Collision groups: membership in the high 16 bits, filter in the low 16 bits.
export const GROUP = { STATIC: 1, NET: 2, CHAR: 4, BALL: 8, WALL: 16, HELD: 32, PROP: 64 };
export const groups = (member, filter) => ((member & 0xffff) << 16) | (filter & 0xffff);

export const TEAM_INFO = [
  { name: 'SUN CLUB', color: '#ff8a5c', light: '#ffd2b8', side: -1 },
  { name: 'HIGH TIDE', color: '#3fb8c4', light: '#bfeef0', side: 1 },
];

// Art direction. painted: the Ghibli-style look (cel-shaded plushies, ink, brushwork; see render/paint.js).
// fur: the shell-fur strands (the most expensive thing on screen); the painted look doesn't use them.
export const LOOK = {
  painted: true,
  fur: false,
};
