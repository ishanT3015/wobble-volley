// The v4 look: bright candy colours, real fur and seamless plush bodies (built in plush.js from the models'
// torsos). This recolours the base materials (TEAM parts keep the team colour) and picks a fur style.
//   colors: base material name → new colour ('SKIN' also covers 'SKIN.003' etc.)
//   tips:   fur tip colour per material (defaults to a lighter version of the base)
//   fur:    one of FUR_STYLES, with optional overrides
//   body:   optional plush body proportions { arm, paw, leg, foot } (1 = default)

export const FUR_STYLES = {
  // len: strand length (m)   density: strands per metre   thick: strand radius (cell units)
  // shells: layers drawn      droop: how much strands sag   under: undercoat height (0..1)
  // root: how dark the roots are (AO)   sway: how much motion swings the fur
  // curl: how far strands bend together into locks (cell units)
  long:  { len: 0.075, density: 70, thick: 0.36, shells: 18, droop: 0.45, under: 0.3, root: 0.52, sway: 1, curl: 3.5 },
  cloud: { len: 0.09, density: 62, thick: 0.38, shells: 20, droop: 0.5, under: 0.32, root: 0.58, sway: 1.2, curl: 4 },
  down:  { len: 0.05, density: 85, thick: 0.36, shells: 13, droop: 0.3, under: 0.36, root: 0.56, sway: 0.8, curl: 2.5 },
  plush: { len: 0.028, density: 120, thick: 0.38, shells: 10, droop: 0.15, under: 0.42, root: 0.64, sway: 0.5, curl: 1.5 },
};

export const LOOKS = {
  pip: {
    colors: { SKIN: '#ff6a1f', CREAM: '#fff2de', PINK: '#ff5a8c' },
    tips: { SKIN: '#ffb35e' },
    fur: 'long',
  },
  mochi: {
    colors: { SKIN: '#fbf9ff', DARK: '#272152', CREAM: '#fffaf0', PINK: '#ff7aa8', GOLD: '#ffc21f' },
    tips: { DARK: '#6a5fc4', SKIN: '#ffffff' },
    brow: '#ffffff',
    fur: 'cloud',
    body: { arm: 1.12, paw: 1.1, leg: 1.08, foot: 1.06 },
  },
  skip: {
    colors: { SKIN: '#5fe62a', CREAM: '#f3ffae', PINK: '#ff5a7a' },
    tips: { SKIN: '#c9ff5c' },
    fur: 'plush',
  },
  miso: {
    colors: { SKIN: '#8f73ff', DARK: '#1d1642', CREAM: '#efeaff', GOLD: '#ffc21f', PINK: '#ff5a8c' },
    tips: { SKIN: '#cbbcff', DARK: '#4f43a0' },
    fur: 'long',
  },
  nori: {
    colors: { SKIN: '#2457ff', CREAM: '#ffffff', GOLD: '#ffb21f', PINK: '#ff5a8c' },
    tips: { SKIN: '#7ea4ff' },
    fur: 'down',
    // Redesigned: a chubby pear-shaped penguin (round belly, soft neck, round head, feather tuft) instead of
    // the original capsule. The vest panels go; the team colour becomes a snug scarf.
    shape: {
      k: 0.3,
      parts: [
        { c: [0, 0.74, 0.04], r: [0.64, 0.66, 0.56] },
        { c: [0, 1.66, 0.0], r: [0.5, 0.48, 0.44] },
        { c: [0, 2.14, 0.0], r: [0.05, 0.14, 0.05], rot: [0.3, 0, 0], k: 0.07 },
        { c: [0.07, 2.1, -0.02], r: [0.04, 0.11, 0.04], rot: [0.2, 0, -0.55], k: 0.07 },
        { c: [-0.07, 2.1, -0.02], r: [0.04, 0.11, 0.04], rot: [0.2, 0, 0.55], k: 0.07 },
      ],
      armX: 0.54, tailZ: -0.4,
      drop: /^Lifevest/, scarf: 'VestBelt', scarfY: 1.17, scarfThick: 1.5,
    },
    patchScale: { Bib: [1.15, 1.0] },
    // Flat tapered flippers (offsets from the shoulder; x is outward): wide at the root, thin, soft tip.
    flipper: { shoulder: [-0.06, 0.1, 0.0], mid: [0.1, -0.3, 0.02], tip: [0.24, -0.66, -0.08], r: [0.21, 0.17, 0.05], flat: 0.36 },
  },
  reef: {
    colors: { SKIN: '#12c6e8', CREAM: '#effeff', PINK: '#ff5a8c' },
    tips: { SKIN: '#94f2ff' },
    fur: 'plush',
    // A real tail from the body into the fin (it used to float), and fin bands that follow the flippers.
    tailStalk: { from: [0.03, 0.64, -0.2], to: [0.03, 0.69, -0.74], r: [0.2, 0.065] },
    limbBands: /^FinBand/,
  },
  sprig: {
    colors: { SKIN: '#ff62b0', CREAM: '#ffe4f2', PINK: '#a45cff' },
    tips: { SKIN: '#ffbde0', PINK: '#d4b0ff' },
    fur: 'plush', furOverrides: { len: 0.036 },
  },
};

// Base materials that grow fur, and mesh names that never do (faces, teeth, tiny bits).
export const FUR_MATERIALS = ['SKIN', 'CREAM', 'DARK', 'PLUSH'];
export const FUR_EXTRA = /^EarInner/;
export const FUR_SKIP = /^(Brow|Eye(?!Bulge|Patch)|Tooth|FrogEyeWhite|Finger|Toe|Mouth|Nose|Tongue)/;

export const baseName = name => name.replace(/\.\d+$/, '');
