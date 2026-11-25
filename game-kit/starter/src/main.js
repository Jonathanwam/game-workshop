// Starter game: a small, complete example of the Game Workshop adapter contract.
// Run across a grassy island, collect sparkles, avoid the wobbly blob, and reach the flag.
import * as THREE from 'three';
import { startGame } from './gw-adapter.js';
import { createRenderer, addLights, mat, box, sphere, cylinder, capsule, createHighlighter, createHud, createSfx, createParticles, followCamera, pickObject } from './gw-kit.js';

const { renderer, scene, camera, canvas } = createRenderer({ background: '#a8dcff', fog: { color: '#cdeaff', near: 40, far: 90 } });
const lights = addLights(scene);
const hud = createHud();
const sfx = createSfx();
const fx = createParticles(scene);
const highlighter = createHighlighter(scene);
const cam = followCamera(camera);

const LEVELS = { meadow: { id: 'meadow', name: 'Sunny Meadow', start: [0, 0, 6] } };
const SPEED = 5.5, GRAVITY = 20, JUMP = 7, R = 0.45;

// Island.
const ground = box(30, 1, 50, mat('#7ccf5a', { rough: 0.95 }), { radius: 0.6 });
ground.position.set(0, -0.5, -12);
scene.add(ground);
for (let i = 0; i < 14; i++) {
  const x = (i % 2 ? 1 : -1) * (9 + (i * 7) % 4), z = 8 - i * 3.2;
  const trunk = cylinder(0.15, 0.2, 1.4, mat('#8a5a35')); trunk.position.set(x, 0.7, z); scene.add(trunk);
  const crown = sphere(1, mat(i % 3 ? '#4fb04a' : '#62c25a')); crown.position.set(x, 2, z); scene.add(crown);
}

// Hero.
const hero = new THREE.Group();
const body = capsule(0.35, 0.45, mat('#ff7a3d')); body.position.y = 0.7; hero.add(body);
const head = sphere(0.34, mat('#ffe0bd')); head.position.y = 1.35; hero.add(head);
for (const x of [-0.12, 0.12]) { const eye = sphere(0.05, mat('#222')); eye.position.set(x, 1.4, -0.3); hero.add(eye); }
scene.add(hero);

// Objects with stable ids.
const objects = new Map();
const blockers = [];
function addRock(id, x, z, w, h, d) {
  const m = box(w, h, d, mat('#9aa3b5'), { radius: 0.2 });
  m.position.set(x, h / 2, z); scene.add(m);
  objects.set(id, m);
  blockers.push({ id, label: 'big rock', min: [x - w / 2, 0, z - d / 2], max: [x + w / 2, h, z + d / 2] });
}
addRock('rock-1', -2, -6, 2, 0.8, 1.6);
addRock('rock-2', 3, -14, 1.6, 1.0, 1.6);

const flag = new THREE.Group();
const pole = cylinder(0.06, 0.06, 2.6, mat('#ffffff')); pole.position.y = 1.3; flag.add(pole);
const cloth = box(0.9, 0.55, 0.05, mat('#ff4d6d', { emissive: '#ff4d6d', emissiveIntensity: 0.3 })); cloth.position.set(0.48, 2.25, 0); flag.add(cloth);
flag.position.set(0, 0, -30); scene.add(flag); objects.set('goal-flag', flag);

const sparkles = [[-3, -2], [2.5, -9], [-1, -18], [2, -24]].map(([x, z], i) => {
  const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), mat('#ffd34d', { emissive: '#ffb800', emissiveIntensity: 0.7 }));
  m.position.set(x, 0.9, z); scene.add(m);
  return { id: `sparkle-${i + 1}`, mesh: m, got: false };
});

const blob = sphere(0.7, mat('#a46bff')); blob.position.set(0, 0.7, -20); scene.add(blob); objects.set('blob-1', blob);

const s = { levelId: 'meadow', pos: new THREE.Vector3(), vy: 0, yaw: Math.PI, grounded: true, health: 3, cleared: [], invuln: 0, jumpHeld: false, won: 0, t: 0 };

function loadLevel() {
  const st = LEVELS.meadow.start;
  s.pos.set(st[0], 0, st[2]); s.vy = 0; s.yaw = Math.PI; s.grounded = true; s.won = 0;
  sparkles.forEach((p) => { p.got = false; p.mesh.visible = true; });
  blob.position.set(0, 0.7, -20);
  hud.set(LEVELS.meadow.name, s.health);
  cam.snap(s.pos);
  gw && gw.event('level_start', { label: LEVELS.meadow.name });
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

let lastHit = null;
function step(dt, input) {
  s.t += dt;
  const mx = (input.right ? 1 : 0) - (input.left ? 1 : 0), mz = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  const len = Math.hypot(mx, mz) || 1;
  const vx = (mx / len) * SPEED, vz = (mz / len) * SPEED;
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
  if (ny <= floor) { ny = floor; s.vy = 0; s.grounded = true; } else s.grounded = false;
  s.pos.set(Math.max(-14, Math.min(14, nx)), ny, Math.max(-36, Math.min(12, nz)));

  for (const p of sparkles) {
    if (p.got) continue;
    p.mesh.rotation.y += dt * 2;
    if (p.mesh.position.distanceTo(s.pos) < 1) { p.got = true; p.mesh.visible = false; sfx.pickup(); fx.puff(p.mesh.position.clone(), '#ffe680', 8); gw.event('pickup', { objectId: p.id, label: 'sparkle' }); }
  }
  // The blob wobbles toward the hero when close.
  const d = new THREE.Vector3(s.pos.x - blob.position.x, 0, s.pos.z - blob.position.z);
  if (d.length() < 7) blob.position.addScaledVector(d.normalize(), 2 * dt);
  blob.scale.set(1 + Math.sin(s.t * 6) * 0.08, 1 - Math.sin(s.t * 6) * 0.08, 1 + Math.sin(s.t * 6) * 0.08);
  s.invuln = Math.max(0, s.invuln - dt);
  if (blob.position.distanceTo(new THREE.Vector3(s.pos.x, 0.7, s.pos.z)) < 1.1 && s.invuln === 0) {
    s.health--; s.invuln = 1.5; sfx.hurt(); gw.event('hurt', { objectId: 'blob-1', label: 'wobbly blob' });
    if (s.health <= 0) { gw.event('defeat', { objectId: 'blob-1', label: 'wobbly blob' }); s.health = 3; hud.banner('Try again!'); loadLevel(); }
    hud.set(LEVELS.meadow.name, s.health);
  }
  if (!s.won && Math.hypot(s.pos.x - flag.position.x, s.pos.z - flag.position.z) < 1.2) {
    s.won = 2; if (!s.cleared.includes('meadow')) s.cleared.push('meadow');
    sfx.win(); hud.banner('You did it!'); gw.event('level_clear', { objectId: 'goal-flag', label: 'flag' });
  }
  if (s.won) { s.won -= dt; if (s.won <= 0) loadLevel(); }
  hud.update(dt); fx.update(dt);
}

let last = performance.now();
function render() {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  hero.position.copy(s.pos); hero.rotation.y = s.yaw;
  hero.visible = s.invuln === 0 || Math.floor(s.invuln * 10) % 2 === 0;
  highlighter.update(dt);
  cam.update(dt, s.pos);
  lights.sun.position.set(s.pos.x + 12, 22, s.pos.z + 10); lights.sun.target.position.copy(s.pos);
  renderer.render(scene, camera);
}

const gw = startGame({
  canvas, levels: [{ id: 'meadow', name: 'Sunny Meadow' }], checkpointSchema: 1, step, render,
  getState: () => ({ levelId: s.levelId, player: { x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.yaw, grounded: s.grounded }, health: s.health, alive: s.health > 0, cleared: [...s.cleared], unlocked: ['meadow'] }),
  listObjects: () => [
    ...blockers.map((b) => ({ id: b.id, label: b.label, kind: 'rock', position: [(b.min[0] + b.max[0]) / 2, 0, (b.min[2] + b.max[2]) / 2], radius: Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2, height: b.max[1], blocking: true, interactable: false })),
    { id: 'blob-1', label: 'wobbly blob', kind: 'enemy', position: [blob.position.x, 0, blob.position.z], radius: 0.7, height: 1.4, blocking: false, interactable: true },
    { id: 'goal-flag', label: 'flag', kind: 'goal', position: [flag.position.x, 0, flag.position.z], radius: 1, height: 2.6, blocking: false, interactable: true },
  ],
  highlight: (id) => highlighter.set(id ? objects.get(id) || null : null),
  exportCheckpoint: () => ({ schema: 1, levelId: s.levelId, pos: [s.pos.x, s.pos.y, s.pos.z], yaw: s.yaw, health: s.health, cleared: [...s.cleared] }),
  restoreCheckpoint: (cp) => {
    if (!cp || cp.schema !== 1 || cp.levelId !== 'meadow') return false;
    s.pos.set(cp.pos[0], cp.pos[1], cp.pos[2]); s.yaw = cp.yaw; s.health = cp.health; s.cleared = cp.cleared || []; s.vy = 0; s.grounded = cp.pos[1] <= 0.01;
    hud.set(LEVELS.meadow.name, s.health); cam.snap(s.pos); return true;
  },
  teleport: ({ x = s.pos.x, z = s.pos.z, yaw = s.yaw }) => { s.pos.set(x, floorAt(x, z, 99), z); s.vy = 0; s.yaw = yaw; s.grounded = true; cam.snap(s.pos); },
  loadLevel: () => loadLevel(),
  pick: (x, y) => pickObject(camera, x, y, objects),
  probes: {
    reach_flag() {
      s.pos.set(0, 0, -27.5);
      for (let i = 0; i < 40; i++) step(1 / 60, { up: true });
      return { ok: s.cleared.includes('meadow'), detail: `cleared: ${s.cleared.join(',') || 'none'}` };
    },
  },
});

loadLevel();
gw.ready();
