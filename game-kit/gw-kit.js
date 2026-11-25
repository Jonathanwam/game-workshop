// Game Workshop kit: small, trusted Three.js helpers for a readable, finished-feeling game.
// Generated games may import it as './gw-kit.js'. Everything here is optional.
import * as THREE from 'three';

export function createRenderer({ background = '#9fd8ff', fog = null } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  if (fog) scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 400);
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  return { renderer, scene, camera, canvas: renderer.domElement };
}

export function addLights(scene, { sky = '#cfe9ff', ground = '#e6c9a0', sun = '#fff4dc', sunIntensity = 2.4, size = 40 } = {}) {
  const hemi = new THREE.HemisphereLight(sky, ground, 1.25);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(sun, sunIntensity);
  dir.position.set(12, 22, 10);
  dir.castShadow = true;
  dir.shadow.mapSize.set(2048, 2048);
  dir.shadow.camera.left = -size; dir.shadow.camera.right = size;
  dir.shadow.camera.top = size; dir.shadow.camera.bottom = -size;
  dir.shadow.camera.far = 120;
  dir.shadow.bias = -0.0005;
  dir.shadow.normalBias = 0.02;
  scene.add(dir, dir.target);
  return { hemi, sun: dir };
}

// Soft, toy-like material.
export function mat(color, { rough = 0.75, metal = 0, emissive = null, emissiveIntensity = 1 } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = emissiveIntensity; }
  return m;
}

export function box(w, h, d, material, { radius = 0 } = {}) {
  const geo = radius > 0 ? roundedBoxGeometry(w, h, d, radius) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

function roundedBoxGeometry(w, h, d, r) {
  const shape = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  r = Math.min(r, w / 2, d / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y); shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + d - r); shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  shape.lineTo(x + r, y + d); shape.quadraticCurveTo(x, y + d, x, y + d - r);
  shape.lineTo(x, y + r); shape.quadraticCurveTo(x, y, x + r, y);
  const bevel = Math.min(r * 0.6, h / 4);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.6, bevelSegments: 3, curveSegments: 4 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -h / 2 + bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

export function sphere(r, material, seg = 20) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(8, seg * 0.75 | 0)), material);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

export function cylinder(rt, rb, h, material, seg = 18) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

export function capsule(r, len, material) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 14), material);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

// A glowing outline used for host-requested highlights.
export function createHighlighter(scene) {
  let current = null;
  const group = new THREE.Group();
  scene.add(group);
  let t = 0;
  return {
    set(object3d) {
      group.clear();
      current = object3d || null;
      if (!current) return;
      const bbox = new THREE.Box3().setFromObject(current);
      const size = bbox.getSize(new THREE.Vector3()).multiplyScalar(1.08);
      const center = bbox.getCenter(new THREE.Vector3());
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)), new THREE.LineBasicMaterial({ color: '#5ff3ff', transparent: true, opacity: 0.95, depthTest: false }));
      const glow = new THREE.Mesh(new THREE.BoxGeometry(size.x * 1.04, size.y * 1.04, size.z * 1.04), new THREE.MeshBasicMaterial({ color: '#5ff3ff', transparent: true, opacity: 0.18, depthWrite: false }));
      edges.position.copy(center); glow.position.copy(center);
      edges.renderOrder = 10;
      group.add(glow, edges);
    },
    update(dt) {
      t += dt;
      const s = 1 + Math.sin(t * 5) * 0.03;
      group.scale.setScalar(1);
      for (const c of group.children) if (c.material) c.material.opacity = c.isLineSegments ? 0.75 + Math.sin(t * 5) * 0.25 : 0.12 + Math.sin(t * 5) * 0.06;
      return s;
    },
    get current() { return current; },
  };
}

// Heads-up display: level name and hearts, big and readable.
export function createHud() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;top:16px;left:16px;padding:10px 18px;border-radius:16px;background:rgba(20,24,40,.78);color:#fff;font:800 24px "Segoe UI",system-ui,sans-serif;display:flex;gap:14px;align-items:center;z-index:5;pointer-events:none;';
  const name = document.createElement('span');
  const hearts = document.createElement('span');
  hearts.style.cssText = 'color:#ff4d6d;letter-spacing:2px';
  el.append(name, hearts);
  document.body.appendChild(el);
  const banner = document.createElement('div');
  banner.style.cssText = 'position:fixed;left:50%;top:38%;transform:translate(-50%,-50%);padding:18px 34px;border-radius:22px;background:rgba(255,255,255,.92);color:#16213a;font:900 44px "Segoe UI",system-ui,sans-serif;display:none;z-index:6;pointer-events:none;box-shadow:0 10px 40px rgba(0,0,0,.25)';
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

// Dust puffs and sparkles.
export function createParticles(scene) {
  const parts = [];
  const geo = new THREE.SphereGeometry(0.12, 8, 6);
  return {
    puff(pos, color = '#f3e2c7', count = 6) {
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 }));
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

// Smooth third-person follow camera at a fixed 3/4 angle.
export function followCamera(camera, { offset = new THREE.Vector3(0, 11, 11), lookAhead = 2, smooth = 6 } = {}) {
  const target = new THREE.Vector3();
  const desired = new THREE.Vector3();
  return {
    snap(pos) { target.copy(pos); camera.position.copy(pos).add(offset); camera.lookAt(target.x, target.y + 0.8, target.z - lookAhead * 0.3); },
    update(dt, pos) {
      const k = 1 - Math.exp(-smooth * dt);
      target.lerp(pos, k);
      desired.copy(target).add(offset);
      camera.position.lerp(desired, k);
      camera.lookAt(target.x, target.y + 0.8, target.z - lookAhead * 0.3);
    },
  };
}

export function pickObject(camera, ndcX, ndcY, meshesById) {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  const list = [];
  for (const [id, obj] of meshesById) obj.traverse((o) => { if (o.isMesh) { o.userData.__gwId = id; list.push(o); } });
  const hit = ray.intersectObjects(list, false)[0];
  return hit ? hit.object.userData.__gwId : null;
}
