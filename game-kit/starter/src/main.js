// Starter game: a small, complete example of the Game Workshop adapter contract and the art kit.
// Run through a little village, collect stars, avoid the wobbly blob, hop the crate, reach the flag.
import * as THREE from 'three';
import { startGame } from './gw-adapter.js';
import { createHighlighter, createHud, createSfx, createParticles, followCamera, pickObject, createBatcher, seeded } from './gw-kit.js';
import { createWorld, groundPlane, makeCharacter, makeTree, makeRock, makeCrate, makeBuilding, makeFence, makeLamp, makeGoal, makePickup } from './gw-art.js';

// One call sets up the renderer, a bright 'day' look (lights + sky). Try 'sunset', 'night',
// 'spooky', 'space', 'underwater', 'snow', 'desert' or 'candy' to change the whole mood.
const { renderer, scene, camera, canvas, lights } = createWorld({ look: 'day' });
const hud = createHud();
const sfx = createSfx();
const fx = createParticles(scene);
const highlighter = createHighlighter(scene);
const cam = followCamera(camera);

const LEVEL = { id: 'meadow', name: 'Sunny Village', start: [0, 0, 6] };
const SPEED = 5.5, GRAVITY = 20, JUMP = 7.5, R = 0.45;

// ---- Scenery: static things go through one batcher (one draw call per material) ------------
const batch = createBatcher({ vertexColors: true });
scene.add(groundPlane({ w: 70, d: 90, z: -14, surface: 'grass' }));
scene.add(groundPlane({ w: 5, d: 50, z: -12, y: 0.01, surface: 'paving' }));
const rnd = seeded(4);
const houseColors = ['#E59476', '#E9BA68', '#A8C9A1', '#E8A0A8', '#9FC3E0'];
for (const side of [-1, 1]) {
  for (let i = 0; i < 4; i++) {
    const b = makeBuilding({ style: i % 2 ? 'shop' : 'house', w: 5.5, h: i % 2 ? 5.2 : 6.5, d: 4.5, color: houseColors[(i + (side > 0 ? 2 : 0)) % 5], seed: i + 3 });
    b.position.set(side * 11, 0, 2 - i * 9); b.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2; // fronts face the path
    batch.add(b);
  }
  for (let z = 4; z > -32; z -= 6) { const t = makeTree({ kind: rnd() > 0.7 ? 'pine' : 'round', seed: Math.floor(rnd() * 1000), scale: 0.8 + rnd() * 0.3 }); t.position.set(side * (6.5 + rnd()), 0, z + rnd() * 2); batch.add(t); }
  for (let z = 6; z > -30; z -= 12) { const l = makeLamp(); l.position.set(side * 5, 0, z); l.rotation.y = side > 0 ? Math.PI : 0; batch.add(l); }
  const f = makeFence({ length: 8 }); f.position.set(side * 5, 0, -34); batch.add(f);
}
for (let i = 0; i < 6; i++) { const b = makeTree({ kind: 'bush', seed: 50 + i }); b.position.set(-12 + i * 5, 0, -40); batch.add(b); }
batch.build(scene);

// ---- Objects with stable ids (the child can talk about these) -----------------------------
const objects = new Map();
const blockers = [];
function addBlocker(id, label, kind, model, x, z, w, h, d) {
  model.position.set(x, 0, z); scene.add(model);
  objects.set(id, model);
  blockers.push({ id, label, kind, min: [x - w / 2, 0, z - d / 2], max: [x + w / 2, h, z + d / 2] });
}
addBlocker('rock-1', 'big rock', 'rock', makeRock({ w: 2, h: 0.9, d: 1.6, seed: 2 }), -1.6, -6, 2, 0.9, 1.6);
addBlocker('crate-1', 'wooden crate', 'crate', makeCrate({ w: 1.4, h: 1.1, d: 1.4 }), 1.2, -15, 1.4, 1.1, 1.4);
addBlocker('rock-2', 'mossy rock', 'rock', makeRock({ w: 1.8, h: 1.0, d: 1.8, seed: 9, color: '#9DB08A' }), -1.4, -22, 1.8, 1.0, 1.8);

const flag = makeGoal({ kind: 'flag', color: '#FF4D6D' });
flag.position.set(0, 0, -30); scene.add(flag); objects.set('goal-flag', flag);

const stars = [[-1, -2], [2, -9], [-2, -12], [0, -19], [1.5, -25]].map(([x, z], i) => {
  const m = makePickup({ kind: 'star' }); m.position.set(x, 0, z); scene.add(m);
  objects.set(`star-${i + 1}`, m);
  return { id: `star-${i + 1}`, mesh: m, got: false };
});

// ---- Characters: makeCharacter gives outlined, animated, original characters ---------------
const hero = makeCharacter({ kind: 'kid', body: '#2869E8', accent: '#E94938' });
scene.add(hero);
const blob = makeCharacter({ kind: 'blob', body: '#A46BFF', size: 0.9 });
scene.add(blob); objects.set('blob-1', blob);
const BLOB_HOME = new THREE.Vector3(0, 0, -19);

const s = { levelId: LEVEL.id, pos: new THREE.Vector3(), vy: 0, yaw: Math.PI, grounded: true, health: 3, cleared: [], invuln: 0, jumpHeld: false, won: 0, t: 0, moving: 0 };

function loadLevel() {
  const st = LEVEL.start;
  s.pos.set(st[0], 0, st[2]); s.vy = 0; s.yaw = 0; s.grounded = true; s.won = 0; s.invuln = 0;
  stars.forEach((p) => { p.got = false; p.mesh.visible = true; });
  blob.position.copy(BLOB_HOME);
  hud.set(LEVEL.name, s.health);
  cam.snap(s.pos);
  gw && gw.event('level_start', { label: LEVEL.name });
}

function blockedAt(x, z, y) {
  for (const b of blockers) {
    if (y >= b.max[1] - 0.05) continue;
    const cx = Math.max(b.min[0], Math.min(x, b.max[0])), cz = Math.max(b.min[2], Math.min(z, b.max[2]));
    if ((x - cx) ** 2 + (z - cz) ** 2 < R * R) return b;
  }
  return null;
}

function floorAt(x, z, y) {
  let h = 0;
  for (const b of blockers) if (x > b.min[0] - 0.1 && x < b.max[0] + 0.1 && z > b.min[2] - 0.1 && z < b.max[2] + 0.1 && y >= b.max[1] - 0.06) h = Math.max(h, b.max[1]);
  return h;
}

// ---- Gameplay: everything happens in step() -------------------------------------------------
let lastHit = null;
function step(dt, input) {
  s.t += dt;
  const mx = (input.right ? 1 : 0) - (input.left ? 1 : 0), mz = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  const len = Math.hypot(mx, mz) || 1;
  const vx = (mx / len) * SPEED, vz = (mz / len) * SPEED;
  s.moving = mx || mz ? 1 : 0;
  if (mx || mz) s.yaw = Math.atan2(-mx, -mz);
  if (input.jump && !s.jumpHeld && s.grounded) { s.vy = JUMP; s.grounded = false; sfx.jump(); gw.event('jump'); }
  s.jumpHeld = !!input.jump;
  s.vy -= GRAVITY * dt;
  let nx = s.pos.x + vx * dt, nz = s.pos.z + vz * dt, ny = s.pos.y + s.vy * dt;
  const hit = blockedAt(nx, nz, s.pos.y);
  if (hit) {
    nx = s.pos.x; nz = s.pos.z;
    if (lastHit !== hit.id) { gw.event(s.grounded ? 'collide' : 'jump_blocked', { objectId: hit.id, label: hit.label }); sfx.bump(); }
  }
  lastHit = hit ? hit.id : null;
  const floor = floorAt(nx, nz, Math.max(s.pos.y, ny));
  if (ny <= floor) { if (!s.grounded && s.vy < -4) fx.puff(new THREE.Vector3(nx, floor + 0.1, nz), '#f3e2c7', 5); ny = floor; s.vy = 0; s.grounded = true; } else s.grounded = false;
  s.pos.set(Math.max(-4.5, Math.min(4.5, nx)), ny, Math.max(-33, Math.min(9, nz)));

  for (const p of stars) {
    if (p.got) continue;
    if (Math.hypot(p.mesh.position.x - s.pos.x, p.mesh.position.z - s.pos.z) < 1 && s.pos.y < 1.6) {
      p.got = true; p.mesh.visible = false; sfx.pickup(); fx.puff(new THREE.Vector3(p.mesh.position.x, 0.9, p.mesh.position.z), '#ffe680', 8);
      gw.event('pickup', { objectId: p.id, label: 'star' });
    }
  }
  // The blob wobbles toward the hero when close, and drifts home otherwise.
  const target = s.pos.distanceTo(blob.position) < 7 ? s.pos : BLOB_HOME;
  const d = new THREE.Vector3(target.x - blob.position.x, 0, target.z - blob.position.z);
  if (d.length() > 0.05) blob.position.addScaledVector(d.normalize(), 2 * dt);
  s.invuln = Math.max(0, s.invuln - dt);
  if (Math.hypot(blob.position.x - s.pos.x, blob.position.z - s.pos.z) < 0.95 && s.pos.y < 0.9 && s.invuln === 0) {
    s.health--; s.invuln = 1.5; sfx.hurt(); gw.event('hurt', { objectId: 'blob-1', label: 'wobbly blob' });
    if (s.health <= 0) { gw.event('defeat', { objectId: 'blob-1', label: 'wobbly blob' }); s.health = 3; hud.banner('Try again!'); loadLevel(); }
    hud.set(LEVEL.name, s.health);
  }
  if (!s.won && Math.hypot(s.pos.x - flag.position.x, s.pos.z - flag.position.z) < 1.4) {
    s.won = 2; if (!s.cleared.includes(LEVEL.id)) s.cleared.push(LEVEL.id);
    sfx.win(); hud.banner('You did it!'); fx.puff(new THREE.Vector3(flag.position.x, 2, flag.position.z), '#ffd84a', 14);
    gw.event('level_clear', { objectId: 'goal-flag', label: 'flag' });
  }
  if (s.won) { s.won -= dt; if (s.won <= 0) loadLevel(); }
  hud.update(dt); fx.update(dt);
}

// ---- Drawing only -------------------------------------------------------------------------
let last = performance.now();
function render() {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  hero.position.copy(s.pos); hero.rotation.y = s.yaw;
  hero.visible = s.invuln === 0 || Math.floor(s.invuln * 10) % 2 === 0;
  hero.userData.animate(s.t, s.grounded ? s.moving : 0, dt);
  blob.rotation.y = Math.atan2(s.pos.x - blob.position.x, s.pos.z - blob.position.z) + Math.PI;
  blob.userData.animate(s.t, 1, dt);
  for (const p of stars) p.mesh.userData.tick(s.t);
  flag.userData.tick(s.t);
  for (const o of objects.values()) o.userData.tick?.(s.t);
  highlighter.update(dt);
  cam.update(dt, s.pos);
  lights.follow(cam.focus);
  renderer.render(scene, camera);
}

const gw = startGame({
  canvas, levels: [{ id: LEVEL.id, name: LEVEL.name }], checkpointSchema: 1, step, render,
  getState: () => ({ levelId: s.levelId, player: { x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.yaw, grounded: s.grounded }, health: s.health, alive: s.health > 0, cleared: [...s.cleared], unlocked: [LEVEL.id] }),
  listObjects: () => [
    ...blockers.map((b) => ({ id: b.id, label: b.label, kind: b.kind, position: [(b.min[0] + b.max[0]) / 2, 0, (b.min[2] + b.max[2]) / 2], radius: Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2, height: b.max[1], blocking: true, interactable: false })),
    { id: 'blob-1', label: 'wobbly blob', kind: 'enemy', position: [blob.position.x, 0, blob.position.z], radius: 0.6, height: 0.9, blocking: false, interactable: true },
    { id: 'goal-flag', label: 'flag', kind: 'goal', position: [flag.position.x, 0, flag.position.z], radius: 1, height: 3, blocking: false, interactable: true },
    ...stars.filter((p) => !p.got).map((p) => ({ id: p.id, label: 'star', kind: 'pickup', position: [p.mesh.position.x, 0.9, p.mesh.position.z], radius: 0.4, height: 1.2, blocking: false, interactable: true })),
  ],
  highlight: (id) => highlighter.set(id ? objects.get(id) || null : null),
  exportCheckpoint: () => ({ schema: 1, levelId: s.levelId, pos: [s.pos.x, s.pos.y, s.pos.z], yaw: s.yaw, health: s.health, cleared: [...s.cleared] }),
  restoreCheckpoint: (cp) => {
    if (!cp || cp.schema !== 1 || cp.levelId !== LEVEL.id) return false;
    s.pos.set(cp.pos[0], cp.pos[1], cp.pos[2]); s.yaw = cp.yaw; s.health = cp.health; s.cleared = cp.cleared || []; s.vy = 0; s.grounded = cp.pos[1] <= 0.01;
    hud.set(LEVEL.name, s.health); cam.snap(s.pos); return true;
  },
  teleport: ({ x = s.pos.x, z = s.pos.z, yaw = s.yaw }) => { s.pos.set(x, floorAt(x, z, 99), z); s.vy = 0; s.yaw = yaw; s.grounded = true; cam.snap(s.pos); },
  loadLevel: () => loadLevel(),
  pick: (x, y) => pickObject(camera, x, y, objects),
  probes: {
    reach_flag() {
      s.pos.set(0, 0, -27.5);
      for (let i = 0; i < 40; i++) step(1 / 60, { up: true });
      return { ok: s.cleared.includes(LEVEL.id), detail: `cleared: ${s.cleared.join(',') || 'none'}` };
    },
    blob_chases() {
      s.pos.set(0, 0, -14); blob.position.copy(BLOB_HOME);
      const before = blob.position.distanceTo(s.pos);
      for (let i = 0; i < 30; i++) step(1 / 60, {});
      const after = blob.position.distanceTo(s.pos);
      return { ok: after < before, detail: `blob distance ${before.toFixed(1)} -> ${after.toFixed(1)}` };
    },
  },
});

loadLevel();
gw.ready();
