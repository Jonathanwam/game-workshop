# Game Workshop game kit (adapter protocol v1)

Every game is a Three.js ES module program with entry `src/main.js`. The trusted build recipe
bundles it with:

- `three` and `three/addons/...` (pinned Three.js, e.g. `three/addons/loaders/GLTFLoader.js`)
- `./gw-adapter.js` – **required**. The host's adapter. Always import it exactly like this from
  `src/main.js` (or `../gw-adapter.js` from a subfolder). You cannot modify it.
- `./gw-kit.js` – optional helpers (renderer, lights, rounded boxes, HUD, sounds, particles,
  follow camera, highlight outline, picking).
- your own files under `src/`. There is no npm, no network, and no other import.

Assets go under `assets/` (GLB/GLTF, PNG/JPG/WEBP, OGG/MP3/WAV, JSON) and load with relative URLs
such as `./assets/models/crate.glb`. No external URLs: the game runs offline in a sandbox.

## The adapter contract

```js
import * as THREE from 'three';
import { startGame } from './gw-adapter.js';

const gw = startGame({
  canvas,                         // the WebGL canvas
  levels: [{ id: 'city', name: 'City Streets' }],   // ids: lowercase-with-dashes
  checkpointSchema: 1,            // bump only when the checkpoint format changes
  step(dt, input) { ... },        // ALL gameplay: movement, physics, AI, collisions, scoring
  render() { ... },               // draw only; no gameplay changes here
  getState() { return { levelId, player: { x, y, z, yaw, grounded }, health, alive, cleared: [], unlocked: [] }; },
  listObjects() { return [{ id: 'crate-1', label: 'supply crate', kind: 'crate', position: [x, y, z], radius: 0.9, height: 1.2, blocking: true, interactable: false }]; },
  highlight(id) { ... },          // outline object id (null clears) – use createHighlighter from the kit
  exportCheckpoint() { return { schema: 1, levelId, pos: [x, y, z], ... }; },
  restoreCheckpoint(cp) { ...; return true; },   // return false for an incompatible checkpoint
  teleport({ x, z, yaw }) { ... },                // used by tests; place the player on the ground there
  loadLevel(id) { ... },                          // restart that level at its start
  pick(ndcX, ndcY) { return idOrNull; },          // optional: object under a click (kit: pickObject)
  probes: {                                       // optional game-defined smoke probes
    zombies_chase() { /* use step() directly */ return { ok: true, detail: '...' }; },
  },
});
loadLevel('city');
gw.ready();                       // call once the first level is built
```

The adapter runs the frame loop: it calls `step(1/60, input)` at a fixed rate unless the host has
paused the game, then `render()`. `input` is `{ left, right, up, down, jump, action }` from arrow
keys/WASD, Space (jump), Enter/E (action), or a gamepad. Never read the keyboard yourself.

Report gameplay events so the child can talk about "this thing":

```js
gw.event('collide', { objectId: 'crate-1', label: 'supply crate' });
gw.event('jump_blocked', { objectId: 'crate-1', label: 'supply crate', detail: 'jump too low' });
gw.event('hurt' | 'pickup' | 'level_start' | 'level_clear' | 'unlock' | 'defeat' | 'enemy_near' | 'checkpoint' | 'win' | 'jump', {...});
```

### Conventions the host's tests rely on

- **Yaw**: radians, `0` faces `-z` (into the screen); forward is `(-sin(yaw), -cos(yaw))`.
- **Input directions**: `up` moves toward `-z`, `down` toward `+z`, `left` toward `-x`, `right`
  toward `+x` (a fixed 3/4 camera looking down `-z` makes this natural).
- **Movement must happen in step()**. The host pauses the game and calls `simulate()`, which runs
  `step()` with scripted input; it requires the player to move at least 0.5 units in two
  directions within 40 frames from the level start.
- **Checkpoint round trip**: `restoreCheckpoint(exportCheckpoint())` must put the player back at the
  same position and level.
- **Jumps**: start a jump on the frame `input.jump` becomes true while grounded.
- **"Can pass" checks**: for a request like "let me jump over the crate", the host teleports the
  player in front of the object (on the side the child approached from), holds the direction
  toward it, presses jump once, and checks the player ends up past it. Keep blocking objects'
  `position`, `radius` and `height` in `listObjects()` accurate.
- **Stable ids**: object ids must stay the same across versions so requests about them still work.
- Keep at least one probe that exercises the core mechanic (e.g. enemies chase, the goal clears
  the level). Probes run from the level start with the game paused; they may call `step()`.
- **Failure is gentle**: lose a heart, flash, respawn nearby; refill hearts on defeat. No harsh
  game-over screens. Celebrate wins with a banner and a sound.

## Kit helpers (`./gw-kit.js`)

`createRenderer({ background, fog })` → `{ renderer, scene, camera, canvas }` ·
`addLights(scene, opts)` → `{ hemi, sun }` (move `sun.position`/`sun.target` with the player) ·
`mat(color, { rough, metal, emissive })` · `box(w, h, d, material, { radius })` ·
`sphere(r, m)` · `cylinder(rt, rb, h, m)` · `capsule(r, len, m)` ·
`createHighlighter(scene)` → `{ set(object3d|null), update(dt) }` ·
`createHud()` → `{ set(levelName, health, max), banner(text, seconds), update(dt) }` ·
`createSfx()` → `{ jump, hurt, pickup, win, bump }` ·
`createParticles(scene)` → `{ puff(pos, color, n), update(dt) }` ·
`followCamera(camera, { offset })` → `{ snap(pos), update(dt, pos) }` ·
`pickObject(camera, ndcX, ndcY, Map<id, object3d>)`.

## Look and feel

Bright toy-like colours, soft shadows, rounded shapes, readable silhouettes, a 3/4 follow camera,
big HUD text, particles and small sounds for feedback. Make characters from primitives (or Blender
props when available): a round head, big eyes, and a clear colour per role. Use emissive glow for
goals and pickups. Keep it original.

## Example

The starter in your workspace (`src/main.js`) is a complete working example of this contract.
