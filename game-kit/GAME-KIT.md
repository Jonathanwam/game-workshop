# Game Workshop game kit (adapter protocol v1)

Every game is a Three.js ES module program with entry `src/main.js`. The trusted build recipe
bundles it with:

- `three` and `three/addons/...` (pinned Three.js, e.g. `three/addons/loaders/GLTFLoader.js`)
- `./gw-adapter.js` – **required**. The host's adapter. Always import it exactly like this from
  `src/main.js` (or `../gw-adapter.js` from a subfolder). You cannot modify it.
- `./gw-kit.js` – optional helpers (renderer, lights, rounded boxes, HUD, sounds, particles,
  follow camera, highlight outline, picking, batching).
- `./gw-art.js` – the art kit: ready-made original characters, trees, rocks, props, buildings,
  ground, goals, pickups, sky and lighting looks. **Start from it**; it is what makes a game look
  finished. You can read its source with `read_file kit/gw-art.js`.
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

Setup: `createRenderer({ background, fog, fov })` → `{ renderer, scene, camera, canvas }` ·
`addLights(scene, { sky, ground, sun })` → `{ hemi, sun, follow(focus) }` (call `lights.follow(cam.focus)`
every frame for crisp shadows around the player) · `followCamera(camera, { offset, aim })` →
`{ focus, snap(pos), update(dt, pos) }` (3/4 view looking toward -z).

Shapes (shared, cached geometry): `mat(color, { rough, metal, emissive, vertexColors, flat, unique })`
(materials are shared; pass `unique: true` to animate one) · `box(w, h, d, m, { radius })` (exact outer
size, rounded edges) · `sphere(r, m)` · `ellipsoid(w, h, d, m)` · `cylinder(rt, rb, h, m)` ·
`capsule(r, len, m)` · `lathe([[r, y], ...], m)` · `roundedBoxGeometry(w, h, d, r)` · `seeded(n)` (repeatable
random numbers) · `detailTexture({ base, patch, patch2, fleck, lines })` (soft seamless texture; set
`.repeat` in metres).

Performance: `createBatcher({ vertexColors: true })` → `add(mesh or group)`, then `build(parent)` merges static
scenery (with `vertexColors: true`, all plain colours become one mesh; glowing, see-through and textured parts stay separate) (use it for buildings, rocks, lamps, trees; keep pickable or animated objects
separate) · `mergeStatic(characterGroup)` merges a character's non-animated parts (keeps child groups
named `leg`/`arm`) · `disposeLevel(root)` frees a level's geometry but keeps shared kit geometry.
Target fewer than 450 draw calls in a busy frame.

Look: `outline(group, { thickness })` adds navy contour lines (use on characters, after `mergeStatic`) ·
`createHighlighter(scene)` → `{ set(object3d|null), update(dt) }` draws a cyan outline on the selected
object; give an object `userData.highlightProxy = mesh` to outline one simple shape instead of every part,
and `userData.onHighlight(on)` to light up details when selected · `PALETTE` (navy, cyan, gold, ...).

HUD and feel: `createHud()` → `{ set(levelName, health, max), banner(text, seconds), update(dt) }` ·
`createSfx()` → `{ jump, hurt, pickup, win, bump }` · `createParticles(scene)` → `{ puff(pos, color, n),
update(dt) }` · `pickObject(camera, ndcX, ndcY, Map<id, object3d>)`.

## Art kit (`./gw-art.js`)

```js
import { createWorld, groundPlane, makeRoad, makeCharacter, makeTree, makeRock, makeLamp, makeFence, makeCone,
  makeCrate, makeBarrel, makeBuilding, makeGoal, makePickup, LOOKS } from './gw-art.js';

const { renderer, scene, camera, canvas, lights, setLook } = createWorld({ look: 'night' });
```

- **Looks** (`createWorld({ look })`, later `setLook(name)` for a level with a different mood):
  `day`, `sunset`, `night`, `spooky`, `space`, `underwater`, `snow`, `desert`, `candy`. Each sets
  background, gradient sky (with stars where it fits), fog, light colours and exposure. They are
  tuned to stay bright: a "spooky night" level should use `spooky` or `night`, never a black scene.
  Pass an object to tweak one (`{ ...LOOKS.night, sun: '#D6F5C8' }`). Still call
  `lights.follow(cam.focus)` every frame.
- **Ground**: `groundPlane({ w, d, x, z, y, surface })` with surface `grass`, `paving`,
  `asphalt`, `sand`, `dirt`, `snow`, `mars`, `moon`, `seabed`, `candy`, `water` (optional `color`).
  `makeRoad({ length, width })` is a strip along z with kerbs and centre dashes.
- **Characters**: `makeCharacter({ kind, size, body, skin, accent, hat, eyes, ears, helmet })` →
  a group (feet at y = 0, facing -z) with `userData.animate(t, moving, dt)` (call it every frame
  in `render()`), `userData.height`, `userData.radius`. Kinds: `kid` (hero; `helmet: true` for a
  space suit, `hat: 'cap' | 'bow' | 'none'`), `monster` (silly zombies, goblins, aliens; googly
  eyes, reaching arms; `hat: 'tuft' | 'horns' | 'antenna'`), `robot`, `animal` (`ears: 'cat' |
  'bear' | 'bunny' | 'dog'`), `blob` (bouncy slime). Recolour them for each role: e.g. fast
  zombies `{ kind: 'monster', skin: '#A9D94A', body: '#7851B0' }`, big ones add `size: 1.6`.
  Move and turn the returned group yourself; animate() only moves parts inside it.
- **Nature and street**: `makeTree({ kind: 'round' | 'pine' | 'palm' | 'bush' | 'mushroom' |
  'candy', scale, seed, leaves })`, `makeRock({ w, h, d, seed, color })` (fills exactly w x h x d,
  good for blocking objects), `makeLamp({ glow })` (glow at night), `makeFence({ length })`,
  `makeCone()`, `makeBarrel()`.
- **Crate**: `makeCrate({ w, h, d, color, strap })` sits on the ground filling w x h x d; it has a
  clean highlight outline and corner lights that glow when highlighted (call `userData.tick(t)`).
- **Buildings**: `makeBuilding({ style: 'shop' | 'house' | 'tower', w, h, d, color, roof,
  litWindows, seed })` – recessed windows, doors, awnings, gable roofs. The front faces -z; rotate
  to face the street (`rotation.y = -Math.PI / 2` faces +x, `Math.PI / 2` faces -x, `Math.PI` faces
  the camera). Use `litWindows: true` in night looks.
- **Goals and pickups**: `makeGoal({ kind: 'pad' | 'flag' | 'portal' | 'chest', color, glow })`,
  `makePickup({ kind: 'star' | 'coin' | 'gem' | 'heart', color })`. Call `userData.tick(t)` each
  frame so they pulse, wave, spin and bob.

Everything static (buildings, trees, rocks that never move, lamps, fences, roads) goes through
one `createBatcher({ vertexColors: true })`; keep characters, crates, pickups and goals as their own
objects so they can animate and be highlighted. If the brief needs something the kit does not
have (a helicopter, a castle, a spaceship), build it from kit shapes (`box` with `radius`,
`sphere`, `capsule`, `cylinder`, `lathe`) in the same style: chunky rounded parts, 3–5 colours,
a navy `outline()` on characters and vehicles.

## Look and feel

- Bright toy-like colours, soft shadows, rounded shapes, readable silhouettes. A 3/4 follow camera
  (`followCamera`) where the player is about a fifth of the screen height.
- The world should feel like a place: ground with a surface, a sky, things along the edges of the
  play area (buildings, trees, rocks, fences), and a clear path to the goal.
- Give each role one clear colour (hero, each enemy type, pickups, goal) and keep it consistent.
- Glow (emissive) is for goals, pickups and lights only. Keep at least a little light everywhere:
  dark games must still be easy to read for a seven-year-old.
- Feedback for everything: particles and a sound for jumps, pickups, hits and wins; a banner for
  big moments. Keep it original.

## Example

The starter in your workspace (`src/main.js`) is a complete working example of this contract and
the art kit (a little village with a hero, a blob, stars, a crate and a flag). Reuse its structure.
