# Visual polish rules: Game Workshop

Engine: Three.js 0.187 (pinned), procedural meshes built in JavaScript. No Unity. The "integration"
step of the polish loop is the game/kit source itself; Blender is optional (vetted prop recipe in
`recipes/blender_prop.py`) and must never be required for the base game to look good.

## Hard art rules (breaches are blockers)
- Original content only: no recognizable characters, brands, logos, or copies of existing games.
- Made for a seven-year-old: friendly, bright, cute; zombies are silly-spooky, never gory.
- No readable text or signs in the 3D world (the HUD is separate DOM).
- Collision matches visuals: every blocking object's look must fit its axis-aligned box in code
  (`addObstacle(... w, h, d, x, z)`); nothing visible blocks where there is no box, and no box is invisible.
- Gameplay readability first: the player, zombies, the crate, stars, and the exit pad must read
  instantly from the play camera; the supply crate stays 1.8 x 1.2 x 1.8 m at (0, -32) and must look jumpable-over.
- Camera stays a 3/4 follow camera looking toward -z; "up" input moves toward -z.
- Stable object ids, `listObjects()`, the adapter contract and deterministic `step()` must not change.
- Performance: runs smoothly in the in-app browser view on a mid-range PC: target < 600 draw calls,
  share geometries/materials, instancing for repeats, shadow map 2048 max.

## Standing checks
- `node scripts/capture.mjs <dir>` writes game-rendered frames at fixed poses (city_start,
  city_zombies, city_pad, mars_canyon, mars_crate_highlight, mars_base).
- `npm test` and `npm run smoke` must pass after a change (smoke verifies movement, probes, the crate
  jump expectation, and checkpoints).

## Files
- Fixture game: `fixtures/games/zombie-dash/src/main.js` (levels, characters, props).
- Shared kit inherited by generated games: `game-kit/gw-kit.js` (renderer, lights, materials, HUD, camera, highlight).
- Reports: `docs/art-reports/<Item>_<date>/`.
