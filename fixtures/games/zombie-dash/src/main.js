// Zombie Dash: an original Game Workshop fixture.
// Run through the city streets, dodge the zippy zombies and the big slow ones, and reach the
// glowing pad. Clearing the city unlocks Mars, where a supply crate blocks the canyon path.
import * as THREE from 'three';
import { startGame } from './gw-adapter.js';
import { createRenderer, addLights, mat, box, sphere, cylinder, capsule, createHighlighter, createHud, createSfx, createParticles, followCamera, pickObject } from './gw-kit.js';
import { CONFIG } from './config.js';

const GRAVITY = 20;
const PLAYER_RADIUS = 0.45;
const PLAYER_SPEED = 6;

const { renderer, scene, camera, canvas } = createRenderer({ background: '#9fd8ff' });
const lights = addLights(scene, { size: 30 });
const hud = createHud();
const sfx = createSfx();
const particles = createParticles(scene);
const highlighter = createHighlighter(scene);
const cam = followCamera(camera, { offset: new THREE.Vector3(0, 12.5, 10.5) });

// ------------------------------------------------------------------------------------------
// Characters
// ------------------------------------------------------------------------------------------
function makeHero(helmet) {
  const g = new THREE.Group();
  const body = capsule(0.36, 0.45, mat(helmet ? '#f4f4f8' : '#2f6fe4'));
  body.position.y = 0.72; g.add(body);
  const head = sphere(0.36, mat(helmet ? '#f4f4f8' : '#ffd2a6'));
  head.position.y = 1.38; g.add(head);
  if (helmet) {
    const visor = sphere(0.25, mat('#1d2b4f', { rough: 0.2, metal: 0.3 }));
    visor.scale.set(1.1, 0.8, 0.6); visor.position.set(0, 1.4, -0.26); g.add(visor);
    const stripe = cylinder(0.37, 0.37, 0.08, mat('#e8452c')); stripe.position.y = 1.55; g.add(stripe);
  } else {
    const cap = sphere(0.37, mat('#e8452c'), 18); cap.scale.set(1, 0.55, 1); cap.position.y = 1.55; g.add(cap);
    const brim = cylinder(0.3, 0.3, 0.05, mat('#e8452c')); brim.scale.set(1, 1, 0.8); brim.position.set(0, 1.5, -0.34); g.add(brim);
    for (const x of [-0.13, 0.13]) { const eye = sphere(0.055, mat('#1b1b1b')); eye.position.set(x, 1.4, -0.32); g.add(eye); }
  }
  const pack = box(0.5, 0.5, 0.25, mat('#ffc83d'), { radius: 0.08 }); pack.position.set(0, 0.85, 0.36); g.add(pack);
  for (const x of [-0.16, 0.16]) { const leg = capsule(0.11, 0.25, mat('#2a3555')); leg.position.set(x, 0.25, 0); leg.name = 'leg'; g.add(leg); }
  return g;
}

function makeZombie(big) {
  const g = new THREE.Group();
  const s = big ? 1.75 : 0.9;
  const skin = mat(big ? '#7dbb3c' : '#9be04e');
  const body = capsule(0.34, 0.4, mat(big ? '#5b3e8c' : '#7a4fb3')); body.position.y = 0.7; g.add(body);
  const head = sphere(0.38, skin); head.position.y = 1.36; g.add(head);
  for (const x of [-0.14, 0.14]) {
    const eye = sphere(0.11, mat('#fffbe0', { emissive: '#fff3a0', emissiveIntensity: 0.35 })); eye.position.set(x, 1.42, -0.3); g.add(eye);
    const pupil = sphere(0.045, mat('#222')); pupil.position.set(x, 1.42, -0.4); g.add(pupil);
  }
  const mouth = box(0.24, 0.06, 0.05, mat('#3a1a2a')); mouth.position.set(0, 1.2, -0.35); g.add(mouth);
  for (const x of [-0.36, 0.36]) { const arm = capsule(0.09, 0.42, skin); arm.rotation.x = Math.PI / 2; arm.position.set(x, 0.95, -0.35); g.add(arm); }
  for (const x of [-0.15, 0.15]) { const leg = capsule(0.11, 0.22, mat('#3a2d58')); leg.position.set(x, 0.24, 0); leg.name = 'leg'; g.add(leg); }
  const tuft = cylinder(0.02, 0.05, 0.25, mat('#2e4d17')); tuft.position.y = 1.78; g.add(tuft);
  g.scale.setScalar(s);
  return g;
}

// ------------------------------------------------------------------------------------------
// Levels
// ------------------------------------------------------------------------------------------
const LEVELS = {
  city: { id: 'city', name: 'City Streets', start: [0, 0, 4], sky: '#9fd8ff', ground: '#6b7383' },
  mars: { id: 'mars', name: 'Mars Base', start: [0, 0, 6], sky: '#f2a372', ground: '#c8643a' },
};

let levelRoot = new THREE.Group();
scene.add(levelRoot);
let obstacles = [];   // { id, label, kind, min:[x,y,z], max:[x,y,z], mesh, blocking }
let props = [];       // non-blocking interactables (puddles, pads)
let zombies = [];
let stars = [];
let pad = null;
const objectMeshes = new Map();

const state = {
  levelId: 'city', health: 3, cleared: [], unlocked: ['city'], starsGot: [],
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: Math.PI, grounded: true,
  invuln: 0, jumpHeld: false, clearTimer: 0, tick: 0, blockedNotice: 0,
};

const hero = { city: makeHero(false), mars: makeHero(true) };
let heroMesh = hero.city;

function addObstacle(id, label, kind, mesh, w, h, d, x, z, y0 = 0, blocking = true) {
  mesh.position.set(x, y0 + h / 2, z);
  levelRoot.add(mesh);
  const o = { id, label, kind, mesh, min: [x - w / 2, y0, z - d / 2], max: [x + w / 2, y0 + h, z + d / 2], blocking };
  obstacles.push(o);
  objectMeshes.set(id, mesh);
  return o;
}

function clearLevel() {
  scene.remove(levelRoot);
  levelRoot.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  levelRoot = new THREE.Group();
  scene.add(levelRoot);
  obstacles = []; props = []; zombies = []; stars = []; pad = null; objectMeshes.clear();
  highlighter.set(null);
}

function addZombie(id, big, x, z, homeRadius) {
  const mesh = makeZombie(big);
  mesh.position.set(x, 0, z);
  levelRoot.add(mesh);
  const zb = { id, label: big ? 'big slow zombie' : 'fast zombie', big, mesh, home: new THREE.Vector3(x, 0, z), homeRadius, speed: big ? CONFIG.bigZombieSpeed : CONFIG.fastZombieSpeed, sense: big ? 11 : 8, wander: Math.random() * 6.28, phase: Math.random() * 6.28 };
  zombies.push(zb);
  objectMeshes.set(id, mesh);
}

function addStar(id, x, z) {
  const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.35), mat('#ffd34d', { emissive: '#ffb800', emissiveIntensity: 0.6, rough: 0.3 }));
  m.position.set(x, 1, z); m.castShadow = true;
  levelRoot.add(m);
  stars.push({ id, mesh: m, got: state.starsGot.includes(id) });
  if (state.starsGot.includes(id)) m.visible = false;
}

function addPad(x, z) {
  const g = new THREE.Group();
  const base = cylinder(1.6, 1.8, 0.3, mat('#8b93a7', { metal: 0.4, rough: 0.4 })); base.position.y = 0.15; g.add(base);
  const glow = cylinder(1.25, 1.25, 0.06, mat('#2fb8ff', { emissive: '#2fb8ff', emissiveIntensity: 1.6 })); glow.position.y = 0.33; g.add(glow);
  for (let i = 0; i < 2; i++) {
    const chev = new THREE.Mesh(new THREE.TorusGeometry(0.45 - i * 0.05, 0.07, 6, 3, Math.PI), mat('#e9fbff', { emissive: '#bff4ff' }));
    chev.rotation.set(-Math.PI / 2, 0, Math.PI / 2); chev.position.set(0, 0.4, 0.1 - i * 0.35); g.add(chev);
  }
  const light = new THREE.PointLight('#5fd2ff', 8, 8); light.position.y = 1.2; g.add(light);
  g.position.set(x, 0, z);
  levelRoot.add(g);
  pad = { id: 'exit-pad', label: 'glowing blue pad', mesh: g, x, z, radius: 1.4 };
  objectMeshes.set('exit-pad', g);
}

function buildCity() {
  scene.background = new THREE.Color('#9fd8ff');
  scene.fog = new THREE.Fog('#bfe6ff', 45, 110);
  lights.hemi.color.set('#d7eeff'); lights.hemi.groundColor.set('#d8c7a6');
  const road = box(10, 0.1, 96, mat('#5d6475', { rough: 0.95 })); road.position.set(0, -0.05, -30); road.castShadow = false; levelRoot.add(road);
  for (const side of [-1, 1]) {
    const walk = box(4, 0.25, 96, mat('#d9cdb8', { rough: 0.9 })); walk.position.set(side * 7, 0.02, -30); walk.castShadow = false; levelRoot.add(walk);
    const curb = box(0.25, 0.3, 96, mat('#f1ead9')); curb.position.set(side * 5.1, 0.05, -30); levelRoot.add(curb);
  }
  for (let z = 6; z > -76; z -= 5) { const dash = box(0.25, 0.02, 2.2, mat('#fff8de', { emissive: '#3a3a20', emissiveIntensity: 0.1 })); dash.position.set(0, 0.01, z); dash.castShadow = false; levelRoot.add(dash); }
  // Crosswalk near the pad.
  for (let x = -4; x <= 4; x += 1.3) { const s = box(0.7, 0.02, 3, mat('#fbfbf4')); s.position.set(x, 0.015, -58); s.castShadow = false; levelRoot.add(s); }
  // Buildings with windows and awnings.
  const palette = ['#f6b26b', '#f9d77e', '#9fc5e8', '#f4a7b9', '#b6d7a8', '#d5a6bd', '#ffd966'];
  let i = 0;
  for (const side of [-1, 1]) {
    for (let z = 4; z > -76; z -= 9) {
      const h = 6 + ((i * 37) % 7);
      const color = palette[i++ % palette.length];
      const b = box(6, h, 8, mat(color, { rough: 0.85 }), { radius: 0.3 });
      b.position.set(side * 12, h / 2, z);
      levelRoot.add(b);
      for (let wy = 2.2; wy < h - 1; wy += 2.2) for (const wz of [-2, 0, 2]) {
        const w = box(0.1, 1.1, 1.1, mat('#7fc8f8', { rough: 0.15, metal: 0.2, emissive: '#2a5c80', emissiveIntensity: 0.25 }));
        w.position.set(side * 8.95, wy, z + wz); w.castShadow = false; levelRoot.add(w);
      }
      if (i % 2 === 0) {
        for (let k = 0; k < 5; k++) {
          const stripe = box(1.6, 0.12, 1.4, mat(k % 2 ? '#ffffff' : '#e8452c')); stripe.position.set(side * 8.4, 2.6, z - 2.6 + k * 1.3); stripe.rotation.z = side * 0.35; levelRoot.add(stripe);
        }
      }
    }
  }
  // Lampposts and trees along the sidewalk.
  let n = 0;
  for (const side of [-1, 1]) for (let z = 0; z > -72; z -= 12) {
    const pole = cylinder(0.1, 0.13, 4.2, mat('#2c3446', { metal: 0.5, rough: 0.4 })); pole.position.set(side * 5.7, 2.1, z); levelRoot.add(pole);
    const lamp = sphere(0.28, mat('#fff1b8', { emissive: '#ffd35a', emissiveIntensity: 1.2 })); lamp.position.set(side * 5.7, 4.35, z); levelRoot.add(lamp);
    const tz = z - 6;
    const trunk = cylinder(0.18, 0.24, 1.8, mat('#8a5a35')); trunk.position.set(side * 7.6, 0.9, tz); levelRoot.add(trunk);
    const crown = sphere(1.25, mat(n++ % 2 ? '#5cbf4d' : '#4aa845')); crown.position.set(side * 7.6, 2.6, tz); levelRoot.add(crown);
  }
  // Traffic cones (small obstacles) and puddles.
  const cones = [[-2.5, -14], [2.8, -26], [-1.2, -40], [3.2, -47]];
  cones.forEach(([x, z], k) => {
    const g = new THREE.Group();
    const c = cylinder(0.06, 0.42, 0.9, mat('#ff7a1a')); c.position.y = 0.45; g.add(c);
    const band = cylinder(0.24, 0.3, 0.14, mat('#ffffff')); band.position.y = 0.5; g.add(band);
    const foot = box(0.9, 0.08, 0.9, mat('#ff7a1a')); foot.position.y = 0.04; g.add(foot);
    addObstacle(`cone-${k + 1}`, 'traffic cone', 'cone', g, 0.8, 0.95, 0.8, x, z, 0).mesh.position.y = 0;
  });
  [[1.5, -8, 1.6], [-2.8, -33, 1.3], [1.2, -52, 1.9]].forEach(([x, z, r], k) => {
    const p = new THREE.Mesh(new THREE.CircleGeometry(r, 28), mat('#79c7ff', { rough: 0.05, metal: 0.3, emissive: '#2a77b8', emissiveIntensity: 0.2 }));
    p.rotation.x = -Math.PI / 2; p.position.set(x, 0.02, z); p.scale.set(1.3, 1, 1); p.receiveShadow = true;
    levelRoot.add(p);
    props.push({ id: `puddle-${k + 1}`, label: 'puddle', kind: 'puddle', x, z, radius: r, mesh: p, splashed: false });
    objectMeshes.set(`puddle-${k + 1}`, p);
  });
  addZombie('zombie-fast-1', false, -3, -18, 4);
  addZombie('zombie-fast-2', false, 3, -36, 4);
  addZombie('zombie-big-1', true, 2.5, -24, 3);
  addZombie('zombie-big-2', true, -2.5, -46, 3);
  addStar('city-star-1', -3.5, -10); addStar('city-star-2', 3.5, -30); addStar('city-star-3', 0, -50);
  addPad(0, -64);
}

function rock(w, h, d, color = '#b9532f') {
  const m = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), mat(color, { rough: 0.95 }));
  m.scale.set(w / 2, h / 2, d / 2);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

function buildMars() {
  scene.background = new THREE.Color('#f0a06e');
  scene.fog = new THREE.Fog('#f3b28a', 40, 100);
  lights.hemi.color.set('#ffd6b8'); lights.hemi.groundColor.set('#a8482a');
  const ground = box(60, 0.1, 110, mat('#cf6a3d', { rough: 1 })); ground.position.set(0, -0.05, -30); ground.castShadow = false; levelRoot.add(ground);
  // Scattered pebbles for texture.
  for (let k = 0; k < 120; k++) {
    const x = ((k * 53) % 40) - 20, z = -((k * 97) % 96) + 8;
    if (Math.abs(x) < 3 && z < -20 && z > -44) continue;
    const r = rock(0.3 + (k % 4) * 0.12, 0.2 + (k % 3) * 0.1, 0.3, k % 2 ? '#a94a28' : '#c25d33');
    r.position.set(x, 0.05, z); levelRoot.add(r);
  }
  // Canyon walls: wide open start, a narrow gap at z=-32 where the crate sits.
  for (const side of [-1, 1]) {
    for (let z = 2; z > -70; z -= 4) {
      const narrow = z <= -24 && z >= -40;
      const x = side * (narrow ? 1.7 : 7.5 + Math.sin(z) * 0.8);
      const w = narrow ? 2.4 : 3.5;
      const h = narrow ? 3.4 : 4 + (Math.abs(z) % 3);
      addObstacle(`wall-${side > 0 ? 'r' : 'l'}${-z}`, 'rock wall', 'wall', rock(w + 0.8, h, 4.6), w, h, 4, x + side * (w / 2 - 0.2), z, 0);
    }
  }
  // The supply crate in the gap.
  const crate = new THREE.Group();
  const cb = box(1.8, 1.2, 1.8, mat('#e9e4da', { rough: 0.6 }), { radius: 0.08 }); crate.add(cb);
  for (const s of [-1, 1]) {
    const strap = box(0.2, 1.24, 1.84, mat('#f08a24')); strap.position.x = s * 0.55; crate.add(strap);
  }
  const plate = box(0.6, 0.35, 0.05, mat('#c7c1b5')); plate.position.set(0, 0, -0.93); crate.add(plate);
  addObstacle('crate-1', 'supply crate', 'crate', crate, 1.8, CONFIG.crateHeight, 1.8, 0, -32, 0);
  // A fuel barrel nearby (used to test ambiguous references).
  const barrel = new THREE.Group();
  const bb = cylinder(0.45, 0.45, 1.0, mat('#4a8fe0', { rough: 0.5, metal: 0.3 })); barrel.add(bb);
  for (const y of [-0.3, 0.3]) { const ring = cylinder(0.47, 0.47, 0.07, mat('#d7e3f2')); ring.position.y = y; barrel.add(ring); }
  addObstacle('barrel-1', 'fuel barrel', 'barrel', barrel, 0.9, 1.0, 0.9, -3.6, -21, 0);
  // Dome base and antenna near the exit.
  const dome = sphere(4, mat('#f1f1f4', { rough: 0.4 }), 32); dome.scale.set(1, 0.75, 1); dome.position.set(-9, 0, -60); levelRoot.add(dome);
  const door = box(1.8, 2.4, 0.6, mat('#ff9a3c', { emissive: '#ff9a3c', emissiveIntensity: 0.3 })); door.position.set(-6.2, 1.2, -58); door.rotation.y = 0.9; levelRoot.add(door);
  const dish = sphere(1.2, mat('#d8dbe2', { metal: 0.5, rough: 0.3 }), 20); dish.scale.set(1, 0.35, 1); dish.position.set(-9, 4.2, -60); dish.rotation.z = 0.6; levelRoot.add(dish);
  const beacon = sphere(0.22, mat('#fff3b0', { emissive: '#ffd84d', emissiveIntensity: 1.5 })); beacon.position.set(-5, 2.6, -55); levelRoot.add(beacon);
  // Walkway bridge pieces for visual interest.
  for (const z of [-8, -50]) {
    const deck = box(4, 0.3, 6, mat('#d9dce3', { metal: 0.3 }), { radius: 0.1 }); deck.position.set(10, 2.6, z); levelRoot.add(deck);
    const rail = box(0.15, 0.5, 6, mat('#ffc83d')); rail.position.set(8.1, 3, z); levelRoot.add(rail);
    for (const zz of [z - 2.5, z + 2.5]) { const leg = cylinder(0.25, 0.25, 2.6, mat('#8b93a7')); leg.position.set(10, 1.3, zz); levelRoot.add(leg); }
  }
  addZombie('zombie-fast-3', false, -4, -12, 3);
  addZombie('zombie-fast-4', false, 0, -48, 4);
  addZombie('zombie-big-3', true, 4, -16, 2.5);
  addZombie('zombie-big-4', true, -3, -54, 3);
  addStar('mars-star-1', 4, -6); addStar('mars-star-2', 0, -40); addStar('mars-star-3', -2, -58);
  addPad(0, -64);
}

function loadLevel(id, { keepPosition = false } = {}) {
  if (!LEVELS[id] || !CONFIG.levels.includes(id)) id = 'city';
  clearLevel();
  state.levelId = id;
  scene.remove(heroMesh);
  heroMesh = id === 'mars' ? hero.mars : hero.city;
  scene.add(heroMesh);
  if (id === 'city') buildCity(); else buildMars();
  if (!keepPosition) {
    const s = LEVELS[id].start;
    state.pos.set(s[0], s[1], s[2]); state.vel.set(0, 0, 0); state.yaw = Math.PI; state.grounded = true;
  }
  state.clearTimer = 0;
  heroMesh.position.copy(state.pos);
  cam.snap(state.pos);
  hud.set(LEVELS[id].name, state.health);
  gw && gw.event('level_start', { label: LEVELS[id].name });
}

// ------------------------------------------------------------------------------------------
// Simulation
// ------------------------------------------------------------------------------------------
let gw = null;
const tmp = new THREE.Vector3();

function collideXZ(next) {
  // Push the player out of any blocking box their feet are below the top of.
  let hit = null;
  for (const o of obstacles) {
    if (!o.blocking) continue;
    const top = o.max[1];
    if (state.pos.y >= top - 0.05) continue; // above it
    const cx = Math.max(o.min[0], Math.min(next.x, o.max[0]));
    const cz = Math.max(o.min[2], Math.min(next.z, o.max[2]));
    const dx = next.x - cx, dz = next.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < PLAYER_RADIUS * PLAYER_RADIUS) {
      const d = Math.sqrt(d2) || 0.0001;
      if (d2 === 0) { next.z = o.max[2] + PLAYER_RADIUS; } else { next.x = cx + (dx / d) * PLAYER_RADIUS; next.z = cz + (dz / d) * PLAYER_RADIUS; }
      hit = o;
    }
  }
  return hit;
}

function groundHeightAt(x, z, y) {
  let h = 0;
  for (const o of obstacles) {
    if (x > o.min[0] - 0.2 && x < o.max[0] + 0.2 && z > o.min[2] - 0.2 && z < o.max[2] + 0.2 && y >= o.max[1] - 0.06) h = Math.max(h, o.max[1]);
  }
  return h;
}

let lastHitId = null;
let lastHitTime = -9999;

function step(dt, input) {
  state.tick++;
  const t = gw ? gw.timeMs : 0;
  // Movement intent (up = into the screen = -z).
  tmp.set((input.right ? 1 : 0) - (input.left ? 1 : 0), 0, (input.down ? 1 : 0) - (input.up ? 1 : 0));
  if (tmp.lengthSq() > 0) {
    tmp.normalize();
    state.yaw = Math.atan2(-tmp.x, -tmp.z);
  }
  state.vel.x = tmp.x * PLAYER_SPEED;
  state.vel.z = tmp.z * PLAYER_SPEED;
  // Jump on press.
  if (input.jump && !state.jumpHeld && state.grounded) {
    state.vel.y = CONFIG.jumpVelocity; state.grounded = false;
    sfx.jump(); particles.puff(state.pos.clone(), state.levelId === 'mars' ? '#e7a27a' : '#efe6d6', 5);
    gw && gw.event('jump');
  }
  state.jumpHeld = !!input.jump;
  // Integrate.
  state.vel.y -= GRAVITY * dt;
  const next = state.pos.clone().addScaledVector(state.vel, dt);
  const hit = collideXZ(next);
  if (hit && (hit.id !== lastHitId || t - lastHitTime > 1200)) {
    const airborne = !state.grounded;
    gw && gw.event(airborne ? 'jump_blocked' : 'collide', { objectId: hit.id, label: hit.label, detail: airborne ? `jump peaked below the ${hit.label} top` : undefined });
    if (hit.kind === 'crate' || hit.kind === 'cone' || hit.kind === 'barrel') sfx.bump();
    lastHitId = hit.id; lastHitTime = t;
  }
  const floor = groundHeightAt(next.x, next.z, Math.max(state.pos.y, next.y));
  if (next.y <= floor) { if (!state.grounded && state.vel.y < -4) particles.puff(next.clone(), '#efe6d6', 3); next.y = floor; state.vel.y = 0; state.grounded = true; }
  else if (next.y > floor + 0.02) state.grounded = false;
  next.x = Math.max(-25, Math.min(25, next.x));
  next.z = Math.max(-72, Math.min(9, next.z));
  state.pos.copy(next);

  // Puddles.
  for (const p of props) {
    const inside = Math.hypot(state.pos.x - p.x, state.pos.z - p.z) < p.radius && state.pos.y < 0.2;
    if (inside && !p.splashed) { particles.puff(state.pos.clone(), '#bfe6ff', 8); gw && gw.event('collide', { objectId: p.id, label: 'puddle', detail: 'splash' }); }
    p.splashed = inside;
  }
  // Stars.
  for (const s of stars) {
    if (s.got) continue;
    s.mesh.rotation.y += dt * 2;
    if (state.pos.distanceTo(s.mesh.position) < 1.1) { s.got = true; s.mesh.visible = false; state.starsGot.push(s.id); sfx.pickup(); gw && gw.event('pickup', { objectId: s.id, label: 'star' }); }
  }
  // Zombies.
  state.invuln = Math.max(0, state.invuln - dt);
  for (const z of zombies) {
    z.phase += dt * (z.big ? 4 : 9);
    const toPlayer = tmp.copy(state.pos).sub(z.mesh.position); toPlayer.y = 0;
    const dist = toPlayer.length();
    let dir;
    if (dist < z.sense) {
      dir = toPlayer.normalize();
      if (dist < 4 && !z.near) { z.near = true; gw && gw.event('enemy_near', { objectId: z.id, label: z.label }); }
    } else {
      z.near = false;
      z.wander += dt * 0.6;
      const goal = new THREE.Vector3(z.home.x + Math.cos(z.wander) * z.homeRadius, 0, z.home.z + Math.sin(z.wander) * z.homeRadius);
      dir = goal.sub(z.mesh.position); dir.y = 0; if (dir.length() > 0.1) dir.normalize(); else dir.set(0, 0, 0);
    }
    const sp = dist < z.sense ? z.speed : z.speed * 0.5;
    z.mesh.position.addScaledVector(dir, sp * dt);
    if (dir.lengthSq() > 0) z.mesh.rotation.y = Math.atan2(-dir.x, -dir.z);
    z.mesh.position.y = Math.abs(Math.sin(z.phase)) * (z.big ? 0.05 : 0.12);
    z.mesh.rotation.z = Math.sin(z.phase) * 0.08;
    const reach = z.big ? 1.25 : 0.75;
    if (dist < reach && state.pos.y < (z.big ? 2.6 : 1.4) && state.invuln <= 0) {
      state.health -= 1; state.invuln = 1.5; sfx.hurt();
      const push = state.pos.clone().sub(z.mesh.position).setY(0).normalize().multiplyScalar(2.2);
      state.pos.add(push); state.vel.y = 5; state.grounded = false;
      gw && gw.event('hurt', { objectId: z.id, label: z.label });
      if (state.health <= 0) {
        gw && gw.event('defeat', { objectId: z.id, label: z.label });
        hud.banner('Oops! Try again!');
        state.health = 3;
        const s = LEVELS[state.levelId].start; state.pos.set(s[0], 0, s[2]); state.vel.set(0, 0, 0);
      }
      hud.set(LEVELS[state.levelId].name, state.health);
    }
  }
  // Exit pad.
  if (pad && state.clearTimer === 0 && Math.hypot(state.pos.x - pad.x, state.pos.z - pad.z) < pad.radius && state.pos.y < 0.6) {
    state.clearTimer = 2.2;
    if (!state.cleared.includes(state.levelId)) state.cleared.push(state.levelId);
    gw && gw.event('level_clear', { objectId: 'exit-pad', label: LEVELS[state.levelId].name });
    sfx.win();
    const nextLevel = state.levelId === 'city' && CONFIG.levels.includes('mars') ? 'mars' : null;
    if (nextLevel && !state.unlocked.includes(nextLevel)) { state.unlocked.push(nextLevel); gw && gw.event('unlock', { label: 'Mars Base' }); }
    hud.banner(nextLevel ? 'City cleared! Off to Mars!' : 'You did it!');
    state.pendingLevel = nextLevel || state.levelId;
  }
  if (state.clearTimer > 0) {
    state.clearTimer -= dt;
    if (state.clearTimer <= 0) { state.clearTimer = 0; const nl = state.pendingLevel; state.pendingLevel = null; loadLevel(nl); }
  }
  hud.update(dt);
  particles.update(dt);
}

let renderClock = 0;
function render() {
  const now = performance.now() / 1000;
  const dt = Math.min(0.05, now - (renderClock || now));
  renderClock = now;
  heroMesh.position.copy(state.pos);
  heroMesh.rotation.y = state.yaw;
  heroMesh.visible = state.invuln <= 0 || Math.floor(state.invuln * 10) % 2 === 0;
  const moving = Math.abs(state.vel.x) + Math.abs(state.vel.z) > 0.1 && state.grounded;
  heroMesh.children.filter((c) => c.name === 'leg').forEach((leg, i) => { leg.position.z = moving ? Math.sin(now * 14 + i * Math.PI) * 0.15 : 0; });
  for (const z of zombies) z.mesh.children.filter((c) => c.name === 'leg').forEach((leg, i) => { leg.position.z = Math.sin(z.phase + i * Math.PI) * 0.12; });
  if (pad) pad.mesh.children[1].material.emissiveIntensity = 1.3 + Math.sin(now * 4) * 0.4;
  highlighter.update(dt);
  cam.update(dt, state.pos);
  lights.sun.position.set(state.pos.x + 12, 22, state.pos.z + 10);
  lights.sun.target.position.copy(state.pos);
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------------------------------
// Adapter wiring
// ------------------------------------------------------------------------------------------
function listObjects() {
  const out = [];
  for (const o of obstacles) {
    if (o.kind === 'wall') continue;
    out.push({ id: o.id, label: o.label, kind: o.kind, position: [(o.min[0] + o.max[0]) / 2, o.min[1], (o.min[2] + o.max[2]) / 2], radius: Math.max(o.max[0] - o.min[0], o.max[2] - o.min[2]) / 2, height: o.max[1] - o.min[1], blocking: o.blocking, interactable: false });
  }
  for (const z of zombies) out.push({ id: z.id, label: z.label, kind: 'enemy', position: [z.mesh.position.x, 0, z.mesh.position.z], radius: z.big ? 0.8 : 0.45, height: z.big ? 3 : 1.6, blocking: false, interactable: true });
  for (const p of props) out.push({ id: p.id, label: p.label, kind: p.kind, position: [p.x, 0, p.z], radius: p.radius, height: 0, blocking: false, interactable: true });
  if (pad) out.push({ id: pad.id, label: pad.label, kind: 'goal', position: [pad.x, 0, pad.z], radius: pad.radius, height: 0.4, blocking: false, interactable: true });
  return out;
}

function exportCheckpoint() {
  return { schema: CONFIG.checkpointSchema, levelId: state.levelId, pos: [state.pos.x, state.pos.y, state.pos.z], yaw: state.yaw, health: state.health, cleared: [...state.cleared], unlocked: [...state.unlocked], stars: [...state.starsGot] };
}

function restoreCheckpoint(cp) {
  if (!cp || cp.schema !== CONFIG.checkpointSchema || !CONFIG.levels.includes(cp.levelId)) return false;
  state.health = Math.max(1, Math.min(3, cp.health | 0));
  state.cleared = Array.isArray(cp.cleared) ? cp.cleared.filter((l) => CONFIG.levels.includes(l)) : [];
  state.unlocked = Array.isArray(cp.unlocked) ? cp.unlocked.filter((l) => CONFIG.levels.includes(l)) : ['city'];
  state.starsGot = Array.isArray(cp.stars) ? cp.stars.slice(0, 20) : [];
  state.pos.set(cp.pos[0], cp.pos[1], cp.pos[2]); state.vel.set(0, 0, 0); state.yaw = +cp.yaw || 0; state.grounded = cp.pos[1] <= 0.01;
  loadLevel(cp.levelId, { keepPosition: true });
  return true;
}

gw = startGame({
  canvas,
  levels: CONFIG.levels.map((id) => ({ id, name: LEVELS[id].name })),
  checkpointSchema: CONFIG.checkpointSchema,
  step, render, listObjects, exportCheckpoint, restoreCheckpoint,
  getState: () => ({ levelId: state.levelId, player: { x: state.pos.x, y: state.pos.y, z: state.pos.z, yaw: state.yaw, grounded: state.grounded }, health: state.health, alive: state.health > 0, cleared: [...state.cleared], unlocked: [...state.unlocked], tick: state.tick }),
  highlight: (id) => highlighter.set(id ? objectMeshes.get(id) || null : null),
  teleport: ({ x = state.pos.x, z = state.pos.z, yaw = state.yaw }) => { state.pos.set(x, groundHeightAt(x, z, 99), z); state.vel.set(0, 0, 0); state.yaw = yaw; state.grounded = true; cam.snap(state.pos); },
  loadLevel: (id) => loadLevel(id),
  pick: (x, y) => pickObject(camera, x, y, objectMeshes),
  probes: {
    zombies_chase() {
      const z = zombies.find((zz) => !zz.big) || zombies[0];
      if (!z) return { ok: false, detail: 'no zombies' };
      state.pos.set(z.mesh.position.x, 0, z.mesh.position.z + 6); state.invuln = 99;
      const d0 = state.pos.distanceTo(z.mesh.position);
      for (let k = 0; k < 40; k++) step(1 / 60, {});
      const d1 = state.pos.distanceTo(z.mesh.position);
      state.invuln = 0;
      return { ok: d1 < d0 - 0.5, detail: `${z.label} moved from ${d0.toFixed(1)} to ${d1.toFixed(1)} units away` };
    },
    has_two_zombie_kinds() {
      const kinds = new Set(zombies.map((z) => z.big));
      const fast = zombies.find((z) => !z.big), big = zombies.find((z) => z.big);
      return { ok: kinds.size === 2 && fast.speed > big.speed * 1.5, detail: `fast ${fast ? fast.speed : '-'} vs big ${big ? big.speed : '-'}` };
    },
  },
});

loadLevel('city');
gw.ready();
