// Game Workshop art kit: original, toy-like building blocks for any game. Games may import it as
// './gw-art.js'. Everything is made from simple shapes in code (no files), sized in metres, with
// the origin at ground level and the front facing -z unless noted. Colours are options, so the
// same blocks make a spooky street, a candy village, a jungle or a moon base.
//
// Use createBatcher (gw-kit.js) for repeated scenery (buildings, trees, rocks, lamps): one draw
// call per material. Keep pickable or animated things (characters, crates, pickups) separate.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createRenderer, addLights, mat, box, sphere, ellipsoid, cylinder, capsule, lathe, roundedBoxGeometry, mergeStatic, outline, seeded, cached, detailTexture, PALETTE } from './gw-kit.js';

const navyMat = mat(PALETTE.navy, { rough: 0.5 });
navyMat.userData.noOutline = true;
const whiteMat = mat('#FFF8EC', { rough: 0.35 });
const glintMat = mat('#FFFFFF', { rough: 0.2, emissive: '#FFFFFF', emissiveIntensity: 0.3 });
glintMat.userData.noOutline = true;

function pivot(name, x, y, z) { const g = new THREE.Group(); g.name = name; g.position.set(x, y, z); return g; }
function noShadow(m) { m.castShadow = false; return m; }

// ---------------------------------------------------------------------------------------------
// Looks: lighting + sky presets that stay bright and readable (even "night" is a storybook blue,
// never black). createWorld() sets up renderer, scene, camera, lights and sky in one call.
// ---------------------------------------------------------------------------------------------
export const LOOKS = {
  day: { background: '#9FD8FF', skyTop: '#62B6FF', skyBottom: '#D9F1FF', fog: ['#CDEAFF', 45, 120], sky: '#DCEBFF', ground: '#D1B49C', sun: '#FFE3BC', sunIntensity: 2.2, hemiIntensity: 1.45, exposure: 1.05 },
  sunset: { background: '#FFB896', skyTop: '#8F7BE0', skyBottom: '#FFC38F', fog: ['#FFCBA8', 40, 110], sky: '#FFE0C8', ground: '#9A78B8', sun: '#FFB277', sunIntensity: 2.1, hemiIntensity: 1.35, exposure: 1.05 },
  night: { background: '#2E3478', skyTop: '#1E2560', skyBottom: '#4B4FA6', fog: ['#3B4192', 32, 95], sky: '#A3B0FF', ground: '#5A4A8C', sun: '#C9D6FF', sunIntensity: 1.55, hemiIntensity: 1.75, exposure: 1.15, stars: 500 },
  spooky: { background: '#3A2F6E', skyTop: '#241C52', skyBottom: '#6C4FA0', fog: ['#4D3F8A', 28, 85], sky: '#B7A8FF', ground: '#4E3E6E', sun: '#D6F5C8', sunIntensity: 1.6, hemiIntensity: 1.7, exposure: 1.12, stars: 250 },
  space: { background: '#0E1438', skyTop: '#0B1030', skyBottom: '#2A2468', fog: null, sky: '#BAC6FF', ground: '#3B2E66', sun: '#FFF1D6', sunIntensity: 2.4, hemiIntensity: 1.25, exposure: 1.05, stars: 1200 },
  underwater: { background: '#2E9BC4', skyTop: '#1F6FA8', skyBottom: '#5CD0E8', fog: ['#3FB0D0', 18, 70], sky: '#A6EDFF', ground: '#2C6E8F', sun: '#D8FBFF', sunIntensity: 1.8, hemiIntensity: 1.55, exposure: 1.08 },
  snow: { background: '#CFE7FF', skyTop: '#8CC4FF', skyBottom: '#EEF7FF', fog: ['#E6F2FF', 40, 110], sky: '#F0F7FF', ground: '#B9C7E0', sun: '#FFF2DC', sunIntensity: 1.9, hemiIntensity: 1.6, exposure: 1.0 },
  desert: { background: '#F6C88E', skyTop: '#E58A5C', skyBottom: '#FFD9A8', fog: ['#F2BE8C', 40, 115], sky: '#DCE1FA', ground: '#DB936F', sun: '#FFE0B0', sunIntensity: 2.3, hemiIntensity: 1.6, exposure: 1.05 },
  candy: { background: '#FFD6EC', skyTop: '#B9A4FF', skyBottom: '#FFE3F1', fog: ['#FFE0F0', 45, 120], sky: '#FFF0FA', ground: '#C99BE0', sun: '#FFF0D8', sunIntensity: 2.0, hemiIntensity: 1.6, exposure: 1.02 },
};

// Gradient sky sphere with optional stars; it stays centred on the camera. sky.userData.setColors
// (top, bottom, stars) recolours it (createWorld's setLook uses this).
export function skyDome(scene, { top = '#62B6FF', bottom = '#D9F1FF', radius = 150, stars = 0, seed = 5 } = {}) {
  const geo = new THREE.SphereGeometry(radius, 32, 16);
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
  const dome = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  dome.onBeforeRender = (_r, _s, cam) => { dome.position.copy(cam.position); dome.updateMatrixWorld(); };
  scene.add(dome);
  const MAX_STARS = 1500;
  const rnd = seeded(seed);
  const pos = new Float32Array(MAX_STARS * 3);
  for (let i = 0; i < MAX_STARS; i++) {
    const th = rnd() * Math.PI * 2, r = radius * 0.92;
    const y = rnd() * 0.95 + 0.05; const s = Math.sqrt(1 - y * y);
    pos.set([Math.cos(th) * s * r, y * r, Math.sin(th) * s * r], i * 3);
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#FFFFFF', size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.9, depthWrite: false }));
  pts.renderOrder = -9; pts.frustumCulled = false;
  dome.add(pts);
  dome.userData.setColors = (topC, bottomC, starCount = 0) => {
    const col = geo.attributes.color, a = new THREE.Color(bottomC), b = new THREE.Color(topC), c = new THREE.Color();
    for (let i = 0; i < geo.attributes.position.count; i++) {
      const t = Math.min(1, Math.max(0, geo.attributes.position.getY(i) / radius * 1.6 + 0.25));
      c.copy(a).lerp(b, t); col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    sg.setDrawRange(0, Math.min(MAX_STARS, starCount));
    pts.visible = starCount > 0;
  };
  dome.userData.setColors(top, bottom, stars);
  return dome;
}

// One call for the usual setup: { renderer, scene, camera, canvas, lights, sky, look, setLook }.
// look: a LOOKS name or your own object with the same fields. setLook(name) switches the whole
// mood later (e.g. a night level after a day level).
export function createWorld({ look = 'day', fov = 40, sky = true, shadowSize = 18 } = {}) {
  const L = resolveLook(look);
  const w = createRenderer({ background: L.background, fog: L.fog ? { color: L.fog[0], near: L.fog[1], far: L.fog[2] } : null, fov });
  const lights = addLights(w.scene, { sky: L.sky, ground: L.ground, sun: L.sun, sunIntensity: L.sunIntensity, hemiIntensity: L.hemiIntensity, size: shadowSize });
  const dome = sky ? skyDome(w.scene, { top: L.skyTop, bottom: L.skyBottom, stars: L.stars ?? 0 }) : null;
  const world = { ...w, lights, sky: dome, look: L };
  world.setLook = (next) => {
    const N = resolveLook(next);
    world.look = N;
    w.scene.background = new THREE.Color(N.background);
    w.scene.fog = N.fog ? new THREE.Fog(N.fog[0], N.fog[1], N.fog[2]) : null;
    w.renderer.toneMappingExposure = N.exposure ?? 1.05;
    lights.hemi.color.set(N.sky); lights.hemi.groundColor.set(N.ground); lights.hemi.intensity = N.hemiIntensity;
    lights.sun.color.set(N.sun); lights.sun.intensity = N.sunIntensity;
    dome?.userData.setColors(N.skyTop, N.skyBottom, N.stars ?? 0);
  };
  world.setLook(L);
  return world;
}

function resolveLook(look) { return typeof look === 'string' ? (LOOKS[look] ?? LOOKS.day) : { ...LOOKS.day, ...look }; }

// ---------------------------------------------------------------------------------------------
// Ground
// ---------------------------------------------------------------------------------------------
const SURFACES = {
  grass: { color: '#8CCB5A', base: '#ffffff', patch: '#e9f6dc', patch2: '#d7ecc6', fleck: '#c4e0ac', tile: 6 },
  paving: { color: '#E3C7A9', base: '#ffffff', patch: '#f4efe8', patch2: '#ebe3d8', fleck: '#dcd2c4', tile: 2.2, lines: { color: 'rgba(150,120,95,0.55)', cols: 2, rows: 2, width: 2 } },
  asphalt: { color: '#565D76', base: '#ffffff', patch: '#eef0f5', patch2: '#dfe2ea', fleck: '#d0d4e0', tile: 5 },
  sand: { color: '#F2D39B', base: '#ffffff', patch: '#fbf1de', patch2: '#f1e2c6', fleck: '#e7d3ad', tile: 5 },
  dirt: { color: '#B98A5E', base: '#ffffff', patch: '#f3e8dc', patch2: '#e6d6c4', fleck: '#d8c4ad', tile: 5 },
  snow: { color: '#F3F8FF', base: '#ffffff', patch: '#eef4fd', patch2: '#e2ebf8', fleck: '#d9e4f5', tile: 6 },
  mars: { color: '#D7794B', base: '#ffffff', patch: '#f7e6dc', patch2: '#ecd2c4', fleck: '#e3c2b0', tile: 6 },
  moon: { color: '#CFCBD8', base: '#ffffff', patch: '#f1f0f5', patch2: '#e1dfea', fleck: '#d1cfdc', tile: 6 },
  seabed: { color: '#E8D2A0', base: '#ffffff', patch: '#f7efdc', patch2: '#ecdfc0', fleck: '#e0cfa8', tile: 5 },
  candy: { color: '#FFB3D9', base: '#ffffff', patch: '#fff0f8', patch2: '#ffe0f0', fleck: '#ffd0ea', tile: 4 },
  water: { color: '#4FB6E8', base: '#ffffff', patch: '#e6f6ff', patch2: '#d4eefc', fleck: '#ffffff', tile: 6 },
};

// A flat ground rectangle at height y (default 0), centred at (x, z), with a soft seamless texture.
export function groundPlane({ w = 40, d = 80, x = 0, z = 0, y = 0, surface = 'grass', color = null, tile = null } = {}) {
  const S = SURFACES[surface] ?? SURFACES.grass;
  const tex = cached(`tex-${surface}`, () => { const t = detailTexture({ base: S.base, patch: S.patch, patch2: S.patch2, fleck: S.fleck, seed: surface.length * 7, lines: S.lines ?? null }); t.userData = { shared: true }; return t; });
  const map = tex.clone(); map.needsUpdate = true;
  map.repeat.set(w / (tile ?? S.tile), d / (tile ?? S.tile));
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(color ?? S.color, { rough: surface === 'water' ? 0.25 : 0.9, map }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true;
  return m;
}

// A road strip along z with kerbs and dashed centre paint. Returns a group (batch it).
export function makeRoad({ length = 60, width = 7, color = '#565D76', paint = '#F5EAD3', kerb = '#F3DBC0' } = {}) {
  const g = new THREE.Group();
  g.add(groundPlane({ w: width, d: length, y: 0.005, surface: 'asphalt', color }));
  for (const s of [-1, 1]) { const k = box(0.35, 0.16, length, mat(kerb, { rough: 0.7 }), { radius: 0.05 }); k.position.set(s * (width / 2 + 0.17), 0.08, 0); g.add(k); }
  const dashM = mat(paint, { rough: 0.6 });
  for (let z = -length / 2 + 1.5; z < length / 2 - 1; z += 4) { const dash = box(0.22, 0.02, 1.8, dashM); dash.position.set(0, 0.015, z); dash.castShadow = false; g.add(dash); }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Characters. makeCharacter returns a group (origin at the feet, facing -z) with:
//   userData.animate(t, moving, dt)  swing limbs and bob; call each frame from render()
//   userData.height, userData.radius  for collision and listObjects()
// Kinds: 'kid' (hero), 'monster' (silly zombies, goblins, aliens: googly eyes, reaching arms),
// 'robot', 'animal' (ears: 'cat' | 'bear' | 'bunny' | 'dog'), 'blob' (bouncy slime).
// Colours: body, skin, accent, hat. size scales everything (1 = about 1.6 m for a kid).
// ---------------------------------------------------------------------------------------------
export function makeCharacter({ kind = 'kid', size = 1, body = null, skin = null, accent = null, hat = null, hair = '#593928', ears = 'bear', helmet = false, eyes = null, outlineWidth = 0.022 } = {}) {
  const root = new THREE.Group();
  const g = new THREE.Group(); // animated inside; the game moves and turns root
  const build = { kid: buildKid, monster: buildMonster, robot: buildRobot, animal: buildAnimal, blob: buildBlob }[kind] ?? buildKid;
  const info = build(g, { body, skin, accent, hat, hair, ears, helmet, eyes });
  // Plain-coloured parts merge into one vertex-coloured mesh: body + one per limb (few draw calls).
  mergeStatic(g, ['leg', 'arm'], { vertexColors: true });
  for (const limb of g.children) if (limb.name === 'leg' || limb.name === 'arm') mergeStatic(limb, [], { vertexColors: true });
  outline(g, { thickness: outlineWidth });
  root.add(g);
  root.scale.setScalar(size);
  const legs = g.children.filter((c) => c.name === 'leg');
  const arms = g.children.filter((c) => c.name === 'arm');
  const rest = arms.map((a) => a.rotation.x);
  let phase = 0;
  root.userData.height = info.height * size;
  root.userData.radius = info.radius * size;
  root.userData.animate = (t, moving = 0, dt = 1 / 60) => {
    const m = Math.min(1, Math.max(0, +moving));
    phase += dt * (info.stepRate ?? 9) * (0.4 + m);
    const sw = Math.sin(phase) * 0.65 * m;
    legs.forEach((l, i) => { l.rotation.x = i % 2 ? sw : -sw; });
    arms.forEach((a, i) => { a.rotation.x = rest[i] + (info.reach ? Math.sin(t * 3 + i) * 0.12 : (i % 2 ? -sw : sw) * 0.8); });
    if (info.squash) { const k = Math.sin(t * 6) * 0.07 * (0.5 + m); g.scale.set(1 + k, 1 - k, 1 + k); }
    else g.position.y = Math.abs(Math.sin(phase)) * 0.05 * m;
  };
  return root;
}

function addEyes(g, { x = 0.11, y, z, size = 0.07, style = 'friendly', uneven = false }) {
  if (style === 'googly') {
    [[-1, uneven ? 1.08 : 1], [1, uneven ? 0.9 : 1]].forEach(([s, k]) => {
      const e = sphere(size * k, whiteMat, 14); e.position.set(s * x, y, z); g.add(e);
      const p = sphere(size * 0.42 * k, navyMat, 10); p.position.set(s * x + s * size * 0.15, y - size * 0.05, z - size * 0.85 * k); g.add(p);
    });
  } else {
    for (const s of [-1, 1]) {
      const e = ellipsoid(size, size * 1.55, size * 0.7, navyMat); e.position.set(s * x, y, z); g.add(e);
      const glint = sphere(size * 0.18, glintMat, 8); glint.position.set(s * x - size * 0.15, y + size * 0.3, z - size * 0.3); g.add(glint);
    }
  }
}

function smile(g, y, z, w = 0.06) {
  const m = new THREE.Mesh(cached(`smile${w}`, () => new THREE.TorusGeometry(w, w * 0.25, 6, 12, Math.PI)), navyMat);
  m.position.set(0, y, z); m.rotation.z = Math.PI; g.add(m);
}

function buildKid(g, o) {
  const shirt = mat(o.body ?? (o.helmet ? '#F4EFE7' : '#2869E8'), { rough: 0.5 });
  const skin = mat(o.skin ?? '#F5BB8D', { rough: 0.6 });
  const acc = mat(o.accent ?? '#E94938', { rough: 0.32 });
  const pants = mat(o.helmet ? (o.body ?? '#F4EFE7') : '#2B3F86', { rough: 0.55 });
  const sole = mat('#F4E9DC', { rough: 0.6 });
  for (const s of [-1, 1]) {
    const leg = pivot('leg', s * 0.13, 0.42, 0);
    const shin = capsule(0.085, 0.2, pants); shin.position.y = -0.17; leg.add(shin);
    const shoe = box(0.25, 0.19, 0.38, acc, { radius: 0.08 }); shoe.position.set(0, -0.33, -0.05); leg.add(shoe);
    const so = box(0.255, 0.06, 0.385, sole, { radius: 0.025 }); so.position.set(0, -0.40, -0.05); leg.add(so);
    g.add(leg);
  }
  const torso = box(0.56, 0.58, 0.4, shirt, { radius: 0.17 }); torso.position.y = 0.76; g.add(torso);
  for (const s of [-1, 1]) {
    const arm = pivot('arm', s * 0.33, 0.98, 0);
    const sleeve = capsule(0.085, 0.22, shirt); sleeve.position.y = -0.17; arm.add(sleeve);
    const hand = sphere(0.12, o.helmet ? mat('#D8D2C8', { rough: 0.5 }) : skin, 12); hand.position.y = -0.37; arm.add(hand);
    arm.rotation.z = s * 0.16;
    g.add(arm);
  }
  if (o.helmet) {
    const shell = ellipsoid(0.68, 0.64, 0.66, mat(o.body ?? '#F4EFE7', { rough: 0.25 })); shell.position.y = 1.29; g.add(shell);
    const visor = ellipsoid(0.48, 0.34, 0.2, mat('#19345D', { rough: 0.15, metal: 0.2 })); visor.position.set(0, 1.27, -0.25); g.add(visor);
    const glint = ellipsoid(0.12, 0.06, 0.04, mat('#83CEF1', { emissive: '#83CEF1', emissiveIntensity: 0.4 })); glint.position.set(-0.11, 1.33, -0.34); g.add(glint);
    const pack = box(0.44, 0.43, 0.22, acc, { radius: 0.08 }); pack.position.set(0, 0.82, 0.3); g.add(pack);
  } else {
    const head = ellipsoid(0.58, 0.53, 0.54, skin); head.position.y = 1.27; g.add(head);
    const hairM = mat(o.hair, { rough: 0.7 });
    const hairCap = ellipsoid(0.6, 0.36, 0.5, hairM); hairCap.position.set(0, 1.36, 0.06); g.add(hairCap);
    if ((o.hat ?? 'cap') === 'cap') {
      const cap = ellipsoid(0.62, 0.36, 0.6, acc); cap.position.set(0, 1.45, 0.01); g.add(cap);
      const brim = box(0.4, 0.05, 0.2, acc, { radius: 0.02 }); brim.position.set(0, 1.42, -0.32); g.add(brim);
    } else if (o.hat === 'bow') {
      for (const s of [-1, 1]) { const b = ellipsoid(0.16, 0.12, 0.08, acc); b.position.set(s * 0.1 + 0.12, 1.55, 0.02); b.rotation.z = s * 0.5; g.add(b); }
    }
    addEyes(g, { x: 0.11, y: 1.26, z: -0.25, size: 0.07 });
    for (const s of [-1, 1]) { const ear = ellipsoid(0.08, 0.12, 0.06, skin); ear.position.set(s * 0.29, 1.25, 0); g.add(ear); }
    smile(g, 1.17, -0.265);
  }
  return { height: 1.6, radius: 0.4 };
}

function buildMonster(g, o) {
  const skin = mat(o.skin ?? '#A9D94A', { rough: 0.38 });
  const cloth = mat(o.body ?? '#7851B0', { rough: 0.6 });
  const mouthM = mat('#322039', { rough: 0.6 }); mouthM.userData.noOutline = true;
  const legH = 0.34;
  for (const side of [-1, 1]) {
    const leg = pivot('leg', side * 0.12, legH + 0.06, 0);
    const shin = capsule(0.08, legH * 0.55, cloth); shin.position.y = -legH * 0.45; leg.add(shin);
    const shoe = box(0.19, 0.14, 0.27, navyMat, { radius: 0.05 }); shoe.position.set(0, -legH + 0.02, -0.05); leg.add(shoe);
    g.add(leg);
  }
  const body = ellipsoid(0.49, 0.58, 0.38, cloth); body.position.set(0, legH + 0.29, -0.04); body.rotation.x = 0.2; g.add(body);
  const headY = 1.17, hw = 0.69, hh = 0.59, hd = 0.62;
  const head = ellipsoid(hw, hh, hd, skin); head.position.set(0, headY, -0.06); g.add(head);
  addEyes(g, { x: hw * 0.2, y: headY + hh * 0.12, z: -hd * 0.42 - 0.06, size: 0.075, style: o.eyes ?? 'googly', uneven: true });
  const mouth = ellipsoid(0.23, 0.08, 0.06, mouthM); mouth.position.set(0, headY - hh * 0.2, -hd * 0.46 - 0.05); g.add(mouth);
  const tooth = box(0.05, 0.045, 0.03, whiteMat, { radius: 0.01 }); tooth.position.set(0.04, headY - hh * 0.17, -hd * 0.48 - 0.06); g.add(tooth);
  if ((o.hat ?? 'tuft') === 'tuft') { const tuft = capsule(0.03, 0.06, mat(o.accent ?? '#6E9B2E', { rough: 0.6 })); tuft.position.set(0.05, headY + hh * 0.5, 0); tuft.rotation.z = -0.3; g.add(tuft); }
  else if (o.hat === 'horns') for (const s of [-1, 1]) { const h = cylinder(0.0, 0.06, 0.18, mat(o.accent ?? '#FFF0D6', { rough: 0.4 }), 10); h.position.set(s * 0.2, headY + hh * 0.45, -0.02); h.rotation.z = -s * 0.35; g.add(h); }
  else if (o.hat === 'antenna') for (const s of [-1, 1]) { const st = cylinder(0.015, 0.015, 0.25, skin, 6); st.position.set(s * 0.12, headY + hh * 0.55, 0); st.rotation.z = -s * 0.3; g.add(st); const ball = sphere(0.05, mat(o.accent ?? '#FFBE27', { emissive: o.accent ?? '#FFBE27', emissiveIntensity: 0.5 }), 10); ball.position.set(s * 0.16, headY + hh * 0.72, 0); g.add(ball); }
  for (const side of [-1, 1]) {
    const arm = pivot('arm', side * 0.27, legH + 0.45, -0.05);
    const upper = 0.2, fore = 0.2, r = 0.075;
    const sleeve = capsule(r, upper, cloth); sleeve.position.y = -upper / 2 - r * 0.3; arm.add(sleeve);
    const elbow = new THREE.Group(); elbow.position.y = -upper - r * 0.4; arm.add(elbow);
    const forearm = capsule(r * 0.92, fore, skin); forearm.position.y = -fore / 2 - r * 0.2; elbow.add(forearm);
    const hand = sphere(0.12, skin, 12); hand.position.y = -fore - r; elbow.add(hand);
    arm.rotation.x = -Math.PI / 2 + (side > 0 ? 0.55 : 0.35);
    arm.rotation.z = side * 0.3;
    elbow.rotation.x = -(side > 0 ? 0.55 : 0.75);
    g.add(arm);
  }
  return { height: 1.5, radius: 0.4, reach: true, stepRate: 6 };
}

function buildRobot(g, o) {
  const shell = mat(o.body ?? '#C9D3E6', { rough: 0.35, metal: 0.15 });
  const trim = mat(o.accent ?? '#FF8A3D', { rough: 0.4 });
  const screenColor = o.skin ?? '#5FF2FF';
  const screen = mat('#13213F', { rough: 0.2 });
  const glow = mat(screenColor, { emissive: screenColor, emissiveIntensity: 1.2 }); glow.userData.noOutline = true;
  for (const s of [-1, 1]) {
    const leg = pivot('leg', s * 0.15, 0.4, 0);
    const shin = box(0.16, 0.3, 0.18, shell, { radius: 0.06 }); shin.position.y = -0.17; leg.add(shin);
    const foot = box(0.24, 0.12, 0.32, trim, { radius: 0.05 }); foot.position.set(0, -0.34, -0.04); leg.add(foot);
    g.add(leg);
  }
  const torso = box(0.62, 0.55, 0.44, shell, { radius: 0.14 }); torso.position.y = 0.72; g.add(torso);
  const badge = cylinder(0.08, 0.08, 0.04, trim, 16); badge.rotation.x = Math.PI / 2; badge.position.set(0, 0.78, -0.23); g.add(badge);
  for (const s of [-1, 1]) {
    const arm = pivot('arm', s * 0.38, 0.92, 0);
    const a = capsule(0.07, 0.24, shell); a.position.y = -0.18; arm.add(a);
    const claw = sphere(0.1, trim, 12); claw.position.y = -0.38; arm.add(claw);
    arm.rotation.z = s * 0.12;
    g.add(arm);
  }
  const head = box(0.62, 0.46, 0.5, shell, { radius: 0.16 }); head.position.y = 1.27; g.add(head);
  const face = box(0.5, 0.3, 0.04, screen, { radius: 0.05 }); face.position.set(0, 1.27, -0.25); g.add(face);
  for (const s of [-1, 1]) { const e = box(0.09, 0.11, 0.02, glow, { radius: 0.03 }); e.position.set(s * 0.11, 1.29, -0.275); g.add(e); }
  const mouth = box(0.16, 0.035, 0.02, glow, { radius: 0.012 }); mouth.position.set(0, 1.19, -0.275); g.add(mouth);
  const stalk = cylinder(0.02, 0.02, 0.2, shell, 8); stalk.position.set(0, 1.6, 0); g.add(stalk);
  const bulb = sphere(0.07, mat(o.accent ?? '#FF8A3D', { emissive: o.accent ?? '#FF8A3D', emissiveIntensity: 0.8 }), 12); bulb.position.set(0, 1.72, 0); g.add(bulb);
  return { height: 1.75, radius: 0.42, stepRate: 7 };
}

function buildAnimal(g, o) {
  const fur = mat(o.body ?? '#E9A15B', { rough: 0.7 });
  const belly = mat(o.skin ?? '#FFF0D6', { rough: 0.7 });
  const acc = mat(o.accent ?? '#E94938', { rough: 0.4 });
  for (const s of [-1, 1]) {
    const leg = pivot('leg', s * 0.15, 0.32, 0);
    const l = capsule(0.11, 0.12, fur); l.position.y = -0.14; leg.add(l);
    const paw = ellipsoid(0.24, 0.12, 0.3, belly); paw.position.set(0, -0.27, -0.05); leg.add(paw);
    g.add(leg);
  }
  const body = ellipsoid(0.62, 0.66, 0.5, fur); body.position.y = 0.66; g.add(body);
  const tummy = ellipsoid(0.4, 0.44, 0.1, belly); tummy.position.set(0, 0.62, -0.21); g.add(tummy);
  const scarf = new THREE.Mesh(cached('scarf', () => new THREE.TorusGeometry(0.24, 0.06, 8, 20)), acc); scarf.rotation.x = Math.PI / 2; scarf.position.y = 0.95; g.add(scarf);
  for (const s of [-1, 1]) {
    const arm = pivot('arm', s * 0.3, 0.86, 0);
    const a = capsule(0.08, 0.18, fur); a.position.y = -0.15; arm.add(a);
    arm.rotation.z = s * 0.35;
    g.add(arm);
  }
  const head = ellipsoid(0.66, 0.58, 0.58, fur); head.position.y = 1.27; g.add(head);
  const snout = ellipsoid(0.3, 0.2, 0.2, belly); snout.position.set(0, 1.18, -0.27); g.add(snout);
  const nose = ellipsoid(0.09, 0.06, 0.05, navyMat); nose.position.set(0, 1.23, -0.37); g.add(nose);
  addEyes(g, { x: 0.13, y: 1.32, z: -0.26, size: 0.065 });
  const kind = o.ears ?? 'bear';
  for (const s of [-1, 1]) {
    let ear;
    if (kind === 'cat') { ear = cylinder(0, 0.12, 0.22, fur, 4); ear.position.set(s * 0.19, 1.58, 0); ear.rotation.z = -s * 0.25; }
    else if (kind === 'bunny') { ear = ellipsoid(0.12, 0.45, 0.08, fur); ear.position.set(s * 0.12, 1.72, 0.02); ear.rotation.z = -s * 0.15; }
    else if (kind === 'dog') { ear = ellipsoid(0.14, 0.32, 0.08, mat(o.accent ? '#8A5A35' : '#8A5A35', { rough: 0.7 })); ear.position.set(s * 0.33, 1.25, 0.02); ear.rotation.z = s * 0.25; }
    else { ear = sphere(0.1, fur, 12); ear.position.set(s * 0.24, 1.53, 0.02); }
    g.add(ear);
  }
  const tail = sphere(0.12, belly, 12); tail.position.set(0, 0.5, 0.27); g.add(tail);
  return { height: 1.65, radius: 0.4, stepRate: 10 };
}

function buildBlob(g, o) {
  const c = o.body ?? '#A46BFF';
  const goo = mat(c, { rough: 0.25 });
  const body = lathe([[0, 0], [0.5, 0.02], [0.6, 0.22], [0.52, 0.6], [0.3, 0.86], [0, 0.94]], goo, 28, 'blobBody'); g.add(body);
  const shineM = mat('#FFFFFF', { rough: 0.2, transparent: true, opacity: 0.7 }); shineM.userData.noOutline = true;
  const shine = ellipsoid(0.16, 0.1, 0.06, shineM); shine.position.set(-0.22, 0.7, -0.38); shine.rotation.z = 0.5; g.add(shine);
  addEyes(g, { x: 0.15, y: 0.55, z: -0.46, size: 0.1, style: o.eyes ?? 'googly' });
  smile(g, 0.36, -0.5, 0.1);
  return { height: 0.94, radius: 0.6, squash: true };
}

// ---------------------------------------------------------------------------------------------
// Nature and street props (batch these when there are many)
// ---------------------------------------------------------------------------------------------
// kind: 'round' | 'pine' | 'palm' | 'bush' | 'mushroom' | 'candy'. About 3.5 m tall at scale 1.
export function makeTree({ kind = 'round', scale = 1, seed = 1, leaves = null, trunk = null } = {}) {
  const g = new THREE.Group();
  const rnd = seeded(seed);
  const bark = mat(trunk ?? '#936041', { rough: 0.8 });
  if (kind === 'pine') {
    const t = cylinder(0.14, 0.2, 0.9, bark, 8); t.position.y = 0.45; g.add(t);
    const m = mat(leaves ?? '#3F9A55', { rough: 0.75 });
    [[1.3, 1.5, 1.4], [1.05, 1.3, 2.2], [0.75, 1.1, 2.95]].forEach(([r, h, y]) => { const c = cylinder(0.04, r, h, m, 9); c.position.y = y; g.add(c); });
  } else if (kind === 'palm') {
    const m = mat(leaves ?? '#59B84A', { rough: 0.7 });
    for (let i = 0; i < 5; i++) { const seg = cylinder(0.15 - i * 0.012, 0.17 - i * 0.012, 0.65, bark, 8); seg.position.set(i * 0.06, 0.32 + i * 0.6, 0); seg.rotation.z = -0.06; g.add(seg); }
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const leaf = ellipsoid(1.6, 0.12, 0.5, m); leaf.position.set(0.3 + Math.cos(a) * 0.7, 3.05, Math.sin(a) * 0.7); leaf.rotation.set(0, -a, -0.35); g.add(leaf); }
    const nut = sphere(0.12, mat('#7A4E2D', { rough: 0.6 }), 8); nut.position.set(0.3, 2.85, 0.12); g.add(nut);
  } else if (kind === 'bush') {
    const m = mat(leaves ?? '#5FAF3E', { rough: 0.75 });
    for (let i = 0; i < 3; i++) { const b = sphere(0.45 + rnd() * 0.2, m, 14); b.position.set((i - 1) * 0.45, 0.4 + rnd() * 0.1, (rnd() - 0.5) * 0.3); g.add(b); }
  } else if (kind === 'mushroom') {
    const stem = cylinder(0.22, 0.3, 1.2, mat('#FFF1DC', { rough: 0.6 }), 14); stem.position.y = 0.6; g.add(stem);
    const cap = lathe([[0, 1.75], [0.7, 1.6], [1.05, 1.25], [1.0, 1.12], [0, 1.12]], mat(leaves ?? '#E94938', { rough: 0.45 }), 24, 'mushCap'); g.add(cap);
    for (let i = 0; i < 6; i++) { const a = rnd() * 6.28, r = 0.3 + rnd() * 0.5; const dot = ellipsoid(0.2, 0.08, 0.2, whiteMat, 10); dot.position.set(Math.cos(a) * r, 1.62 - r * 0.32, Math.sin(a) * r); dot.lookAt(dot.position.x * 2, 3.5, dot.position.z * 2); g.add(dot); }
  } else if (kind === 'candy') {
    const stick = cylinder(0.08, 0.08, 1.8, whiteMat, 10); stick.position.y = 0.9; g.add(stick);
    const pop = cylinder(0.75, 0.75, 0.25, mat(leaves ?? '#FF6FB5', { rough: 0.3 }), 28); pop.rotation.x = Math.PI / 2; pop.position.y = 2.3; g.add(pop);
    const swirl = new THREE.Mesh(cached('swirl', () => new THREE.TorusGeometry(0.42, 0.09, 8, 28)), whiteMat); swirl.position.set(0, 2.3, -0.13); g.add(swirl);
  } else {
    const t = cylinder(0.14, 0.2, 1.4, bark, 8); t.position.y = 0.7; g.add(t);
    const m = mat(leaves ?? '#7CBF38', { rough: 0.75 });
    const m2 = mat(leaves ? leaves : '#4B8D33', { rough: 0.75 });
    const a = sphere(1.0, m, 16); a.position.set(0, 2.2, 0); g.add(a);
    const b = sphere(0.7, m2, 14); b.position.set(0.55 * (rnd() > 0.5 ? 1 : -1), 1.95, 0.25); g.add(b);
    const c = sphere(0.6, m, 14); c.position.set(-0.2, 2.85, -0.2); g.add(c);
  }
  g.scale.setScalar(scale);
  g.rotation.y = rnd() * Math.PI * 2;
  return g;
}

// A rounded, faceted boulder that exactly fills w x h x d (centred on x/z, sitting on y = 0).
export function makeRock({ w = 2, h = 1.4, d = 2, seed = 1, color = '#9AA3B5', lit = null, shade = null } = {}) {
  const geo = cached(`rock${w}|${h}|${d}|${seed}|${color}|${lit}|${shade}`, () => rockGeometry(w, h, d, seed, color, lit, shade));
  const m = new THREE.Mesh(geo, mat('#ffffff', { rough: 0.8, vertexColors: true }));
  m.position.y = h / 2; m.castShadow = m.receiveShadow = true;
  const g = new THREE.Group(); g.add(m);
  return g;
}

function rockGeometry(w, h, d, seed, color, lit, shade) {
  const rnd = seeded(seed);
  const ico = new THREE.IcosahedronGeometry(1, 1); ico.deleteAttribute('uv'); ico.deleteAttribute('normal');
  let geo = mergeVertices(ico);
  const pos = geo.attributes.position;
  const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.multiplyScalar(1 + 0.2 * Math.sin(v.x * 1.6 + ph[0]) * Math.sin(v.z * 1.4 + ph[1]) + 0.1 * Math.sin(v.y * 2.2 + ph[2]));
    if (v.y > 0) v.y *= 0.85 + 0.2 * (0.5 + 0.5 * Math.sin(v.x * 1.7 + ph[1]));
    v.y = Math.max(v.y, -0.6);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox, size = bb.getSize(new THREE.Vector3());
  geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
  geo.scale(w / size.x, h / size.y, d / size.z);
  geo.computeVertexNormals();
  geo = geo.toNonIndexed();
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  const base = new THREE.Color(color);
  const top = lit ? new THREE.Color(lit) : base.clone().offsetHSL(0, 0.02, 0.12);
  const foot = shade ? new THREE.Color(shade) : base.clone().offsetHSL(0, 0, -0.14);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), e = new THREE.Vector3(), fn = new THREE.Vector3(), c = new THREE.Color();
  for (let tri = 0; tri < p.count; tri += 3) {
    a.fromBufferAttribute(p, tri); b.fromBufferAttribute(p, tri + 1); e.fromBufferAttribute(p, tri + 2);
    fn.crossVectors(b.clone().sub(a), e.clone().sub(a)).normalize();
    const tint = 0.95 + rnd() * 0.1;
    for (let k = 0; k < 3; k++) {
      const i = tri + k, t = (p.getY(i) + h / 2) / h;
      c.copy(foot).lerp(base, Math.min(1, t * 2.4));
      if (fn.y > 0.45) c.lerp(top, Math.min(0.85, (fn.y - 0.45) * 1.8));
      col.set([c.r * tint, c.g * tint, c.b * tint], i * 3);
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// Street lamp (about 3.4 m). glow: true makes the globe light up (use in night looks).
export function makeLamp({ glow = false, color = '#27334E', light = '#FFF0B3' } = {}) {
  const g = new THREE.Group();
  const m = mat(color, { rough: 0.45 });
  const base = cylinder(0.18, 0.22, 0.3, m, 12); base.position.y = 0.15; g.add(base);
  const pole = cylinder(0.07, 0.08, 3.0, m, 10); pole.position.y = 1.6; g.add(pole);
  const arm = box(0.5, 0.08, 0.08, m, { radius: 0.03 }); arm.position.set(0.22, 3.05, 0); g.add(arm);
  const globe = sphere(0.2, mat(light, { rough: 0.2, emissive: light, emissiveIntensity: glow ? 1.4 : 0.35 }), 14); globe.position.set(0.45, 2.9, 0); noShadow(globe); g.add(globe);
  if (glow) {
    const pool = new THREE.Mesh(cached('lampPool', () => new THREE.CircleGeometry(1.8, 24)), mat(light, { transparent: true, opacity: 0.18, emissive: light, emissiveIntensity: 0.6 }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0.45, 0.02, 0); pool.receiveShadow = false; g.add(pool);
  }
  return g;
}

// Picket fence along x, length metres long.
export function makeFence({ length = 6, color = '#FFF1DC' } = {}) {
  const g = new THREE.Group();
  const m = mat(color, { rough: 0.55 });
  for (let x = -length / 2; x <= length / 2 + 0.01; x += 0.5) { const p = box(0.14, 0.9, 0.08, m, { radius: 0.03 }); p.position.set(x, 0.45, 0); g.add(p); }
  for (const y of [0.3, 0.65]) { const r = box(length + 0.2, 0.1, 0.06, m, { radius: 0.02 }); r.position.set(0, y, 0.06); g.add(r); }
  return g;
}

// Traffic cone, fits 0.8 x 0.95 x 0.8.
export function makeCone({ color = '#F57920', stripe = '#FFF1D7' } = {}) {
  const g = new THREE.Group();
  const foot = box(0.8, 0.085, 0.8, mat(color, { rough: 0.5 }), { radius: 0.04 }); foot.position.y = 0.0425; g.add(foot);
  g.add(lathe([[0.35, 0.085], [0.06, 0.92], [0.0, 0.95]], mat(color, { rough: 0.5 }), 18, 'coneBody'));
  const s = lathe([[0.245, 0.4], [0.2, 0.56]], mat(stripe, { rough: 0.5 }), 18, 'coneStripe'); s.scale.setScalar(1.025); s.position.y = -0.0125; g.add(s);
  return g;
}

// A crate that sits on the ground and fills w x h x d. Its corner lights glow when highlighted
// (it has a highlightProxy, so the highlight outline is one clean shape). Call
// crate.userData.tick(t) each frame for the selected pulse.
export function makeCrate({ w = 1.4, h = 1.2, d = 1.4, color = '#EDE0CA', strap = '#E48B32' } = {}) {
  const g = new THREE.Group();
  const inner = new THREE.Group(); inner.position.y = h / 2; g.add(inner);
  const r = Math.min(0.15, w * 0.1, h * 0.12);
  const shell = new THREE.Mesh(cached(`crate${w}|${h}|${d}`, () => roundedBoxGeometry(w - 0.03, h - 0.01, d - 0.03, r)), mat(color, { rough: 0.45 }));
  shell.castShadow = shell.receiveShadow = true; inner.add(shell);
  const sm = mat(strap, { rough: 0.45 });
  for (const x of [-w * 0.3, w * 0.3]) { const s = box(w * 0.11, h, d, sm, { radius: 0.04 }); s.position.x = x; inner.add(s); }
  const accentLight = mat('#2BA7B5', { rough: 0.3, emissive: PALETTE.cyan, emissiveIntensity: 0.15, unique: true });
  for (const xs of [-1, 1]) for (const ys of [-1, 1]) {
    const l = box(0.12, 0.12, 0.02, accentLight, { radius: 0.01 }); l.position.set(xs * w * 0.41, ys * h * 0.36, -d / 2 - 0.005); inner.add(l);
  }
  const proxy = new THREE.Mesh(cached(`crateProxy${w}|${h}|${d}`, () => roundedBoxGeometry(w, h, d, r)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  proxy.raycast = () => {}; inner.add(proxy);
  g.userData.highlightProxy = proxy;
  let on = false;
  g.userData.onHighlight = (v) => { on = v; accentLight.emissiveIntensity = v ? 1.4 : 0.15; };
  g.userData.tick = (t) => { if (on) accentLight.emissiveIntensity = 1.1 + Math.sin(t * 4.2) * 0.35; };
  return g;
}

// Barrel, 0.9 x 1.0 x 0.9, sitting on the ground.
export function makeBarrel({ color = '#50729D', ring = '#CFD6E2' } = {}) {
  const g = new THREE.Group();
  const shell = lathe([[0.0, 0], [0.4, 0], [0.42, 0.04], [0.41, 0.3], [0.42, 0.5], [0.41, 0.7], [0.42, 0.96], [0.38, 1.0], [0.0, 1.0]], mat(color, { rough: 0.45, metal: 0.2 }), 22, 'barrel');
  g.add(shell);
  const rm = mat(ring, { rough: 0.4, metal: 0.25 });
  for (const y of [0.2, 0.8]) { const r = cylinder(0.45, 0.45, 0.075, rm, 22); r.position.y = y; g.add(r); }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Buildings. Front faces -z (toward the far end of a level); rotate the group to face a street:
// rotation.y = -Math.PI / 2 faces +x, Math.PI / 2 faces -x, Math.PI faces +z (the camera).
// Sits on y = 0 and fills w x h x d. litWindows: true for night looks.
// style: 'shop' (awning + big window), 'house' (gable roof), 'tower' (flat roof, many floors).
// ---------------------------------------------------------------------------------------------
export function makeBuilding({ w = 6, h = 6, d = 5, color = '#E59476', trim = '#FFF0D6', roof = '#B24A3A', style = 'shop', litWindows = false, awning = ['#E9523E', '#FFF0D6'], seed = 1 } = {}) {
  const g = new THREE.Group();
  const rnd = seeded(seed);
  const wall = mat(color, { rough: 0.7 });
  const trimM = mat(trim, { rough: 0.5 });
  const glassC = litWindows ? '#FFD98A' : '#378AC9';
  const glass = mat(glassC, { rough: 0.15, emissive: litWindows ? '#FFC660' : '#1E5A8F', emissiveIntensity: litWindows ? 0.9 : 0.15 });
  const dark = mat('#2E2A44', { rough: 0.6 });
  const bodyH = style === 'house' ? h * 0.62 : h;
  const body = box(w, bodyH, d, wall, { radius: 0.12 }); body.position.y = bodyH / 2; g.add(body);
  const front = -d / 2;
  // Recessed window: frame, glass set back, sill.
  const windowAt = (x, y, ww, wh) => {
    for (const [fx, fy, fw, fh] of [[0, wh / 2 + 0.06, ww + 0.24, 0.12], [0, -wh / 2 - 0.06, ww + 0.24, 0.12], [-ww / 2 - 0.06, 0, 0.12, wh], [ww / 2 + 0.06, 0, 0.12, wh]]) {
      const f = box(fw, fh, 0.16, trimM, { radius: 0.03 }); f.position.set(x + fx, y + fy, front - 0.06); g.add(f);
    }
    const gl = box(ww, wh, 0.02, glass); gl.position.set(x, y, front - 0.015); gl.castShadow = false; g.add(gl);
    const bar = box(0.06, wh, 0.05, trimM); bar.position.set(x, y, front - 0.04); g.add(bar);
    const sill = box(ww + 0.4, 0.1, 0.24, trimM, { radius: 0.03 }); sill.position.set(x, y - wh / 2 - 0.14, front - 0.08); g.add(sill);
  };
  const cols = Math.max(1, Math.floor(w / 1.8));
  const step = w / cols;
  // Ground floor.
  const door = box(1.0, 1.9, 0.12, mat(style === 'shop' ? '#3C6FB5' : '#8A5A35', { rough: 0.5 }), { radius: 0.05 });
  const dx = style === 'shop' ? -w / 2 + step / 2 : 0;
  door.position.set(dx, 0.95, front - 0.01); g.add(door);
  const knob = sphere(0.06, mat(PALETTE.gold, { rough: 0.3, metal: 0.3 }), 8); knob.position.set(dx + 0.32, 0.95, front - 0.08); g.add(knob);
  const step0 = box(1.4, 0.14, 0.4, trimM, { radius: 0.04 }); step0.position.set(dx, 0.07, front - 0.2); g.add(step0);
  if (style === 'shop') {
    const sw = Math.max(1.2, w - step - 0.8);
    windowAt(dx + step / 2 + sw / 2 + 0.1 - 0.4, 1.35, sw - 0.3, 1.3);
    // Striped awning with a curved front edge.
    const stripes = Math.max(4, Math.round(w / 0.6));
    for (let i = 0; i < stripes; i++) {
      const sx = -w / 2 + (i + 0.5) * (w / stripes);
      const s = box(w / stripes, 0.12, 1.0, mat(awning[i % 2], { rough: 0.6 })); s.position.set(sx, 2.45, front - 0.45); s.rotation.x = -0.32; g.add(s);
      const lip = cylinder(0.12, 0.12, w / stripes, mat(awning[i % 2], { rough: 0.6 }), 10); lip.rotation.z = Math.PI / 2; lip.position.set(sx, 2.27, front - 0.93); g.add(lip);
    }
  }
  // Upper floors.
  const floorH = 2.4;
  for (let y = 2.9 + 0.9; y + 0.9 < bodyH - 0.3; y += floorH) {
    for (let c = 0; c < cols; c++) windowAt(-w / 2 + step * (c + 0.5), y, Math.min(1.0, step * 0.55), 1.15);
  }
  if (style === 'house') {
    const rg = cached(`gable${w}|${d}|${h}`, () => {
      const s = new THREE.Shape(); const rh = h - bodyH;
      s.moveTo(-w / 2 - 0.3, 0); s.lineTo(w / 2 + 0.3, 0); s.lineTo(0, rh); s.closePath();
      const geo = new THREE.ExtrudeGeometry(s, { depth: d + 0.4, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2 });
      geo.translate(0, 0, -(d + 0.4) / 2); return geo;
    });
    const rf = new THREE.Mesh(rg, mat(roof, { rough: 0.6 })); rf.position.y = bodyH; rf.castShadow = rf.receiveShadow = true; g.add(rf);
    const chim = box(0.5, 1.0, 0.5, mat(roof, { rough: 0.6 }), { radius: 0.05 }); chim.position.set(w * 0.25, bodyH + (h - bodyH) * 0.6, d * 0.15); g.add(chim);
    for (const s of [-1, 1]) windowAt(s * w * 0.3, 1.45, Math.min(1.0, w * 0.18), 0.9);
  } else {
    const cap = box(w + 0.3, 0.3, d + 0.3, trimM, { radius: 0.08 }); cap.position.y = bodyH + 0.1; g.add(cap);
    const band = box(w + 0.12, 0.18, d + 0.12, dark, { radius: 0.05 }); band.position.y = 2.75; g.add(band);
    if (rnd() > 0.5) { const tank = cylinder(0.5, 0.5, 0.9, mat('#8FA3C0', { rough: 0.5 }), 12); tank.position.set(w * 0.25, bodyH + 0.7, d * 0.1); g.add(tank); }
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Goals and pickups. Both return a group; call group.userData.tick(t) each frame to animate.
// ---------------------------------------------------------------------------------------------
// kind: 'pad' (glowing exit pad, 2.8 m), 'flag' (finish flag, 3 m), 'portal' (ring, 3 m),
// 'chest' (treasure chest, 1.2 m).
export function makeGoal({ kind = 'pad', color = '#129BE1', glow = '#70F0FF' } = {}) {
  const g = new THREE.Group();
  const emit = mat(glow, { emissive: glow, emissiveIntensity: 1.2, unique: true });
  if (kind === 'flag') {
    const pole = cylinder(0.07, 0.07, 3.0, mat('#FFFFFF', { rough: 0.4 }), 10); pole.position.y = 1.5; g.add(pole);
    const ball = sphere(0.13, mat(PALETTE.gold, { rough: 0.3, emissive: PALETTE.gold, emissiveIntensity: 0.4 }), 12); ball.position.y = 3.05; g.add(ball);
    const geo = new THREE.PlaneGeometry(1.2, 0.75, 12, 1);
    const cloth = new THREE.Mesh(geo, mat(color, { rough: 0.6, unique: true })); cloth.material.side = THREE.DoubleSide; cloth.position.set(0.62, 2.55, 0); cloth.castShadow = true; g.add(cloth);
    const base = cylinder(0.5, 0.6, 0.2, mat('#FFFFFF', { rough: 0.5 }), 20); base.position.y = 0.1; g.add(base);
    const p = geo.attributes.position, x0 = Float32Array.from({ length: p.count }, (_, i) => p.getX(i));
    g.userData.tick = (t) => { for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(t * 5 + x0[i] * 4) * 0.08 * (x0[i] + 0.6)); p.needsUpdate = true; };
  } else if (kind === 'portal') {
    const ring = new THREE.Mesh(cached('portalRing', () => new THREE.TorusGeometry(1.3, 0.22, 14, 40)), mat(color, { rough: 0.35 })); ring.position.y = 1.55; ring.castShadow = true; g.add(ring);
    const inner = new THREE.Mesh(cached('portalDisc', () => new THREE.CircleGeometry(1.15, 36)), emit); inner.position.y = 1.55; g.add(inner);
    const base = box(2.6, 0.3, 0.9, mat('#3A4A6E', { rough: 0.4 }), { radius: 0.12 }); base.position.y = 0.15; g.add(base);
    g.userData.tick = (t) => { emit.emissiveIntensity = 1.0 + Math.sin(t * 3) * 0.35; inner.rotation.z = t; };
  } else if (kind === 'chest') {
    const wood = mat('#B9773F', { rough: 0.6 });
    const body = box(1.2, 0.6, 0.8, wood, { radius: 0.06 }); body.position.y = 0.3; g.add(body);
    const lid = new THREE.Mesh(cached('chestLid', () => new THREE.CylinderGeometry(0.4, 0.4, 1.2, 18, 1, false, 0, Math.PI)), mat('#C98445', { rough: 0.55 }));
    lid.rotation.z = Math.PI / 2; lid.position.set(0, 0.6, 0); lid.castShadow = lid.receiveShadow = true; g.add(lid);
    const lidEnd = new THREE.Mesh(cached('chestLidEnd', () => new THREE.CircleGeometry(0.4, 18, 0, Math.PI)), mat('#C98445', { rough: 0.55 }));
    for (const x of [-0.6, 0.6]) { const e = lidEnd.clone(); e.rotation.set(0, x < 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI / 2); e.position.set(x, 0.6, 0); g.add(e); }
    const gold = mat(PALETTE.gold, { rough: 0.3, metal: 0.4 });
    for (const x of [-0.42, 0.42]) { const b = box(0.1, 0.65, 0.84, gold, { radius: 0.02 }); b.position.set(x, 0.33, 0); g.add(b); const arc = new THREE.Mesh(cached('chestBand', () => new THREE.TorusGeometry(0.41, 0.045, 8, 18, Math.PI)), gold); arc.rotation.y = Math.PI / 2; arc.position.set(x, 0.6, 0); g.add(arc); }
    const lock = box(0.18, 0.22, 0.06, gold, { radius: 0.03 }); lock.position.set(0, 0.55, -0.42); g.add(lock);
    const shine = sphere(0.5, mat(PALETTE.goldLight, { emissive: PALETTE.goldLight, emissiveIntensity: 0.8, transparent: true, opacity: 0.25 }), 14); shine.position.y = 0.8; noShadow(shine); g.add(shine);
    g.userData.tick = (t) => { shine.scale.setScalar(1 + Math.sin(t * 3) * 0.15); };
  } else {
    const base = lathe([[0, 0], [1.34, 0], [1.4, 0.06], [1.4, 0.17], [1.36, 0.23], [1.28, 0.26], [0, 0.26]], mat('#3A4A6E', { rough: 0.35, metal: 0.2 }), 40, 'padBase'); g.add(base);
    const top = cylinder(1.2, 1.2, 0.036, mat(color, { rough: 0.3, emissive: color, emissiveIntensity: 1.1, unique: true }), 36); top.position.y = 0.278; g.add(top);
    const inlay = new THREE.Mesh(cached('padInlay', () => new THREE.TorusGeometry(1.24, 0.055, 10, 56)), emit); inlay.rotation.x = Math.PI / 2; inlay.position.y = 0.3; g.add(inlay);
    const beam = cylinder(1.1, 1.25, 2.4, mat(glow, { emissive: glow, emissiveIntensity: 0.6, transparent: true, opacity: 0.12, unique: true }), 28); beam.position.y = 1.5; noShadow(beam); beam.material.depthWrite = false; g.add(beam);
    g.userData.tick = (t) => { emit.emissiveIntensity = 1.2 + Math.sin(t * 3.4) * 0.5; beam.material.opacity = 0.09 + Math.sin(t * 2.2) * 0.04; };
  }
  return g;
}

// kind: 'star' | 'coin' | 'gem' | 'heart'. Floats about 0.9 m up; tick(t) spins and bobs it.
export function makePickup({ kind = 'star', color = null } = {}) {
  const g = new THREE.Group();
  let m;
  if (kind === 'coin') {
    m = cylinder(0.32, 0.32, 0.08, mat(color ?? PALETTE.gold, { rough: 0.3, metal: 0.35, emissive: '#FFB000', emissiveIntensity: 0.25 }), 24); m.rotation.x = Math.PI / 2;
  } else if (kind === 'gem') {
    m = new THREE.Mesh(cached('gem', () => new THREE.OctahedronGeometry(0.32, 0)), mat(color ?? '#3FD6FF', { rough: 0.15, flat: true, emissive: color ?? '#3FD6FF', emissiveIntensity: 0.35 })); m.scale.y = 1.3;
  } else if (kind === 'heart') {
    m = new THREE.Mesh(cached('heart', () => {
      const s = new THREE.Shape(); s.moveTo(0, -0.3); s.bezierCurveTo(-0.45, 0.0, -0.3, 0.38, 0, 0.18); s.bezierCurveTo(0.3, 0.38, 0.45, 0.0, 0, -0.3);
      const geo = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 3 }); geo.center(); return geo;
    }), mat(color ?? '#FF4D6D', { rough: 0.3, emissive: color ?? '#FF4D6D', emissiveIntensity: 0.3 }));
  } else {
    m = new THREE.Mesh(cached('star', () => {
      const s = new THREE.Shape();
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.15 : 0.36; i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
      const geo = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.04, bevelSegments: 2 }); geo.center(); return geo;
    }), mat(color ?? PALETTE.gold, { rough: 0.3, emissive: '#FFB000', emissiveIntensity: 0.3 }));
  }
  m.castShadow = true;
  m.position.y = 0.9;
  g.add(m);
  outline(g, { thickness: 0.02 });
  const shadow = new THREE.Mesh(cached('pickShadow', () => new THREE.CircleGeometry(0.3, 18)), mat('#000000', { transparent: true, opacity: 0.18 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02; shadow.receiveShadow = false; g.add(shadow);
  const phase = Math.random() * 6;
  g.userData.tick = (t) => { m.rotation.y = t * 2 + phase; m.position.y = 0.9 + Math.sin(t * 3 + phase) * 0.1; };
  return g;
}
