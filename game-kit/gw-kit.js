// Game Workshop kit: small, trusted Three.js helpers for a readable, finished-feeling game.
// Generated games may import it as './gw-kit.js'. Everything here is optional.
//
// Look: bright toy-like plastic, warm key light with a cool fill, soft grounded shadows, navy
// contour outlines on characters, a cyan highlight shell for selected objects.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PALETTE = {
  navy: '#182542', navyDark: '#10172D', cream: '#F5EAD3', gold: '#FFBE27', goldLight: '#FFF099',
  cyan: '#64F4FF', padBlue: '#129BE1', padNavy: '#334261', red: '#E94938', blue: '#2869E8', yellow: '#FFC432',
};

// ---------------------------------------------------------------------------------------------
// Renderer, lights, camera
// ---------------------------------------------------------------------------------------------
export function createRenderer({ background = '#9fd8ff', fog = null, fov = 40, pixelRatio = 1.5 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  if (fog) scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
  const camera = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, 0.1, 160);
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  return { renderer, scene, camera, canvas: renderer.domElement };
}

// Warm key + cool fill. Call lights.follow(focus) each frame to keep crisp shadows around the
// action (the shadow box follows the player and snaps to shadow texels, so edges do not swim).
export function addLights(scene, { sky = '#DCEBFF', ground = '#D1B49C', sun = '#FFE3BC', sunIntensity = 2.2, hemiIntensity = 1.45, size = 18, mapSize = 2048 } = {}) {
  const hemi = new THREE.HemisphereLight(sky, ground, hemiIntensity);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(sun, sunIntensity);
  dir.position.set(-10, 22, 7);
  dir.castShadow = true;
  dir.shadow.mapSize.set(mapSize, mapSize);
  dir.shadow.camera.left = -size; dir.shadow.camera.right = size;
  dir.shadow.camera.top = size + 2; dir.shadow.camera.bottom = -(size + 2);
  dir.shadow.camera.near = 1; dir.shadow.camera.far = 65;
  dir.shadow.bias = -0.00025;
  dir.shadow.normalBias = 0.025;
  dir.shadow.radius = 1.5;
  scene.add(dir, dir.target);
  const offset = new THREE.Vector3(-10, 22, 7);
  const texel = (size * 2) / mapSize;
  return {
    hemi, sun: dir,
    follow(focus) {
      // Snap along world X/Z in texel steps (close enough to light-space for a fixed sun).
      const tx = Math.round(focus.x / texel) * texel;
      const tz = Math.round((focus.z - 6) / texel) * texel;
      dir.target.position.set(tx, 0, tz);
      dir.position.set(tx + offset.x, offset.y, tz + offset.z);
    },
  };
}

// Smooth 3/4 follow camera looking toward -z. `aim` is the look-at point relative to the feet.
export function followCamera(camera, { offset = new THREE.Vector3(0.55, 9.0, 11.1), aim = new THREE.Vector3(0, 0.9, -1.6), smooth = 8, smoothY = 3, lookAhead } = {}) {
  if (lookAhead !== undefined) aim = new THREE.Vector3(0, 0.8, -lookAhead * 0.3);
  const focus = new THREE.Vector3();
  const look = new THREE.Vector3();
  const place = () => { camera.position.copy(focus).add(offset); look.copy(focus).add(aim); camera.lookAt(look); };
  return {
    focus,
    snap(pos) { focus.copy(pos); place(); },
    update(dt, pos) {
      const k = 1 - Math.exp(-smooth * dt), ky = 1 - Math.exp(-smoothY * dt);
      focus.x += (pos.x - focus.x) * k; focus.z += (pos.z - focus.z) * k; focus.y += (pos.y - focus.y) * ky;
      place();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Materials and shapes
// ---------------------------------------------------------------------------------------------
const matCache = new Map();
// Soft, toy-like material. Materials are shared by default (pass unique: true to animate one).
export function mat(color, { rough = 0.55, metal = 0, emissive = null, emissiveIntensity = 1, vertexColors = false, flat = false, unique = false, map = null, transparent = false, opacity = 1 } = {}) {
  const key = !unique && !map && `${color}|${rough}|${metal}|${emissive}|${emissiveIntensity}|${vertexColors}|${flat}|${transparent}|${opacity}`;
  if (key && matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, vertexColors, flatShading: flat, map, transparent, opacity });
  if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = emissiveIntensity; }
  if (key) matCache.set(key, m);
  return m;
}

const geoCache = new Map();
export function cached(key, make) {
  if (!geoCache.has(key)) { const g = make(); g.userData.shared = true; geoCache.set(key, g); }
  return geoCache.get(key);
}

// Exact outer size w x h x d with rounded edges (radius r), centred on the origin.
export function roundedBoxGeometry(w, h, d, r) {
  r = Math.max(0.001, Math.min(r, w / 2 - 0.001, d / 2 - 0.001, h / 2 - 0.001));
  const bevel = r;
  const iw = w - 2 * bevel, id = d - 2 * bevel;
  const shape = new THREE.Shape();
  const cr = Math.min(r, iw / 2, id / 2) * 0.999;
  const x = -iw / 2, y = -id / 2;
  shape.moveTo(x + cr, y);
  shape.lineTo(x + iw - cr, y); shape.quadraticCurveTo(x + iw, y, x + iw, y + cr);
  shape.lineTo(x + iw, y + id - cr); shape.quadraticCurveTo(x + iw, y + id, x + iw - cr, y + id);
  shape.lineTo(x + cr, y + id); shape.quadraticCurveTo(x, y + id, x, y + id - cr);
  shape.lineTo(x, y + cr); shape.quadraticCurveTo(x, y, x + cr, y);
  const depth = Math.max(0.001, h - 2 * bevel);
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 4 });
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
  geo.computeVertexNormals();
  return geo;
}

function shadowed(m) { m.castShadow = true; m.receiveShadow = true; return m; }

export function box(w, h, d, material, { radius = 0 } = {}) {
  const geo = radius > 0 ? cached(`rb${w}|${h}|${d}|${radius}`, () => roundedBoxGeometry(w, h, d, radius)) : cached(`b${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
  return shadowed(new THREE.Mesh(geo, material));
}
export function sphere(r, material, seg = 20) { return shadowed(new THREE.Mesh(cached(`s${r}|${seg}`, () => new THREE.SphereGeometry(r, seg, Math.max(8, seg * 0.75 | 0))), material)); }
export function ellipsoid(sx, sy, sz, material, seg = 22) { const m = sphere(1, material, seg); m.scale.set(sx / 2, sy / 2, sz / 2); return m; }
export function cylinder(rt, rb, h, material, seg = 18) { return shadowed(new THREE.Mesh(cached(`c${rt}|${rb}|${h}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg)), material)); }
export function capsule(r, len, material) { return shadowed(new THREE.Mesh(cached(`cap${r}|${len}`, () => new THREE.CapsuleGeometry(r, len, 6, 14)), material)); }
export function lathe(points, material, seg = 24, key = null) {
  const make = () => new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), seg);
  return shadowed(new THREE.Mesh(key ? cached(`l${key}`, make) : make(), material));
}

// Seeded random numbers, so levels look the same every time.
export function seeded(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

// A soft, seamless detail texture (patches + flecks) for asphalt, dust or grass.
export function detailTexture({ base = '#565D76', patch = '#5f6780', patch2 = '#4f566c', fleck = '#6a7290', seed = 7, size = 128, lines = null } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const rnd = seeded(seed);
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  const clear = (hex) => { const c = new THREE.Color(hex); return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},0)`; };
  const blob = (color, n, rmin, rmax, alpha) => {
    for (let i = 0; i < n; i++) {
      const x = rnd() * size, y = rnd() * size, r = rmin + rnd() * (rmax - rmin);
      for (const [ox, oy] of [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size], [size, size], [-size, -size], [size, -size], [-size, size]]) {
        const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        grd.addColorStop(0, color); grd.addColorStop(1, clear(color));
        g.globalAlpha = alpha; g.fillStyle = grd; g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
      }
    }
  };
  blob(patch, 7, size * 0.2, size * 0.45, 0.35);
  blob(patch2, 6, size * 0.15, size * 0.35, 0.3);
  g.globalAlpha = 0.25; g.fillStyle = fleck;
  for (let i = 0; i < size * 1.2; i++) g.fillRect(rnd() * size, rnd() * size, 1, 1);
  if (lines) {
    g.globalAlpha = 1; g.strokeStyle = lines.color; g.lineWidth = lines.width ?? 1.5;
    for (let i = 0; i <= lines.cols; i++) { const x = (i * size) / lines.cols; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, size); g.stroke(); }
    for (let i = 0; i <= lines.rows; i++) { const y = (i * size) / lines.rows; g.beginPath(); g.moveTo(0, y); g.lineTo(size, y); g.stroke(); }
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------------------------------------
// Static batching: merge many decorative meshes into one draw call per material.
// ---------------------------------------------------------------------------------------------
// vertexColors: true also merges every plain, opaque, untextured, non-glowing material into ONE
// vertex-coloured mesh (much fewer draw calls; per-part roughness becomes one shared value).
const vcMats = new Map();
function vcMaterial(rough) {
  const k = rough.toFixed(2);
  if (!vcMats.has(k)) vcMats.set(k, new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: rough, metalness: 0 }));
  return vcMats.get(k);
}
function plainColour(m) {
  return m && m.isMeshStandardMaterial && !m.map && !m.transparent && !m.vertexColors && !m.userData.noOutline && !m.userData.keep && (!m.emissive || m.emissiveIntensity === 0 || m.emissive.getHex() === 0) && m.metalness < 0.3;
}

export function createBatcher({ vertexColors = false, rough = 0.55 } = {}) {
  const groups = new Map();
  const tmp = new THREE.Matrix4();
  return {
    // Add a mesh (or every mesh in a group) using its current world transform.
    add(object, { cast = true, receive = true, relativeTo = null } = {}) {
      object.updateMatrixWorld(true);
      object.traverse((o) => {
        if (!o.isMesh || o.userData.isOutline || o.isInstancedMesh) return;
        const vc = vertexColors && plainColour(o.material);
        const key = vc ? `vc|${cast}|${receive}` : `${o.material.uuid}|${cast}|${receive}`;
        if (!groups.has(key)) groups.set(key, { material: vc ? vcMaterial(rough) : o.material, cast, receive, geos: [] });
        let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
        if (vc) {
          const n = g.attributes.position.count, c = o.material.color, col = new Float32Array(n * 3);
          const src = g.attributes.color;
          for (let i = 0; i < n; i++) col.set(src ? [src.getX(i) * c.r, src.getY(i) * c.g, src.getZ(i) * c.b] : [c.r, c.g, c.b], i * 3);
          g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        }
        tmp.copy(o.matrixWorld);
        if (relativeTo) tmp.premultiply(relativeTo);
        g.applyMatrix4(tmp);
        groups.get(key).geos.push(g);
      });
    },
    // Build merged meshes into parent; returns them.
    build(parent) {
      const out = [];
      for (const { material, cast, receive, geos } of groups.values()) {
        const withColor = geos.some((g) => g.attributes.color);
        if (withColor) for (const g of geos) if (!g.attributes.color) {
          const n = g.attributes.position.count; const c = new Float32Array(n * 3).fill(1);
          g.setAttribute('color', new THREE.BufferAttribute(c, 3));
        }
        if (!withColor) for (const g of geos) if (g.attributes.color) g.deleteAttribute('color');
        const merged = mergeGeometries(geos, false);
        geos.forEach((g) => g.dispose());
        if (!merged) continue;
        const m = new THREE.Mesh(merged, material);
        m.castShadow = cast; m.receiveShadow = receive;
        m.userData.batched = true;
        parent.add(m);
        out.push(m);
      }
      groups.clear();
      return out;
    },
  };
}

// Merge a character's non-animated meshes per material (keeps pivots named in `keep` separate).
export function mergeStatic(group, keep = ['leg', 'arm'], { vertexColors = false, rough = 0.5 } = {}) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const batch = createBatcher({ vertexColors, rough });
  for (const child of [...group.children]) {
    if (keep.includes(child.name)) continue;
    batch.add(child, { relativeTo: inv });
    group.remove(child);
  }
  batch.build(group);
  return group;
}

// ---------------------------------------------------------------------------------------------
// Outlines and highlight
// ---------------------------------------------------------------------------------------------
const hullMats = new Map();
function hullMaterial(color, thickness, opacity = 1) {
  const key = `${color}|${thickness}|${opacity}`;
  if (hullMats.has(key)) return hullMats.get(key);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uThick = { value: thickness };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uThick;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(normal) * uThick;');
  };
  m.customProgramCacheKey = () => `hull${thickness}`;
  hullMats.set(key, m);
  return m;
}

// Navy contour lines around a character: back-face hulls pushed out along normals.
export function outline(object3d, { thickness = 0.022, color = PALETTE.navy } = {}) {
  const meshes = [];
  object3d.traverse((o) => { if (o.isMesh && !o.userData.noOutline && !o.material.userData.noOutline && !o.userData.isOutline) meshes.push(o); });
  for (const o of meshes) {
    const s = o.getWorldScale(new THREE.Vector3());
    const avg = (s.x + s.y + s.z) / 3 || 1;
    const hull = new THREE.Mesh(o.geometry, hullMaterial(color, +(thickness / avg).toFixed(4)));
    hull.userData.isOutline = true;
    hull.raycast = () => {};
    o.add(hull);
  }
  return object3d;
}

// Cyan highlight shell for a selected object; follows the object (it is attached to its meshes).
export function createHighlighter(_scene) {
  let current = null;
  let shells = [];
  const material = new THREE.MeshBasicMaterial({ color: '#12DFFF', side: THREE.BackSide, transparent: true, opacity: 1, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uThick = { value: 0.11 };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uThick;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(normal) * uThick;');
  };
  material.customProgramCacheKey = () => 'gwhighlight';
  let t = 0;
  const clear = () => { for (const s of shells) s.parent && s.parent.remove(s); shells = []; if (current && current.userData.onHighlight) current.userData.onHighlight(false); };
  return {
    set(object3d) {
      clear();
      current = object3d || null;
      if (!current) return;
      const targets = [];
      if (current.userData.highlightProxy) targets.push(current.userData.highlightProxy);
      else current.traverse((o) => { if (o.isMesh && !o.userData.isOutline && !o.userData.noHighlight) targets.push(o); });
      for (const o of targets) {
        const shell = new THREE.Mesh(o.geometry, material);
        shell.userData.isOutline = true;
        shell.raycast = () => {};
        shell.renderOrder = 5;
        o.add(shell);
        shells.push(shell);
      }
      if (current.userData.onHighlight) current.userData.onHighlight(true);
    },
    update(dt) {
      t += dt;
      material.opacity = 0.88 + Math.sin(t * 3.2) * 0.12;
      if (current && !current.parent) { clear(); current = null; }
    },
    get current() { return current; },
  };
}

// ---------------------------------------------------------------------------------------------
// HUD, sound, particles, picking
// ---------------------------------------------------------------------------------------------
// Heads-up display: level name and hearts, big and readable.
export function createHud() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;top:16px;left:16px;padding:10px 18px;border-radius:16px;background:rgba(20,24,40,.8);color:#fff;font:800 26px "Segoe UI",system-ui,sans-serif;display:flex;gap:14px;align-items:center;z-index:5;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.25)';
  const name = document.createElement('span');
  const hearts = document.createElement('span');
  hearts.style.cssText = 'color:#ff4d6d;letter-spacing:3px;text-shadow:0 2px 0 #9b1c3a';
  el.append(name, hearts);
  document.body.appendChild(el);
  const banner = document.createElement('div');
  banner.style.cssText = 'position:fixed;left:50%;top:38%;transform:translate(-50%,-50%);padding:18px 34px;border-radius:22px;background:rgba(255,255,255,.94);color:#16213a;font:900 44px "Segoe UI",system-ui,sans-serif;display:none;z-index:6;pointer-events:none;box-shadow:0 10px 40px rgba(0,0,0,.25)';
  document.body.appendChild(banner);
  let bannerTimer = 0;
  return {
    set(levelName, health, maxHealth = 3) {
      name.textContent = levelName;
      hearts.textContent = '❤'.repeat(Math.max(0, health)) + '♡'.repeat(Math.max(0, maxHealth - health));
    },
    banner(text, seconds = 2.2) { banner.textContent = text; banner.style.display = 'block'; bannerTimer = seconds; },
    update(dt) { if (bannerTimer > 0) { bannerTimer -= dt; if (bannerTimer <= 0) banner.style.display = 'none'; } },
  };
}

// Tiny synthesized sound effects (no audio files needed).
export function createSfx() {
  let ctx = null;
  const ensure = () => { if (!ctx) { try { ctx = new AudioContext(); } catch { ctx = null; } } return ctx; };
  function tone(freq, dur, type = 'sine', vol = 0.15, slide = 0) {
    const c = ensure(); if (!c) return;
    const o = c.createOscillator(); const g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, c.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), c.currentTime + dur);
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + dur);
  }
  return {
    jump: () => tone(420, 0.18, 'square', 0.06, 380),
    hurt: () => tone(220, 0.3, 'sawtooth', 0.08, -140),
    pickup: () => { tone(660, 0.1, 'triangle', 0.1); setTimeout(() => tone(990, 0.14, 'triangle', 0.1), 90); },
    win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.12), i * 120)),
    bump: () => tone(140, 0.12, 'square', 0.06, -40),
  };
}

// Dust puffs and sparkles (pooled; shared geometry).
export function createParticles(scene) {
  const parts = [];
  const geo = new THREE.SphereGeometry(0.12, 8, 6);
  return {
    puff(pos, color = '#f3e2c7', count = 6) {
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
        m.position.copy(pos);
        const v = new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5 + 0.5, (Math.random() - 0.5) * 2);
        scene.add(m);
        parts.push({ m, v, life: 0.6 });
      }
    },
    update(dt) {
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        p.m.position.addScaledVector(p.v, dt);
        p.v.y -= 3 * dt;
        p.m.material.opacity = Math.max(0, p.life / 0.6) * 0.8;
        p.m.scale.setScalar(1 + (0.6 - p.life) * 1.5);
        if (p.life <= 0) { scene.remove(p.m); p.m.material.dispose(); parts.splice(i, 1); }
      }
    },
  };
}

export function pickObject(camera, ndcX, ndcY, meshesById) {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  const list = [];
  for (const [id, obj] of meshesById) obj.traverse((o) => { if (o.isMesh && !o.userData.isOutline) { o.userData.__gwId = id; list.push(o); } });
  const hit = ray.intersectObjects(list, false)[0];
  return hit ? hit.object.userData.__gwId : null;
}

// Disposes geometries a level owns (shared kit geometries are kept).
export function disposeLevel(root) {
  root.traverse((o) => { if (o.geometry && !o.geometry.userData.shared && !o.userData.isOutline) o.geometry.dispose(); });
}
