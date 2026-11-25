// Game Workshop adapter, protocol version 1.
// Trusted file supplied by the host. Generated games import it as './gw-adapter.js'; the build
// recipe always resolves that import to this copy, so a game cannot replace it.
//
// The adapter owns the frame loop, keyboard/gamepad input, pause/resume, the bounded event ring
// buffer, and the message bridge to the host. A game supplies a definition object:
//
//   startGame({
//     levels: [{ id, name }], checkpointSchema: 1,
//     step(dt, input),            // advance the simulation one fixed step (dt = 1/60)
//     render(),                   // draw the current frame
//     getState(),                 // { levelId, player:{x,y,z,yaw,grounded}, health, alive, cleared, unlocked }
//     listObjects(),              // [{ id, label, kind, position:[x,y,z], radius, height, blocking, interactable }]
//     highlight(idOrNull),        // outline one object (or clear)
//     exportCheckpoint(), restoreCheckpoint(cp) -> boolean,
//     teleport({ x, z, yaw }), loadLevel(id),
//     pick(ndcX, ndcY) -> id|null, // optional: object under a click
//     probes: { name() -> { ok, detail } }, // optional game-defined smoke probes
//     canvas,                     // the WebGL canvas (for snapshots and picking)
//   })
//
// and reports gameplay with  gw.event(type, { objectId, label, detail }).

export const PROTOCOL = 1;
const FIXED_DT = 1 / 60;
const MAX_EVENTS = 40;
const MAX_EVENT_AGE_MS = 15000;

const bridge = (typeof window !== 'undefined' && window.gwHost) ? window.gwHost : null;
const params = new URLSearchParams(location.search);
const instanceToken = params.get('i') || 'standalone';

function post(msg) {
  msg.instanceToken = instanceToken;
  if (bridge) bridge.post(msg);
}

// Report crashes from the very first line of the game, even before startGame() runs.
addEventListener('error', (e) => post({ kind: 'fatal', message: String(e.message || 'error').slice(0, 400) }));
addEventListener('unhandledrejection', (e) => post({ kind: 'fatal', message: String((e.reason && e.reason.message) || e.reason || 'rejection').slice(0, 400) }));

export function startGame(def) {
  const required = ['step', 'render', 'getState', 'listObjects', 'exportCheckpoint', 'restoreCheckpoint', 'teleport', 'loadLevel', 'levels'];
  for (const k of required) if (!def[k]) throw new Error(`Game definition is missing "${k}"`);

  const keys = new Set();
  let paused = false;
  let pickMode = false;
  let simClockMs = 0;
  let levelStartMs = 0;
  let events = [];
  let highlighted = null;
  let lastFrame = performance.now();
  let acc = 0;

  // ---- input ------------------------------------------------------------------------------
  const keyMap = {
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up',
    ArrowDown: 'down', KeyS: 'down', Space: 'jump', Enter: 'action', KeyE: 'action', KeyJ: 'jump', KeyK: 'action',
  };
  addEventListener('keydown', (e) => {
    const k = keyMap[e.code];
    if (k) { e.preventDefault(); if (!paused) keys.add(k); }
  });
  addEventListener('keyup', (e) => { const k = keyMap[e.code]; if (k) keys.delete(k); });
  addEventListener('blur', () => keys.clear());

  function readInput() {
    const input = { left: keys.has('left'), right: keys.has('right'), up: keys.has('up'), down: keys.has('down'), jump: keys.has('jump'), action: keys.has('action') };
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const [ax, ay] = p.axes;
      if (ax < -0.4) input.left = true; if (ax > 0.4) input.right = true;
      if (ay < -0.4) input.up = true; if (ay > 0.4) input.down = true;
      if (p.buttons[0] && p.buttons[0].pressed) input.jump = true;
      if (p.buttons[2] && p.buttons[2].pressed) input.action = true;
    }
    return input;
  }

  // ---- pause badge -------------------------------------------------------------------------
  const badge = document.createElement('div');
  badge.setAttribute('role', 'status');
  badge.style.cssText = 'position:fixed;top:16px;right:16px;padding:10px 18px;border-radius:14px;background:rgba(20,24,40,.82);color:#fff;font:700 20px "Segoe UI",system-ui,sans-serif;display:none;z-index:99;pointer-events:none;';
  badge.textContent = '⏸︎  Game paused';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(badge));
  if (document.body) document.body.appendChild(badge);

  function setPaused(p) {
    paused = p;
    if (p) keys.clear();
    badge.style.display = p ? 'block' : 'none';
    acc = 0; lastFrame = performance.now();
  }

  // ---- events ------------------------------------------------------------------------------
  function trimEvents() {
    const cutoff = simClockMs - MAX_EVENT_AGE_MS;
    events = events.filter((e) => e.at >= cutoff).slice(-MAX_EVENTS);
  }
  const gw = {
    event(type, data = {}) {
      if (type === 'level_start') levelStartMs = simClockMs;
      const e = { at: simClockMs, t: Math.round(simClockMs - levelStartMs), type, objectId: data.objectId, label: data.label ? String(data.label).slice(0, 60) : undefined, detail: data.detail ? String(data.detail).slice(0, 80) : undefined };
      events.push(e);
      trimEvents();
      post({ kind: 'event', event: { t: e.t, type, objectId: e.objectId, label: e.label, detail: e.detail } });
    },
    get paused() { return paused; },
    get timeMs() { return simClockMs; },
  };

  // ---- loop --------------------------------------------------------------------------------
  function frame(now) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    if (!paused) {
      acc += dt;
      while (acc >= FIXED_DT) {
        def.step(FIXED_DT, readInput());
        simClockMs += FIXED_DT * 1000;
        acc -= FIXED_DT;
      }
    }
    def.render();
    requestAnimationFrame(frame);
  }

  // ---- host requests -----------------------------------------------------------------------
  function simulate(params) {
    if (!paused) throw new Error('simulate requires the game to be paused');
    const steps = Array.isArray(params && params.steps) ? params.steps.slice(0, 64) : [];
    let total = 0;
    for (const s of steps) {
      const frames = Math.max(0, Math.min(1200, s.frames | 0));
      total += frames;
      if (total > 3600) break;
      for (let i = 0; i < frames; i++) {
        def.step(FIXED_DT, Object.assign({ left: false, right: false, up: false, down: false, jump: false, action: false }, s.input || {}));
        simClockMs += FIXED_DT * 1000;
      }
    }
    def.render();
    return def.getState();
  }

  function snapshot() {
    def.render();
    const c = def.canvas || document.querySelector('canvas');
    return c ? c.toDataURL('image/jpeg', 0.82) : null;
  }

  const handlers = {
    pause() { setPaused(true); return def.getState(); },
    resume() { setPaused(false); if (highlighted) { highlighted = null; def.highlight && def.highlight(null); } return true; },
    getState() { return def.getState(); },
    captureContext() {
      trimEvents();
      return {
        state: def.getState(),
        objects: def.listObjects().slice(0, 200),
        events: events.map((e) => ({ t: e.t, type: e.type, objectId: e.objectId, label: e.label, detail: e.detail })),
        checkpoint: def.exportCheckpoint(),
      };
    },
    highlight(p) { highlighted = p && p.objectId ? p.objectId : null; if (def.highlight) def.highlight(highlighted); def.render(); return true; },
    exportCheckpoint() { return def.exportCheckpoint(); },
    restoreCheckpoint(p) { const ok = !!def.restoreCheckpoint(p && p.checkpoint); if (ok) { events = []; } def.render(); return ok; },
    simulate,
    teleport(p) { def.teleport(p || {}); def.render(); return def.getState(); },
    runProbe(p) {
      const fn = def.probes && def.probes[p && p.name];
      if (!fn) throw new Error('unknown probe');
      const r = fn();
      return { ok: !!(r && r.ok), detail: String((r && r.detail) || '').slice(0, 300) };
    },
    loadLevel(p) { def.loadLevel(p && p.levelId); events = []; def.render(); return def.getState(); },
    setPickMode(p) { pickMode = !!(p && p.on); document.body.style.cursor = pickMode ? 'crosshair' : ''; return true; },
    snapshot,
  };

  if (bridge) {
    bridge.onMessage((msg) => {
      if (!msg || msg.kind !== 'request') return;
      let result, ok = true, error;
      try {
        const h = handlers[msg.method];
        if (!h) throw new Error('unknown method');
        result = h(msg.params);
      } catch (e) {
        ok = false; error = String(e && e.message || e).slice(0, 300);
      }
      post({ kind: 'response', reqId: msg.reqId, ok, result, error });
    });
  }

  addEventListener('pointerdown', (e) => {
    if (!pickMode || !def.pick) return;
    const c = def.canvas || document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    const id = def.pick(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    post({ kind: 'picked', objectId: id || null });
  });

  post({ kind: 'hello', protocol: PROTOCOL });
  gw.ready = () => {
    post({
      kind: 'ready', protocol: PROTOCOL,
      levels: def.levels.map((l) => ({ id: String(l.id), name: String(l.name || l.id) })),
      checkpointSchema: def.checkpointSchema | 0,
      probes: Object.keys(def.probes || {}),
    });
  };
  requestAnimationFrame(frame);
  return gw;
}
