// Zombie Dash art: procedural, toy-like models built from primitives. Every blocking model is
// built centred in its collision box and fits inside it.
import * as THREE from 'three';
import { mat, box, sphere, ellipsoid, cylinder, capsule, lathe, roundedBoxGeometry, mergeStatic, outline, seeded, cached, PALETTE } from './gw-kit.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const C = {
  navy: PALETTE.navy, navyDark: '#10172D', sole: '#F4E9DC',
  scarlet: '#E94938', royal: '#2869E8', pack: '#FFC432', skin: '#F5BB8D', hair: '#593928', suit: '#F4EFE7', visor: '#19345D', glint: '#83CEF1',
  fastLime: '#A9D94A', fastViolet: '#7851B0', bigGreen: '#84B93F', bigPlum: '#51327B', eye: '#FFF5D6', mouth: '#322039',
  asphalt: '#565D76', paint: '#F5EAD3', sidewalk: '#E3C7A9', curb: '#F3DBC0', bldg: ['#E59476', '#E9BA68', '#A8C9A1', '#E8A0A8', '#9FC3E0'],
  stripeA: '#E9523E', stripeB: '#FFF0D6', glass: '#378AC9', glassHi: '#7BBBE3', foliage: '#7CBF38', foliageDark: '#4B8D33', bark: '#936041',
  lampBody: '#27334E', lampGlobe: '#FFF0B3', cone: '#F57920', coneStripe: '#FFF1D7', puddle: '#609BC5', puddleHi: '#9AC5DF',
  dust: '#D7794B', dustWarm: '#E08A57', dustCool: '#CA6B46', rockFace: '#B85038', rockLit: '#DF7951', rockSeam: '#A64335',
  domeShell: '#F3E7D6', collar: '#DC5538', skirt: '#626C82', porthole: '#447FAE', door: '#FFD681', walkway: '#B7AEC1',
  crate: '#EDE0CA', crateRecess: '#C8BAA3', strap: '#E48B32', barrel: '#50729D', barrelRing: '#CFD6E2',
  gold: '#FFBE27', goldLight: '#FFF099', padNavy: '#334261', padBlue: '#129BE1', padCyan: '#70F0FF', chevron: '#E6FCFF', select: PALETTE.cyan,
};

const navyMat = mat(C.navy, { rough: 0.5 });
navyMat.userData.noOutline = true;

function pivot(name, x, y, z) { const g = new THREE.Group(); g.name = name; g.position.set(x, y, z); return g; }

// ---------------------------------------------------------------------------------------------
// Characters (origin at the feet, facing -z)
// ---------------------------------------------------------------------------------------------
export function makeHero(helmet) {
  const g = new THREE.Group();
  const shirt = mat(helmet ? C.suit : C.royal, { rough: 0.5 });
  const skin = mat(C.skin, { rough: 0.6 });
  const red = mat(C.scarlet, { rough: 0.32 });
  const sole = mat(C.sole, { rough: 0.6 });
  const pants = mat(helmet ? C.suit : '#2B3F86', { rough: 0.55 });
  // Legs with shoes.
  for (const s of [-1, 1]) {
    const leg = pivot('leg', s * 0.13, 0.42, 0);
    const shin = capsule(0.085, 0.2, pants); shin.position.y = -0.17; leg.add(shin);
    const shoe = box(0.25, 0.19, 0.38, red, { radius: 0.08 }); shoe.position.set(0, -0.33, -0.05); leg.add(shoe);
    const soleM = box(0.255, 0.06, 0.385, sole, { radius: 0.025 }); soleM.position.set(0, -0.40, -0.05); leg.add(soleM);
    g.add(leg);
  }
  const torso = box(0.56, 0.58, 0.4, shirt, { radius: 0.17 }); torso.position.y = 0.76; g.add(torso);
  if (helmet) { const belt = box(0.57, 0.08, 0.41, red, { radius: 0.03 }); belt.position.y = 0.55; g.add(belt); }
  // Arms.
  for (const s of [-1, 1]) {
    const arm = pivot('arm', s * 0.33, 0.98, 0);
    const sleeve = capsule(0.085, 0.22, shirt); sleeve.position.y = -0.17; arm.add(sleeve);
    const hand = sphere(0.12, helmet ? mat('#D8D2C8', { rough: 0.5 }) : skin, 12); hand.position.y = -0.37; arm.add(hand);
    arm.rotation.z = s * 0.16; arm.rotation.x = s * 0.15;
    g.add(arm);
  }
  // Backpack.
  const pack = box(0.44, 0.43, 0.22, mat(C.pack, { rough: 0.45 }), { radius: 0.08 }); pack.position.set(0, 0.82, 0.3); g.add(pack);
  const flap = box(0.36, 0.12, 0.05, mat('#F2A91E', { rough: 0.5 }), { radius: 0.02 }); flap.position.set(0, 0.95, 0.42); g.add(flap);
  // Head.
  if (helmet) {
    const shell = ellipsoid(0.68, 0.64, 0.66, mat(C.suit, { rough: 0.25 })); shell.position.y = 1.29; g.add(shell);
    const rim = new THREE.Mesh(cached('heroRim', () => new THREE.TorusGeometry(0.31, 0.045, 10, 28)), red); rim.position.set(0, 1.33, -0.05); rim.rotation.x = Math.PI / 2 - 0.25; g.add(rim);
    const visor = ellipsoid(0.48, 0.34, 0.2, mat(C.visor, { rough: 0.15, metal: 0.2 })); visor.position.set(0, 1.27, -0.25); g.add(visor);
    const glint = ellipsoid(0.12, 0.06, 0.04, mat(C.glint, { emissive: C.glint, emissiveIntensity: 0.4 })); glint.position.set(-0.11, 1.33, -0.34); g.add(glint);
    for (const s of [-1, 1]) { const disc = cylinder(0.09, 0.09, 0.06, red, 14); disc.rotation.z = Math.PI / 2; disc.position.set(s * 0.34, 1.28, 0); g.add(disc); }
  } else {
    const head = ellipsoid(0.58, 0.53, 0.54, skin); head.position.y = 1.27; g.add(head);
    const hair = ellipsoid(0.6, 0.36, 0.5, mat(C.hair, { rough: 0.7 })); hair.position.set(0, 1.34, 0.06); g.add(hair);
    const cap = ellipsoid(0.62, 0.36, 0.6, red); cap.position.set(0, 1.45, 0.01); g.add(cap);
    const brim = box(0.4, 0.05, 0.2, red, { radius: 0.02 }); brim.position.set(0, 1.42, -0.32); g.add(brim);
    for (const s of [-1, 1]) {
      const eye = ellipsoid(0.07, 0.11, 0.05, navyMat); eye.position.set(s * 0.11, 1.26, -0.255); g.add(eye);
      const brow = box(0.1, 0.025, 0.03, navyMat); brow.position.set(s * 0.11, 1.35, -0.25); brow.rotation.z = -s * 0.15; g.add(brow);
      const ear = ellipsoid(0.08, 0.12, 0.06, skin); ear.position.set(s * 0.29, 1.25, 0); g.add(ear);
    }
    const smile = new THREE.Mesh(cached('smile', () => new THREE.TorusGeometry(0.06, 0.015, 6, 12, Math.PI)), navyMat); smile.position.set(0, 1.17, -0.265); smile.rotation.z = Math.PI; g.add(smile);
  }
  mergeStatic(g);
  outline(g, { thickness: 0.022 });
  return g;
}

export function makeZombie(big) {
  const g = new THREE.Group();
  const s = big ? 1.95 : 1; // proportion multiplier for parts that grow
  const skin = mat(big ? C.bigGreen : C.fastLime, { rough: 0.38 });
  const cloth = mat(big ? C.bigPlum : C.fastViolet, { rough: 0.6 });
  const eyeM = mat(C.eye, { rough: 0.35 });
  const mouthM = mat(C.mouth, { rough: 0.6 });
  mouthM.userData.noOutline = true;
  const legH = big ? 0.7 : 0.34;
  for (const side of [-1, 1]) {
    const leg = pivot('leg', side * (big ? 0.27 : 0.12), legH + 0.06, 0);
    const shin = capsule(big ? 0.15 : 0.08, legH * 0.55, cloth); shin.position.y = -legH * 0.45; leg.add(shin);
    const shoe = box(big ? 0.38 : 0.19, big ? 0.25 : 0.14, big ? 0.52 : 0.27, navyMat, { radius: big ? 0.1 : 0.05 }); shoe.position.set(0, -legH + 0.02, -0.05 * s); leg.add(shoe);
    g.add(leg);
  }
  const bodyH = big ? 1.3 : 0.58, bodyW = big ? 1.1 : 0.49, bodyD = big ? 0.83 : 0.38;
  const body = ellipsoid(bodyW, bodyH, bodyD, cloth); body.position.set(0, legH + bodyH / 2, -0.04 * s); body.rotation.x = 0.2; g.add(body);
  const headW = big ? 1.28 : 0.69, headH = big ? 1.14 : 0.59, headD = big ? 1.15 : 0.62;
  const headY = big ? 2.31 : 1.17;
  const head = ellipsoid(headW, headH, headD, skin); head.position.set(0, headY, -0.06 * s); g.add(head);
  // Big googly eyes (a little uneven), pupils, mouth with one tooth, tuft.
  const eyeR = big ? 0.14 : 0.075;
  [[-1, 1.05], [1, 0.9]].forEach(([side, k]) => {
    const e = sphere(eyeR * k, eyeM, 14); e.position.set(side * headW * 0.2, headY + headH * 0.12, -headD * 0.42 - 0.06 * s); g.add(e);
    const p = sphere(eyeR * 0.42 * k, navyMat, 10); p.position.set(side * headW * 0.2 + side * eyeR * 0.15, headY + headH * 0.1, -headD * 0.42 - 0.06 * s - eyeR * 0.85 * k); g.add(p);
  });
  const mouth = ellipsoid(big ? 0.42 : 0.23, big ? 0.14 : 0.08, 0.06, mouthM); mouth.position.set(0, headY - headH * 0.2, -headD * 0.46 - 0.05 * s); g.add(mouth);
  for (const tx of big ? [-0.08, 0.1] : [0.04]) { const tooth = box(big ? 0.09 : 0.05, big ? 0.08 : 0.045, 0.03, eyeM, { radius: 0.01 }); tooth.position.set(tx, headY - headH * 0.17, -headD * 0.48 - 0.06 * s); g.add(tooth); }
  const tuft = capsule(big ? 0.05 : 0.03, big ? 0.12 : 0.06, mat(big ? '#5F8E2A' : '#6E9B2E', { rough: 0.6 })); tuft.position.set(0.05 * s, headY + headH * 0.5, 0); tuft.rotation.z = -0.3; g.add(tuft);
  // Arms reaching forward.
  for (const side of [-1, 1]) {
    const arm = pivot('arm', side * (bodyW * 0.5 + (big ? 0.02 : 0.02)), legH + bodyH * 0.78, -0.05 * s);
    const upper = big ? 0.42 : 0.2, fore = big ? 0.4 : 0.2, r = big ? 0.15 : 0.075;
    const sleeve = capsule(r, upper, cloth); sleeve.position.y = -upper / 2 - r * 0.3; arm.add(sleeve);
    const elbow = new THREE.Group(); elbow.position.y = -upper - r * 0.4; arm.add(elbow);
    const forearm = capsule(r * 0.92, fore, skin); forearm.position.y = -fore / 2 - r * 0.2; elbow.add(forearm);
    const hand = sphere(big ? 0.24 : 0.12, skin, 12); hand.position.y = -fore - r; elbow.add(hand);
    for (const f of [-1, 1]) { const finger = capsule(big ? 0.06 : 0.03, big ? 0.1 : 0.05, skin); finger.position.set(f * (big ? 0.1 : 0.05), -fore - r - (big ? 0.2 : 0.1), 0); elbow.add(finger); }
    // Shoulder raises the arm forward and outward; the elbow bends the forearm up a little.
    arm.rotation.x = -Math.PI / 2 + (side > 0 ? 0.55 : 0.35);
    arm.rotation.z = side * (big ? 0.42 : 0.3);
    elbow.rotation.x = -(side > 0 ? 0.55 : 0.75);
    g.add(arm);
  }
  mergeStatic(g);
  outline(g, { thickness: big ? 0.032 : 0.022 });
  return g;
}

// ---------------------------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------------------------
// Traffic cone, root at ground level, fits 0.8 x 0.95 x 0.8.
export function makeCone() {
  const g = new THREE.Group();
  const foot = box(0.8, 0.085, 0.8, mat(C.cone, { rough: 0.5 }), { radius: 0.04 }); foot.position.y = 0.0425; g.add(foot);
  const body = lathe([[0.35, 0.085], [0.06, 0.92], [0.0, 0.95]], mat(C.cone, { rough: 0.5 }), 18, 'coneBody'); g.add(body);
  const stripe = lathe([[0.245, 0.4], [0.2, 0.56]], mat(C.coneStripe, { rough: 0.5 }), 18, 'coneStripe'); stripe.scale.setScalar(1.025); stripe.position.y = -0.0125; g.add(stripe);
  return g;
}

// Supply crate, centred in its 1.8 x 1.2 x 1.8 box. Corner accents light up when selected.
export function makeCrate() {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(cached('crateShell', () => roundedBoxGeometry(1.77, 1.19, 1.77, 0.15)), mat(C.crate, { rough: 0.45 }));
  shell.castShadow = shell.receiveShadow = true; g.add(shell);
  const strapM = mat(C.strap, { rough: 0.45 });
  for (const x of [-0.55, 0.55]) { const s = box(0.2, 1.2, 1.8, strapM, { radius: 0.04 }); s.position.x = x; g.add(s); }
  const recess = mat(C.crateRecess, { rough: 0.6 });
  for (const zs of [-1, 1]) { const p = box(0.62, 0.56, 0.02, recess, { radius: 0.01 }); p.position.set(0, 0, zs * 0.89); g.add(p); }
  for (const xs of [-1, 1]) { const p = box(0.02, 0.56, 1.0, recess, { radius: 0.01 }); p.position.set(xs * 0.89, 0, 0); g.add(p); }
  // Corner accents: dark border with an inner light.
  const accentLight = mat('#2BA7B5', { rough: 0.3, emissive: C.select, emissiveIntensity: 0.15, unique: true });
  const border = mat(C.navy, { rough: 0.5 });
  const accents = [];
  for (const xs of [-1, 1]) for (const ys of [-1, 1]) for (const zs of [-1, 1]) {
    const b = box(0.17, 0.17, 0.02, border, { radius: 0.01 }); b.position.set(xs * 0.73, ys * 0.43, zs * 0.89); g.add(b);
    const l = box(0.11, 0.11, 0.022, accentLight, { radius: 0.01 }); l.position.set(xs * 0.73, ys * 0.43, zs * 0.89); g.add(l);
    accents.push(l);
    if (ys > 0) { const tb = box(0.17, 0.02, 0.17, border, { radius: 0.01 }); tb.position.set(xs * 0.73, 0.59, zs * 0.73); g.add(tb); const tl = box(0.11, 0.022, 0.11, accentLight, { radius: 0.01 }); tl.position.set(xs * 0.73, 0.59, zs * 0.73); g.add(tl); }
  }
  const seam = box(1.775, 0.035, 1.775, mat('#B9AA92', { rough: 0.6 })); seam.position.y = 0.36; g.add(seam);
  // One clean highlight outline: the highlighter outlines this invisible proxy instead of every part.
  const proxy = new THREE.Mesh(cached('crateProxy', () => roundedBoxGeometry(1.8, 1.2, 1.8, 0.15)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  proxy.raycast = () => {};
  g.add(proxy);
  g.userData.highlightProxy = proxy;
  let on = false;
  g.userData.onHighlight = (v) => { on = v; accentLight.emissiveIntensity = v ? 1.4 : 0.15; };
  g.userData.tick = (t) => { if (on) accentLight.emissiveIntensity = 1.1 + Math.sin(t * 4.2) * 0.35; };
  return g;
}

// Fuel barrel centred in its 0.9 x 1.0 x 0.9 box.
export function makeBarrel() {
  const g = new THREE.Group();
  const shell = lathe([[0.0, -0.5], [0.4, -0.5], [0.42, -0.46], [0.41, -0.2], [0.42, 0], [0.41, 0.2], [0.42, 0.46], [0.38, 0.5], [0.0, 0.5]], mat(C.barrel, { rough: 0.45, metal: 0.2 }), 22, 'barrel');
  g.add(shell);
  const ring = mat(C.barrelRing, { rough: 0.4, metal: 0.25 });
  for (const y of [-0.3, 0.3]) { const r = cylinder(0.45, 0.45, 0.075, ring, 22); r.position.y = y; g.add(r); }
  const cap = cylinder(0.07, 0.07, 0.03, ring, 10); cap.position.set(0.18, 0.49, 0.05); g.add(cap);
  return g;
}

// A chunky four-point star pickup.
export function makeStar() {
  const geo = cached('star', () => {
    const shape = new THREE.Shape();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 2;
      const r = i % 2 === 0 ? 0.3 : 0.12;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.05, bevelSegments: 2 });
    g.center();
    return g;
  });
  const m = new THREE.Mesh(geo, mat(C.gold, { rough: 0.3, emissive: '#FFB000', emissiveIntensity: 0.25 }));
  m.castShadow = true;
  return m;
}

// Exit pad (2.8 m across). Returns { group, emitter } so the glow can pulse.
export function makePad() {
  const g = new THREE.Group();
  const base = lathe([[0, 0], [1.34, 0], [1.4, 0.06], [1.4, 0.17], [1.36, 0.23], [1.28, 0.26], [0, 0.26]], mat('#3A4A6E', { rough: 0.35, metal: 0.2 }), 40, 'padBase');
  g.add(base);
  const emitter = mat(C.padBlue, { rough: 0.3, emissive: C.padBlue, emissiveIntensity: 1.1, unique: true });
  const top = cylinder(1.2, 1.2, 0.036, emitter, 36); top.position.y = 0.278; g.add(top);
  const inlay = new THREE.Mesh(cached('padInlay', () => new THREE.TorusGeometry(1.24, 0.055, 10, 56)), mat('#00E5FF', { emissive: '#00D8FF', emissiveIntensity: 1.6 }));
  inlay.rotation.x = Math.PI / 2; inlay.position.y = 0.3; g.add(inlay);
  const chevGeo = cached('chevron', () => {
    const s = new THREE.Shape();
    s.moveTo(-0.39, -0.12); s.lineTo(0, 0.2); s.lineTo(0.39, -0.12); s.lineTo(0.39, -0.3); s.lineTo(0, 0.02); s.lineTo(-0.39, -0.3); s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.03, bevelSegments: 2 });
    geo.rotateX(-Math.PI / 2);
    return geo;
  });
  const chevM = mat(C.chevron, { emissive: C.chevron, emissiveIntensity: 0.6 });
  for (const z of [0.15, -0.3]) { const c = new THREE.Mesh(chevGeo, chevM); c.position.set(0, 0.3, z); g.add(c); }
  // Soft glow on the ground around the rim.
  const glowTex = cached('padGlowTex', () => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const x = cv.getContext('2d'); const grd = x.createRadialGradient(64, 64, 30, 64, 64, 64);
    grd.addColorStop(0, 'rgba(40,200,255,0.45)'); grd.addColorStop(0.6, 'rgba(40,200,255,0.18)'); grd.addColorStop(1, 'rgba(40,200,255,0)');
    x.fillStyle = grd; x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  });
  const glow = new THREE.Mesh(cached('padGlowGeo', () => new THREE.PlaneGeometry(3.6, 3.6)), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = 0.02; g.add(glow);
  return { group: g, emitter };
}

// Shallow puddle with a smooth, irregular edge and a narrow sheen along one side.
export function makePuddle(radius, seed) {
  const rnd = seeded(seed);
  const k = [rnd() * 6.28, rnd() * 6.28];
  const pts = [];
  const n = 48;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = radius * (0.955 + 0.03 * Math.sin(a * 2 + k[0]) + 0.015 * Math.sin(a * 3 + k[1]));
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  const shape = new THREE.Shape(new THREE.SplineCurve([...pts, pts[0]]).getPoints(96));
  const g = new THREE.Group();
  const water = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), mat(C.puddle, { rough: 0.08, metal: 0.1 }));
  water.rotation.x = -Math.PI / 2; water.position.y = 0.016; water.receiveShadow = true; g.add(water);
  const rim = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), mat('#4C82AC', { rough: 0.3 }));
  rim.rotation.x = -Math.PI / 2; rim.position.y = 0.014; rim.scale.setScalar(1.05); g.add(rim);
  const sheen = new THREE.Mesh(new THREE.RingGeometry(radius * 0.72, radius * 0.8, 32, 1, 2.2, 1.3), mat(C.puddleHi, { rough: 0.1, emissive: C.puddleHi, emissiveIntensity: 0.25 }));
  sheen.rotation.x = -Math.PI / 2; sheen.position.y = 0.019; g.add(sheen);
  return g;
}

// ---------------------------------------------------------------------------------------------
// Mars rock wall module: a rounded, faceted boulder normalised to exactly fill w x h x d.
// laneSide is +1 or -1 when the module's +x or -x face borders the walking lane: that face is
// kept flat and full height at foot level so the lane wall matches its collision box.
// ---------------------------------------------------------------------------------------------
export function makeRockGeometry(w, h, d, seed, laneSide = 0) {
  const rnd = seeded(seed);
  let ico = new THREE.IcosahedronGeometry(1, 1); ico.deleteAttribute('uv'); ico.deleteAttribute('normal');
  const geo = mergeVertices(ico); // shared vertices so normals can be smooth
  const pos = geo.attributes.position;
  const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
  const lean = (rnd() - 0.5) * 0.35;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Lumpy, low-frequency displacement for a chunky clay look.
    const n = 1 + 0.2 * Math.sin(v.x * 1.6 + ph[0]) * Math.sin(v.z * 1.4 + ph[1]) + 0.1 * Math.sin(v.y * 2.2 + ph[2]);
    v.multiplyScalar(n);
    // Sloped, uneven top; flat base.
    if (v.y > 0) v.y *= 0.9 + 0.25 * (0.5 + 0.5 * Math.sin(v.x * 1.7 + ph[1])) + lean * v.x;
    v.y = Math.max(v.y, -0.62);
    // Square off the ends so neighbouring modules meet, and flatten the lane face.
    v.z = Math.max(-0.92, Math.min(0.92, v.z));
    if (laneSide && v.x * laneSide > 0.78) v.x = 0.78 * laneSide;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  let g2 = geo;
  g2.computeBoundingBox();
  const bb = g2.boundingBox;
  const size = bb.getSize(new THREE.Vector3());
  g2.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
  g2.scale(w / size.x, h / size.y, d / size.z);
  g2.computeVertexNormals();
  g2 = g2.toNonIndexed();
  // Vertex colours: darker seam at the foot, warm faces, sunlit tops and edges.
  const p = g2.attributes.position, nrm = g2.attributes.normal;
  const col = new Float32Array(p.count * 3);
  const seam = new THREE.Color(C.rockSeam), face = new THREE.Color(C.rockFace), lit = new THREE.Color('#EC8A5E'), cool = new THREE.Color('#9C4A43'), c = new THREE.Color();
  const tint = 0.95 + rnd() * 0.1;
  // Colour per facet (smooth lighting, faceted paint) for a soft, hand-painted clay look.
  const a = new THREE.Vector3(), b = new THREE.Vector3(), e = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let tri = 0; tri < p.count; tri += 3) {
    a.fromBufferAttribute(p, tri); b.fromBufferAttribute(p, tri + 1); e.fromBufferAttribute(p, tri + 2);
    fn.crossVectors(b.clone().sub(a), e.clone().sub(a)).normalize();
    const facetTint = tint * (0.96 + rnd() * 0.08);
    for (let k = 0; k < 3; k++) {
      const i = tri + k;
      const t = (p.getY(i) + h / 2) / h;
      c.copy(seam).lerp(face, Math.min(1, t * 2.4));
      if (fn.y > 0.45) c.lerp(lit, Math.min(0.85, (fn.y - 0.45) * 1.8));
      if (fn.x > 0.45) c.lerp(cool, 0.18); // faces turned away from the sun
      col[i * 3] = c.r * facetTint; col[i * 3 + 1] = c.g * facetTint; col[i * 3 + 2] = c.b * facetTint;
    }
  }
  void nrm;
  g2.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g2;
}

export const rockMaterial = () => mat('#ffffff', { rough: 0.8, vertexColors: true, flat: false });
