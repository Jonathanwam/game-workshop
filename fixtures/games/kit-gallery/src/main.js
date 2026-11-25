// Kit gallery: every gw-art.js building block in rows, under several looks (one level per look).
// Used for art reviews (node scripts/capture.mjs <out> fixtures/games/kit-gallery) and as a check
// that every helper runs. Walk forward to pass characters, nature, props, goals and buildings.
import * as THREE from 'three';
import { startGame } from './gw-adapter.js';
import { followCamera, createBatcher, createHighlighter, disposeLevel } from './gw-kit.js';
import { createWorld, groundPlane, makeRoad, makeCharacter, makeTree, makeRock, makeLamp, makeFence, makeCone, makeCrate, makeBarrel, makeBuilding, makeGoal, makePickup } from './gw-art.js';

const LEVELS = [
  { id: 'day', name: 'Day', look: 'day', surface: 'grass', lit: false },
  { id: 'night', name: 'Night', look: 'night', surface: 'paving', lit: true },
  { id: 'space', name: 'Space', look: 'space', surface: 'moon', lit: true },
  { id: 'candy', name: 'Candy', look: 'candy', surface: 'candy', lit: false },
  { id: 'spooky', name: 'Spooky', look: 'spooky', surface: 'dirt', lit: true },
  { id: 'underwater', name: 'Underwater', look: 'underwater', surface: 'seabed', lit: false },
];

const world = createWorld({ look: 'day' });
const { renderer, scene, camera, canvas, lights } = world;
const cam = followCamera(camera);
const highlighter = createHighlighter(scene);
const hero = makeCharacter({ kind: 'kid' });
scene.add(hero);
let root = new THREE.Group();
const animated = [];
const ticking = [];
const objects = new Map();
const s = { levelId: 'day', pos: new THREE.Vector3(0, 0, 5), yaw: 0, t: 0, moving: 0 };

function place(o, x, z, list) { o.position.set(x, 0, z); root.add(o); if (list) list.push(o); return o; }

function build(level) {
  scene.remove(root); disposeLevel(root); root = new THREE.Group(); scene.add(root);
  animated.length = 0; ticking.length = 0; objects.clear();
  world.setLook(level.look);
  root.add(groundPlane({ w: 40, d: 70, z: -18, surface: level.surface }));
  // Row 1: characters.
  const chars = [
    { kind: 'kid' }, { kind: 'kid', helmet: true, accent: '#FFC432' }, { kind: 'kid', body: '#FF8FB1', accent: '#7A5CFF', hat: 'bow', hair: '#E3A15A' },
    { kind: 'monster' }, { kind: 'monster', skin: '#84B93F', body: '#51327B', hat: 'horns', size: 1.6 }, { kind: 'monster', skin: '#7FE0D2', body: '#2F6FB0', hat: 'antenna', eyes: 'friendly' },
    { kind: 'robot' }, { kind: 'animal', ears: 'cat', body: '#F2A65A' }, { kind: 'animal', ears: 'bunny', body: '#F4F0EA', accent: '#5FB4FF' },
    { kind: 'animal', ears: 'bear', body: '#9B6A44' }, { kind: 'animal', ears: 'dog', body: '#E9D3B0' }, { kind: 'blob' }, { kind: 'blob', body: '#5BD36B' },
  ];
  chars.forEach((c, i) => { const m = makeCharacter(c); m.rotation.y = Math.PI; place(m, -9 + i * 1.5, -3, animated); });
  // Row 2: nature.
  const batch = createBatcher({ vertexColors: true });
  ['round', 'pine', 'palm', 'bush', 'mushroom', 'candy'].forEach((k, i) => { const t = makeTree({ kind: k, seed: i + 1 }); t.position.set(-8 + i * 3.2, 0, -10); batch.add(t); });
  // Row 3: props.
  [[makeRock({ w: 2, h: 1.2, d: 1.8, seed: 3 }), -7], [makeRock({ w: 1.6, h: 0.9, d: 1.4, seed: 8, color: '#D7794B' }), -4.6], [makeLamp({ glow: level.lit }), -2.4], [makeFence({ length: 3 }), 0.2], [makeCone(), 2.4], [makeBarrel(), 3.8]]
    .forEach(([o, x]) => { o.position.set(x, 0, -16); batch.add(o); });
  const crate = place(makeCrate(), 6, -16); objects.set('crate-1', crate); ticking.push(crate);
  // Row 4: goals and pickups.
  ['pad', 'flag', 'portal', 'chest'].forEach((k, i) => place(makeGoal({ kind: k }), -7 + i * 4, -22, ticking));
  ['star', 'coin', 'gem', 'heart'].forEach((k, i) => place(makePickup({ kind: k }), 6 + (i % 2) * 1.4, -21 - Math.floor(i / 2) * 1.4, ticking));
  // Row 5: buildings facing the camera along a road.
  const road = makeRoad({ length: 30 }); road.rotation.y = Math.PI / 2; road.position.set(0, 0, -28); batch.add(road);
  [['shop', '#E59476', 5.5], ['house', '#A8C9A1', 6.5], ['tower', '#9FC3E0', 9], ['shop', '#E8A0A8', 5.2]].forEach(([style, color, h], i) => {
    const b = makeBuilding({ style, color, h, w: 5.5, d: 4.5, litWindows: level.lit, seed: i }); b.position.set(-9 + i * 6, 0, -34); b.rotation.y = Math.PI; batch.add(b);
  });
  batch.build(root);
}

function loadLevel(id) {
  const level = LEVELS.find((l) => l.id === id) ?? LEVELS[0];
  s.levelId = level.id; s.pos.set(0, 0, 5); s.yaw = 0;
  build(level);
  cam.snap(s.pos);
  gw?.event('level_start', { label: level.name });
}

function step(dt, input) {
  s.t += dt;
  const mx = (input.right ? 1 : 0) - (input.left ? 1 : 0), mz = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  s.moving = mx || mz ? 1 : 0;
  if (s.moving) { const l = Math.hypot(mx, mz); s.pos.x += (mx / l) * 5 * dt; s.pos.z += (mz / l) * 5 * dt; s.yaw = Math.atan2(-mx, -mz); }
}

let last = performance.now();
function render() {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  hero.position.copy(s.pos); hero.rotation.y = s.yaw; hero.userData.animate(s.t, s.moving, dt);
  for (const a of animated) a.userData.animate(s.t, 1, dt);
  for (const o of ticking) o.userData.tick?.(s.t);
  highlighter.update(dt);
  cam.update(dt, s.pos);
  lights.follow(cam.focus);
  renderer.render(scene, camera);
  globalThis.__gwStats = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
}

const gw = startGame({
  canvas, levels: LEVELS.map(({ id, name }) => ({ id, name })), checkpointSchema: 1, step, render,
  getState: () => ({ levelId: s.levelId, player: { x: s.pos.x, y: 0, z: s.pos.z, yaw: s.yaw, grounded: true }, health: 3, alive: true, cleared: [], unlocked: LEVELS.map((l) => l.id) }),
  listObjects: () => [{ id: 'crate-1', label: 'crate', kind: 'crate', position: [6, 0, -16], radius: 0.7, height: 1.2, blocking: false, interactable: true }],
  highlight: (id) => highlighter.set(id ? objects.get(id) || null : null),
  exportCheckpoint: () => ({ schema: 1, levelId: s.levelId, pos: [s.pos.x, 0, s.pos.z] }),
  restoreCheckpoint: (cp) => { if (!cp || cp.schema !== 1) return false; loadLevel(cp.levelId); s.pos.set(cp.pos[0], 0, cp.pos[2]); cam.snap(s.pos); return true; },
  teleport: ({ x = s.pos.x, z = s.pos.z, yaw = s.yaw }) => { s.pos.set(x, 0, z); s.yaw = yaw; cam.snap(s.pos); },
  loadLevel: (id) => loadLevel(id),
});

loadLevel('day');
gw.ready();
