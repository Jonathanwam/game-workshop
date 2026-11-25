// Zombie Dash: an original Game Workshop fixture.
// Run through the city streets, dodge the zippy zombies and the big slow ones, and reach the
// glowing pad. Clearing the city unlocks Mars, where a supply crate blocks the canyon path.
import * as THREE from 'three';
import { startGame } from './gw-adapter.js';
import { createRenderer, addLights, mat, box, sphere, cylinder, lathe, createHighlighter, createHud, createSfx, createParticles, followCamera, pickObject, createBatcher, detailTexture, seeded, disposeLevel, cached } from './gw-kit.js';
import { C, makeHero, makeZombie, makeCone, makeCrate, makeBarrel, makeStar, makePad, makePuddle, makeRockGeometry, rockMaterial } from './art.js';
import { CONFIG } from './config.js';

const GRAVITY = 20;
const PLAYER_RADIUS = 0.45;
const PLAYER_SPEED = 6;

const { renderer, scene, camera, canvas } = createRenderer({ background: '#BFE4FA', fog: { color: '#CBE8F8', near: 38, far: 90 } });
const lights = addLights(scene);
const hud = createHud();
const sfx = createSfx();
const particles = createParticles(scene);
const highlighter = createHighlighter(scene);
const cam = followCamera(camera);

// ------------------------------------------------------------------------------------------
// Levels
// ------------------------------------------------------------------------------------------
const LEVELS = {
  city: { id: 'city', name: 'City Streets', start: [0, 0, 4] },
  mars: { id: 'mars', name: 'Mars Base', start: [0, 0, 6] },
};

let levelRoot = new THREE.Group();
scene.add(levelRoot);
let obstacles = [];   // { id, label, kind, min:[x,y,z], max:[x,y,z], mesh, blocking }
let props = [];       // non-blocking interactables (puddles)
let zombies = [];
let stars = [];
let pad = null;
let ticking = [];     // objects with userData.tick(t)
const objectMeshes = new Map();

const state = {
  levelId: 'city', health: 3, cleared: [], unlocked: ['city'], starsGot: [],
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: Math.PI, grounded: true,
  invuln: 0, jumpHeld: false, clearTimer: 0, tick: 0, blockedNotice: 0,
};

const hero = { city: makeHero(false), mars: makeHero(true) };
let heroMesh = hero.city;

// Registers a collision box (authoritative) and places its visual centred in the box. Static
// visuals can go into a batcher instead of the scene (one draw call per material).
function addObstacle(id, label, kind, visual, w, h, d, x, z, { y0 = 0, blocking = true, base = false, batch = null, pickable = true } = {}) {
  const o = { id, label, kind, mesh: visual, min: [x - w / 2, y0, z - d / 2], max: [x + w / 2, y0 + h, z + d / 2], blocking };
  obstacles.push(o);
  if (visual) {
    visual.position.set(x, base ? y0 : y0 + h / 2, z);
    if (batch) batch.add(visual);
    else { levelRoot.add(visual); if (pickable) objectMeshes.set(id, visual); if (visual.userData.tick) ticking.push(visual); }
  }
  return o;
}

function clearLevel() {
  highlighter.set(null);
  scene.remove(levelRoot);
  disposeLevel(levelRoot);
  levelRoot = new THREE.Group();
  scene.add(levelRoot);
  obstacles = []; props = []; zombies = []; stars = []; pad = null; ticking = []; objectMeshes.clear();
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
  const m = makeStar();
  m.position.set(x, 1, z);
  levelRoot.add(m);
  stars.push({ id, mesh: m, got: state.starsGot.includes(id) });
  if (state.starsGot.includes(id)) m.visible = false;
}

function addPad(x, z) {
  const { group, emitter } = makePad();
  group.position.set(x, 0, z);
  levelRoot.add(group);
  pad = { id: 'exit-pad', label: 'glowing blue pad', mesh: group, emitter, x, z, radius: 1.4 };
  objectMeshes.set('exit-pad', group);
}

// Ground plane with a detail texture repeating every `tile` metres.
function groundPlane(w, d, x, z, color, tex, tile, y = 0, rough = 0.9) {
  const t = tex.clone(); t.needsUpdate = true; t.repeat.set(w / tile, d / tile);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(color, { rough, map: t }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true;
  return m;
}

// ------------------------------------------------------------------------------------------
// City Streets
// ------------------------------------------------------------------------------------------
let asphaltTex = null, pavingTex = null, dustTex = null;

function shopFront(batch, side, zc, h, colorIdx, layout, rnd) {
  const s = side; // +1 right side of the road, -1 left
  const face = 10.1;
  const wallM = mat(C.bldg[colorIdx % C.bldg.length], { rough: 0.62 });
  const trimM = mat('#FFF0D6', { rough: 0.55 });
  const darkM = mat('#2B4C7E', { rough: 0.5 });
  const glassM = mat(C.glass, { rough: 0.25 });
  const hiM = mat(C.glassHi, { rough: 0.2, emissive: C.glassHi, emissiveIntensity: 0.12 });
  const W = 7.6;
  const body = box(5.2, h, W, wallM, { radius: 0.2 }); body.position.set(s * (face + 2.6), h / 2, zc); batch.add(body);
  const at = (t, y, z) => [s * (face - t / 2), y, zc + z];
  const add = (m, t, y, z) => { m.position.set(...at(t, y, z)); batch.add(m); };
  add(box(0.14, 0.36, W, mat('#C98B6E', { rough: 0.7 }), { radius: 0.05 }), 0.14, 0.18, 0);                 // plinth
  for (const z of [-W / 2 + 0.25, W / 2 - 0.25]) add(box(0.16, h - 0.2, 0.45, trimM, { radius: 0.06 }), 0.16, h / 2, z); // pilasters
  add(box(0.15, 0.3, W - 0.5, trimM, { radius: 0.06 }), 0.15, 2.6, 0);                                         // lintel
  const coping = box(5.5, 0.28, W + 0.2, trimM, { radius: 0.1 }); coping.position.set(s * (face + 2.6), h + 0.1, zc); batch.add(coping);
  const roof = box(4.6, 0.06, W - 0.6, mat('#B7A7A0', { rough: 0.8 })); roof.position.set(s * (face + 2.6), h + 0.25, zc); batch.add(roof);
  // Door and two display windows (positions vary per layout).
  const doorZ = [-1.9, 0, 1.9][layout % 3];
  add(box(0.04, 2.15, 1.1, glassM), 0.04, 1.1, doorZ);
  add(box(0.16, 0.14, 1.4, darkM, { radius: 0.05 }), 0.16, 2.24, doorZ);
  for (const e of [-0.62, 0.62]) add(box(0.16, 2.3, 0.14, darkM, { radius: 0.05 }), 0.16, 1.15, doorZ + e);
  add(box(0.1, 0.06, 1.1, darkM), 0.1, 1.15, doorZ);
  add(box(0.08, 0.08, 0.35, trimM, { radius: 0.02 }), 0.17, 1.1, doorZ - 0.3 * s);
  for (const wz of [-1.9, 0, 1.9].filter((z) => z !== doorZ)) {
    add(box(0.04, 1.4, 1.65, glassM), 0.04, 1.35, wz);                                   // glass, set back
    add(box(0.05, 0.22, 1.5, hiM), 0.05, 1.9, wz + 0.02);                                 // soft sky reflection band
    add(box(0.16, 0.12, 1.8, trimM, { radius: 0.04 }), 0.16, 2.1, wz);                    // head
    add(box(0.24, 0.16, 2.0, trimM, { radius: 0.05 }), 0.24, 0.6, wz);                    // thick sill
    for (const e of [-0.86, 0.86]) add(box(0.16, 1.5, 0.12, trimM, { radius: 0.04 }), 0.16, 1.35, wz + e);
    add(box(0.12, 1.36, 0.05, trimM), 0.12, 1.35, wz);                                    // mullion
  }
  // Upper windows on taller shops.
  if (h > 4.4) for (const wz of [-1.9, 1.9]) {
    add(box(0.04, 0.8, 1.15, glassM), 0.04, 3.75, wz);
    add(box(0.14, 0.1, 1.3, trimM, { radius: 0.03 }), 0.14, 4.2, wz);
    add(box(0.2, 0.12, 1.45, trimM, { radius: 0.04 }), 0.2, 3.3, wz);
    for (const e of [-0.62, 0.62]) add(box(0.14, 0.9, 0.1, trimM, { radius: 0.03 }), 0.14, 3.75, wz + e);
  }
  // Striped awning on most shops: sloped stripes plus a scalloped valance.
  if (layout !== 2) {
    const run = 4.2, seg = 0.42, n = Math.round(run / seg);
    for (let i = 0; i < n; i++) {
      const z = -run / 2 + seg / 2 + i * seg + (doorZ === 0 ? 0 : doorZ * 0.25);
      const m = i % 2 ? mat(C.stripeB, { rough: 0.6 }) : mat(C.stripeA, { rough: 0.6 });
      const slab = box(1.0, 0.07, seg, m); slab.rotation.z = s * 0.42; slab.position.set(s * (face - 0.46), 2.98, zc + z); batch.add(slab);
      const drop = box(0.06, 0.22, seg, m); drop.position.set(s * (face - 0.93), 2.68, zc + z); batch.add(drop);
      const scallop = cylinder(seg / 2, seg / 2, 0.06, m, 12); scallop.rotation.z = Math.PI / 2; scallop.scale.set(1, 1, 0.55); scallop.position.set(s * (face - 0.93), 2.57, zc + z); batch.add(scallop);
    }
    for (const z of [-run / 2 + 0.2, run / 2 - 0.2]) {
      // Diagonal strut from the wall (y 2.25) up to the awning edge.
      const br = box(0.05, 0.05, 0.95, darkM); br.rotation.set(0, Math.PI / 2, 0); br.rotateX(s > 0 ? 0.5 : -0.5);
      br.position.set(s * (face - 0.42), 2.48, zc + z + (doorZ === 0 ? 0 : doorZ * 0.25)); batch.add(br);
      const plate = box(0.04, 0.16, 0.16, darkM, { radius: 0.02 }); plate.position.set(s * (face - 0.02), 2.25, zc + z + (doorZ === 0 ? 0 : doorZ * 0.25)); batch.add(plate);
    }
  }
  // Rooftop extras for variety.
  if (rnd() > 0.5) { const vent = box(0.9, 0.5, 0.9, mat('#D9D1C7', { rough: 0.6 }), { radius: 0.12 }); vent.position.set(s * (face + 3), h + 0.5, zc + (rnd() - 0.5) * 3); batch.add(vent); }
}

function lampPost(batch, x, z) {
  const body = mat(C.lampBody, { rough: 0.45, metal: 0.2 });
  const base = lathe([[0, 0], [0.18, 0], [0.18, 0.12], [0.11, 0.22], [0, 0.22]], body, 14, 'lampBase'); base.position.set(x, 0, z); batch.add(base);
  const shaft = cylinder(0.055, 0.075, 2.4, body, 10); shaft.position.set(x, 1.4, z); batch.add(shaft);
  const sleeve = cylinder(0.1, 0.1, 0.16, body, 10); sleeve.position.set(x, 2.6, z); batch.add(sleeve);
  const globe = sphere(0.26, mat(C.lampGlobe, { rough: 0.3, emissive: '#FFE08A', emissiveIntensity: 0.9 }), 16); globe.position.set(x, 2.86, z); batch.add(globe);
  const cap = cylinder(0.08, 0.16, 0.1, body, 10); cap.position.set(x, 3.13, z); batch.add(cap);
}

function tree(batch, x, z, rnd) {
  const trunk = lathe([[0, 0], [0.2, 0], [0.13, 0.25], [0.11, 1.45], [0, 1.45]], mat(C.bark, { rough: 0.8 }), 10, 'trunk'); trunk.position.set(x, 0, z); batch.add(trunk);
  const planter = box(0.95, 0.06, 0.95, mat('#BFA48A', { rough: 0.8 }), { radius: 0.02 }); planter.position.set(x, 0.03, z); batch.add(planter);
  const lobes = [[0, 2.45, 0, 0.95, C.foliage], [-0.55, 2.2, 0.2, 0.7, C.foliageDark], [0.55, 2.25, -0.15, 0.72, C.foliage], [0.1, 2.85, -0.3, 0.62, C.foliage], [-0.2, 2.6, -0.5, 0.6, C.foliageDark]];
  for (const [dx, y, dz, r, c] of lobes) { const l = sphere(r * (0.95 + rnd() * 0.1), mat(c, { rough: 0.7 }), 14); l.position.set(x + dx, y, z + dz); batch.add(l); }
}

function buildCity() {
  scene.background = new THREE.Color('#BFE4FA');
  scene.fog = new THREE.Fog('#CBE8F8', 38, 90);
  lights.hemi.color.set('#DCEBFF'); lights.hemi.groundColor.set('#D1B49C'); lights.hemi.intensity = 1.45;
  asphaltTex ??= detailTexture({ base: '#ffffff', patch: '#f4f5f9', patch2: '#d9dce6', fleck: '#cdd1de', seed: 3 });
  pavingTex ??= detailTexture({ base: '#ffffff', patch: '#f7f1ea', patch2: '#efe6dc', fleck: '#e8ddd0', seed: 5, lines: { cols: 2, rows: 2, color: 'rgba(150,115,85,0.45)', width: 2 } });
  const batch = createBatcher();
  const rnd = seeded(42);
  levelRoot.add(groundPlane(10, 96, 0, -30, C.asphalt, asphaltTex, 6));
  for (const side of [-1, 1]) {
    levelRoot.add(groundPlane(6.4, 110, side * 8.2, -36, C.sidewalk, pavingTex, 2.2, 0.012, 0.85));
    const curb = box(0.22, 0.12, 96, mat(C.curb, { rough: 0.7 }), { radius: 0.04 }); curb.position.set(side * 5.11, 0.06, -30); batch.add(curb);
    const gutter = box(0.1, 0.01, 96, mat('#474D63', { rough: 0.9 })); gutter.position.set(side * 4.94, 0.006, -30); batch.add(gutter);
    // Back lot behind the shops, so no sky shows between buildings.
    const lot = box(40, 2.6, 110, mat('#C98B6E', { rough: 0.8 })); lot.position.set(side * 35, 1.3, -30); batch.add(lot);
  }
  const paintM = mat(C.paint, { rough: 0.7 });
  for (let z = 6; z > -76; z -= 5) { if (z < -54 && z > -62) continue; const dash = box(0.24, 0.008, 2.2, paintM); dash.position.set(0, 0.005, z); dash.receiveShadow = true; batch.add(dash); }
  for (let i = -3; i <= 3; i++) { const s = box(0.72, 0.008, 2.6, paintM); s.position.set(i * 1.25, 0.006, -58); batch.add(s); }
  // Shops.
  let i = 0;
  for (const side of [-1, 1]) {
    for (let z = 4; z > -76; z -= 9) {
      const h = 3.6 + ((i * 37) % 5) * 0.45;
      shopFront(batch, side, z, h, i, (i * 7) % 3, rnd);
      i++;
    }
  }
  for (const side of [-1, 1]) for (let z = 0; z > -72; z -= 12) { lampPost(batch, side * 5.7, z); tree(batch, side * 7.6, z - 6, rnd); }
  // The street ends at a little park: grass, a rounded hedge across the road, and trees.
  levelRoot.add(groundPlane(60, 30, 0, -93, '#8CCB5A', asphaltTex, 6, 0.004, 0.9));
  const kerb = box(28, 0.16, 0.4, mat(C.curb, { rough: 0.7 }), { radius: 0.06 }); kerb.position.set(0, 0.08, -78.2); batch.add(kerb);
  for (let x = -12; x <= 12; x += 3) { const hedge = box(3.1, 1.1, 1.3, mat(x % 2 ? C.foliage : C.foliageDark, { rough: 0.75 }), { radius: 0.5 }); hedge.position.set(x, 0.55, -79.5); batch.add(hedge); }
  for (const x of [-9, -3, 3, 9]) tree(batch, x, -84 - (x % 2), rnd);
  batch.build(levelRoot);
  // Traffic cones (pickable, so not batched).
  [[-2.5, -14], [2.8, -26], [-1.2, -40], [3.2, -47]].forEach(([x, z], k) => addObstacle(`cone-${k + 1}`, 'traffic cone', 'cone', makeCone(), 0.8, 0.95, 0.8, x, z, { base: true }));
  [[1.5, -8, 1.6], [-2.8, -33, 1.3], [1.2, -52, 1.9]].forEach(([x, z, r], k) => {
    const p = makePuddle(r, 11 + k);
    p.position.set(x, 0, z);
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

// ------------------------------------------------------------------------------------------
// Mars Base
// ------------------------------------------------------------------------------------------
function marsGround() {
  const geo = new THREE.PlaneGeometry(60, 110, 60, 110);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const base = new THREE.Color(C.dust), warm = new THREE.Color(C.dustWarm), cool = new THREE.Color(C.dustCool), c = new THREE.Color();
  const rnd = seeded(9);
  const blobs = [...Array.from({ length: 26 }, () => ({ x: (rnd() - 0.5) * 50, z: 8 - rnd() * 100, r: 3 + rnd() * 4, warm: rnd() > 0.45 })), ...Array.from({ length: 70 }, () => ({ x: (rnd() - 0.5) * 50, z: 8 - rnd() * 100, r: 0.8 + rnd() * 1.4, warm: rnd() > 0.5 }))];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i) - 30;
    c.copy(base);
    for (const b of blobs) { const d = Math.hypot(x - b.x, z - b.z); if (d < b.r) c.lerp(b.warm ? warm : cool, (1 - d / b.r) * 0.6); }
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  dustTex ??= detailTexture({ base: '#ffffff', patch: '#f6eee8', patch2: '#ebe0d8', fleck: '#d9c6b8', seed: 13 });
  const t = dustTex.clone(); t.needsUpdate = true; t.repeat.set(10, 18);
  const m = new THREE.Mesh(geo, mat('#ffffff', { rough: 0.95, vertexColors: true, map: t }));
  m.position.set(0, -0.001, -30); m.receiveShadow = true;
  return m;
}

function domeOutpost(batch, cx, cz) {
  const shellM = mat(C.domeShell, { rough: 0.42 });
  const plinth = cylinder(1.5, 1.55, 0.22, mat(C.skirt, { rough: 0.6 }), 28); plinth.position.set(cx, 0.11, cz); batch.add(plinth);
  const pts = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI / 2; pts.push([Math.cos(a) * 1.4, 0.22 + Math.sin(a) * 1.6]); }
  pts.push([0, 1.82]);
  const shell = lathe(pts, shellM, 28, 'dome'); shell.position.set(cx, 0, cz); batch.add(shell);
  const collar = cylinder(0.62, 0.78, 0.22, mat(C.collar, { rough: 0.45 }), 24); collar.position.set(cx, 1.72, cz); batch.add(collar);
  const ring = cylinder(1.42, 1.42, 0.12, mat(C.collar, { rough: 0.45 }), 28); ring.position.set(cx, 0.4, cz); batch.add(ring);
  // Door facing toward +x/+z (the route), portholes, mast and dish.
  const dir = new THREE.Vector3(0.6, 0, 1).normalize();
  const door = new THREE.Group();
  const frame = box(1.25, 1.55, 0.42, mat(C.collar, { rough: 0.45 }), { radius: 0.3 }); frame.position.set(0, 0.98, 0); door.add(frame);
  const tunnel = box(0.92, 1.22, 0.44, mat('#8A4A2C', { rough: 0.6 }), { radius: 0.26 }); tunnel.position.set(0, 0.9, 0.005); door.add(tunnel);
  const panel = box(0.74, 1.04, 0.47, mat(C.door, { rough: 0.4, emissive: '#FFC660', emissiveIntensity: 0.8 }), { radius: 0.2 }); panel.position.set(0, 0.86, 0.0); door.add(panel);
  for (const sx of [-0.75, 0.75]) { const post = cylinder(0.04, 0.04, 0.55, mat(C.pack, { rough: 0.45 }), 8); post.position.set(sx, 0.3, 0.75); door.add(post); const rail = cylinder(0.035, 0.035, 0.6, mat(C.pack, { rough: 0.45 }), 8); rail.rotation.x = Math.PI / 2; rail.position.set(sx, 0.56, 0.48); door.add(rail); }
  const landing = box(1.6, 0.12, 0.8, mat(C.walkway, { rough: 0.6 }), { radius: 0.05 }); landing.position.set(0, 0.06, 0.55); door.add(landing);
  door.position.set(cx + dir.x * 1.32, 0, cz + dir.z * 1.32); door.rotation.y = Math.atan2(dir.x, dir.z); batch.add(door);
  for (const a of [-0.2, 1.75]) {
    const pd = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const facing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), pd);
    const port = cylinder(0.3, 0.3, 0.1, mat(C.skirt, { rough: 0.5 }), 18); port.quaternion.copy(facing);
    port.position.set(cx + pd.x * 1.18, 1.05, cz + pd.z * 1.18); batch.add(port);
    const glass = sphere(0.23, mat(C.porthole, { rough: 0.15, emissive: '#5FB4FF', emissiveIntensity: 0.45 }), 14); glass.scale.set(1, 0.45, 1); glass.quaternion.copy(facing);
    glass.position.set(cx + pd.x * 1.23, 1.05, cz + pd.z * 1.23); batch.add(glass);
  }
  const metal = mat('#9AA3B5', { metal: 0.25, rough: 0.4 });
  const mast = cylinder(0.07, 0.09, 0.75, metal, 10); mast.position.set(cx, 2.18, cz); batch.add(mast);
  const hub = sphere(0.12, metal, 10); hub.position.set(cx, 2.56, cz); batch.add(hub);
  const dish = lathe([[0, 0], [0.3, 0.04], [0.58, 0.2], [0.55, 0.22], [0.28, 0.08], [0, 0.05]], mat('#E6E8EF', { rough: 0.3 }), 24, 'dish2');
  const dishG = new THREE.Group(); dishG.add(dish);
  const rod = cylinder(0.025, 0.025, 0.5, metal, 6); rod.position.y = 0.3; dishG.add(rod);
  const recv = sphere(0.07, mat(C.collar), 8); recv.position.y = 0.56; dishG.add(recv);
  dishG.position.set(cx, 2.6, cz); dishG.rotation.set(0.55, 0.4, -0.3); batch.add(dishG);
  const apron = box(1.15, 0.04, 0.6, mat(C.walkway, { rough: 0.6 }), { radius: 0.02 }); apron.position.set(cx + dir.x * 2.05, 0.02, cz + dir.z * 2.05); apron.rotation.y = Math.atan2(dir.x, dir.z); batch.add(apron);
  const inlay = box(1.16, 0.045, 0.08, mat('#F2B13A', { rough: 0.5, emissive: '#F2B13A', emissiveIntensity: 0.2 })); inlay.position.copy(apron.position); inlay.rotation.y = Math.atan2(dir.x, dir.z); batch.add(inlay);
}

function deck(batch, x, z) {
  const slab = box(4, 0.28, 6, mat('#D9DCE3', { rough: 0.5 }), { radius: 0.1 }); slab.position.set(x, 2.6, z); batch.add(slab);
  for (const dx of [-1.6, 1.6]) for (const dz of [-2.5, 2.5]) { const post = cylinder(0.25, 0.25, 2.5, mat('#8B93A7', { rough: 0.5, metal: 0.2 }), 12); post.position.set(x + dx, 1.25, z + dz); batch.add(post); }
  for (const dx of [-1.95, 1.95]) { const rail = box(0.12, 0.12, 6, mat(C.pack, { rough: 0.45 }), { radius: 0.05 }); rail.position.set(x + dx, 3.15, z); batch.add(rail); for (const dz of [-2.6, 0, 2.6]) { const r = cylinder(0.04, 0.04, 0.4, mat(C.pack), 6); r.position.set(x + dx, 2.95, z + dz); batch.add(r); } }
}

function buildMars() {
  scene.background = new THREE.Color('#F2B48E');
  scene.fog = new THREE.Fog('#F5B28C', 36, 85);
  lights.hemi.color.set('#DCE1FA'); lights.hemi.groundColor.set('#DB936F'); lights.hemi.intensity = 1.75;
  const batch = createBatcher();
  levelRoot.add(marsGround());
  // Canyon walls: wide at the start, a narrow gap from z=-24 to -40 where the crate sits.
  const rockM = rockMaterial();
  let seed = 100;
  for (const side of [-1, 1]) {
    for (let z = 2; z > -70; z -= 4) {
      const narrow = z <= -24 && z >= -40;
      const x = side * (narrow ? 1.7 : 7.5 + Math.sin(z) * 0.8);
      const w = narrow ? 2.4 : 3.5;
      const h = narrow ? 3.4 : 4 + (Math.abs(z) % 3);
      const geo = makeRockGeometry(w, h, 4, seed++, -side);
      const mesh = new THREE.Mesh(geo, rockM); mesh.castShadow = true; mesh.receiveShadow = true;
      addObstacle(`wall-${side > 0 ? 'r' : 'l'}${-z}`, 'rock wall', 'wall', mesh, w, h, 4, x + side * (w / 2 - 0.2), z, { batch, pickable: false });
    }
  }
  // Pebbles (instanced), kept off the lane and the exit approach.
  const rnd = seeded(77);
  const pebGeo = cached('pebble', () => new THREE.DodecahedronGeometry(1, 0));
  const peb = new THREE.InstancedMesh(pebGeo, mat(C.rockFace, { rough: 0.9, flat: true }), 140);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  let n = 0;
  for (let k = 0; k < 400 && n < 140; k++) {
    const x = (rnd() - 0.5) * 44, z = 8 - rnd() * 78;
    if (Math.abs(x) < 3.2 && z < -18 && z > -46) continue;
    if (Math.hypot(x, z + 64) < 4) continue;
    const s = 0.08 + rnd() * 0.14;
    e.set(rnd() * 3, rnd() * 3, rnd() * 3); q.setFromEuler(e);
    m4.compose(new THREE.Vector3(x, s * 0.4, z), q, new THREE.Vector3(s * (1 + rnd()), s * 0.7, s * (1 + rnd())));
    peb.setMatrixAt(n++, m4);
  }
  peb.count = n; peb.receiveShadow = true;
  levelRoot.add(peb);
  // Supply crate (the jump challenge) and the fuel barrel.
  addObstacle('crate-1', 'supply crate', 'crate', makeCrate(), 1.8, CONFIG.crateHeight, 1.8, 0, -32);
  addObstacle('barrel-1', 'fuel barrel', 'barrel', makeBarrel(), 0.9, 1.0, 0.9, -3.6, -21);
  domeOutpost(batch, -4.7, -60);
  deck(batch, 13.9, -8); deck(batch, 13.9, -50);
  batch.build(levelRoot);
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
  lights.follow(cam.focus);
  hud.set(LEVELS[id].name, state.health);
  gw && gw.event('level_start', { label: LEVELS[id].name });
}

// ------------------------------------------------------------------------------------------
// Simulation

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
  // Walk cycle: legs swing, arms swing opposite (about 20 degrees).
  const swing = moving ? Math.sin(now * 13) : 0;
  let li = 0, ai = 0;
  for (const c of heroMesh.children) {
    if (c.name === 'leg') c.rotation.x = swing * 0.55 * (li++ ? -1 : 1);
    else if (c.name === 'arm') c.rotation.x = swing * 0.35 * (ai++ ? 1 : -1);
  }
  for (const z of zombies) {
    let k = 0;
    for (const c of z.mesh.children) if (c.name === 'leg') c.rotation.x = Math.sin(z.phase) * (z.big ? 0.3 : 0.5) * (k++ ? -1 : 1);
  }
  if (pad) pad.emitter.emissiveIntensity = 0.95 + (Math.sin(now * Math.PI * 1.4) * 0.5 + 0.5) * 0.3;
  for (const o of ticking) o.userData.tick(now);
  highlighter.update(dt);
  cam.update(dt, state.pos);
  lights.follow(cam.focus);
  renderer.render(scene, camera);
  globalThis.__gwStats = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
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
