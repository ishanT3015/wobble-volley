// Keyboard, mouse and gamepads mapped onto per-player "pads" with the same shape.
// Each pad: move {x: right, y: forward}, held buttons, and per-frame pressed/released edges.

const BUTTONS = ['jump', 'hit', 'dive', 'grab', 'power', 'taunt'];

const KEYMAPS = {
  solo: {
    up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
    jump: ['Space'], hit: ['KeyJ'], dive: ['ShiftLeft', 'ShiftRight', 'KeyL'], grab: [], power: ['KeyE'], taunt: ['KeyQ'],
  },
  p1: {
    up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'],
    jump: ['Space'], hit: ['KeyJ'], dive: ['ShiftLeft', 'KeyL'], grab: [], power: ['KeyE'], taunt: ['KeyQ'],
  },
  p2: {
    up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'],
    jump: ['Enter', 'Numpad0'], hit: ['Slash', 'Numpad1'], dive: ['Period', 'Numpad2'], grab: ['Comma', 'Numpad3'], power: ['Semicolon', 'Numpad4'], taunt: ['Quote'],
  },
};

const GAME_KEYS = new Set(Object.values(KEYMAPS).flatMap(m => Object.values(m).flat()));

function makePad() {
  const pad = { move: { x: 0, y: 0 }, held: {}, pressed: {}, released: {}, pointerAim: null, lastDevice: 'keyboard' };
  for (const b of BUTTONS) { pad.held[b] = false; pad.pressed[b] = false; pad.released[b] = false; }
  return pad;
}

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { hit: false, grab: false };
    this.pads = [makePad(), makePad()];
    this.coop = false;
    this.enabled = false;
    this.listeners = { pause: [] };
    this.prevHeld = [{}, {}];

    addEventListener('keydown', e => {
      if (e.target.closest && e.target.closest('input,select,textarea')) return;
      if (e.code === 'Escape') { e.preventDefault(); this.emit('pause'); return; }
      if (this.enabled && GAME_KEYS.has(e.code)) e.preventDefault();
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse.hit = this.mouse.grab = false; });
    canvas.addEventListener('pointerdown', e => {
      canvas.focus();
      if (e.button === 0) this.mouse.hit = true;
      if (e.button === 2 || e.button === 1) { this.mouse.grab = true; e.preventDefault(); }
    });
    addEventListener('pointerup', e => {
      if (e.button === 0) this.mouse.hit = false;
      if (e.button === 2 || e.button === 1) this.mouse.grab = false;
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }

  on(name, fn) { this.listeners[name].push(fn); }
  emit(name) { for (const fn of this.listeners[name]) fn(); }

  key(list) { return list.some(k => this.keys.has(k)); }

  // Called once per rendered frame. Edges persist until consumed by the fixed-step game update.
  poll() {
    const gamepads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    const maps = this.coop ? [KEYMAPS.p1, KEYMAPS.p2] : [KEYMAPS.solo];
    for (let i = 0; i < this.pads.length; i++) {
      const pad = this.pads[i];
      const map = maps[i];
      let mx = 0, my = 0;
      const held = {};
      if (map) {
        mx = (this.key(map.right) ? 1 : 0) - (this.key(map.left) ? 1 : 0);
        my = (this.key(map.up) ? 1 : 0) - (this.key(map.down) ? 1 : 0);
        for (const b of BUTTONS) held[b] = this.key(map[b]);
      }
      if (i === 0) { held.hit ||= this.mouse.hit; held.grab ||= this.mouse.grab; }
      // On-screen controls (touch builds only; see platform/touch.js).
      const vp = i === 0 && this.virtual;
      if (vp) {
        if (vp.move.x || vp.move.y) { mx = vp.move.x; my = vp.move.y; }
        for (const b of BUTTONS) held[b] ||= !!vp.held[b];
      }
      // In co-op the first gamepad drives player 2 so both keyboard halves stay usable; solo uses pad 0.
      const gp = this.coop ? gamepads[i === 1 ? 0 : 1] : (i === 0 ? gamepads[0] : null);
      if (gp) {
        const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
        if (Math.hypot(ax, ay) > 0.22) { mx = ax; my = -ay; pad.lastDevice = 'gamepad'; }
        const b = n => !!gp.buttons[n]?.pressed;
        if (b(12)) my = 1; if (b(13)) my = -1; if (b(14)) mx = -1; if (b(15)) mx = 1;
        held.jump ||= b(0); held.hit ||= b(2) || b(7); held.dive ||= b(1) || b(6); held.grab ||= b(3); held.power ||= b(5); held.taunt ||= b(4);
        if (b(9)) this.gamepadPause = true;
      }
      const len = Math.hypot(mx, my);
      if (len > 1) { mx /= len; my /= len; }
      pad.move.x = mx; pad.move.y = my;
      for (const b of BUTTONS) {
        const was = this.prevHeld[i][b] || false;
        if (held[b] && !was) pad.pressed[b] = true;
        if (!held[b] && was) pad.released[b] = true;
        pad.held[b] = held[b];
        this.prevHeld[i][b] = held[b];
      }
    }
    if (this.gamepadPause) {
      const anyStart = gamepads.some(gp => gp.buttons[9]?.pressed);
      if (!anyStart) { this.gamepadPause = false; this.emit('pause'); }
    }
  }

  consumeEdges() {
    for (const pad of this.pads) for (const b of BUTTONS) { pad.pressed[b] = false; pad.released[b] = false; }
  }

  clear() {
    this.keys.clear();
    this.mouse.hit = this.mouse.grab = false;
    for (const pad of this.pads) for (const b of BUTTONS) { pad.held[b] = pad.pressed[b] = pad.released[b] = false; }
    this.prevHeld = [{}, {}];
  }
}
