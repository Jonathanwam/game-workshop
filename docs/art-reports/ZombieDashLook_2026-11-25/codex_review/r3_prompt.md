You are the art-quality reviewer for a stylized 3D game. An implementer has just built a redesign. Judge the AFTER captures against the MOCKUP (the quality bar) and the BEFORE captures. Be demanding but fair: an indie game targeting a polished stylized look, not photorealism. AFTER captures may be Blender renders of the game's assets (the Unity integration comes after a pass); judge the art, not renderer differences.

Attached images, in this order: mockup images, then BEFORE captures (before/*), then AFTER captures for this round. File names are listed below; the same camera names are used before and after.

Generic hard rules (flag any breach as a blocker): no z-fighting; no floating or sinking contact; walkable surfaces must look walkable where collision is, and vice versa; the area's gameplay readability must be kept.

Score 0-10: Form & silhouette; Materials & palette; Integration & contact (joins, grounding, seams); Match to mockup quality bar; Readability & gameplay clarity. Then an overall score. PASS means overall >= 8.5 and no category below 7.5.

Answer in this format:
VERDICT: PASS or FAIL
OVERALL: x.x
SCORES: form x.x | materials x.x | integration x.x | mockup x.x | readability x.x
TOP FIXES (ordered, max 8, each concrete and buildable, naming the camera/image where you see it):
1. ...
WHAT IS GOOD (max 4 bullets)
Do not edit any files.

Project hard rules (breaches are blockers):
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

Item contract (context):
# Item: Zombie Dash look + shared kit look

## Scope
Raise the presentation of the fixture game (City Streets, Mars Base) to the family's mockups
(`codex_design/ref_family_mockup_*.png`): bright cartoon 3/4 view, rounded toy-like buildings and
props, cute expressive characters, glowing goal pad, a clear highlight outline. Improvements that
belong in the shared kit (`game-kit/gw-kit.js`: lighting, materials, camera framing, highlight,
helpers) should go there so every generated game inherits them.

## Parent's words
"Polish art first" (after seeing the first in-app screenshots).

## Found problems (orchestrator)
- Camera nearly overhead and too close: little sense of place, the hero reads as a small blob seen from behind.
- City: buildings are flat slabs cut off at the frame edge; awnings float as flat stripes; no facades, doors, or windows visible; road and sidewalk flat and untextured.
- Mars: canyon walls are rows of identical faceted dodecahedrons; ground is one flat orange; dome base intersects rocks; nothing reads as "Mars base".
- Characters: hero is primitive, small, little face; zombies OK-ish but flat colours, no outline.
- Highlight: thin grey wireframe box, barely visible.
- Lighting: flat, no rim/contrast, shadows heavy and blocky in places.

## Constraints
See `.claude/visual-polish.md`. In particular: collision boxes stay where they are (crate 1.8x1.2x1.8 at
(0,-32); narrow canyon walls leave ~0.6 m beside the crate so it cannot be walked around; cones 0.8x0.95x0.8),
procedural Three.js only, performance budget, no text in the world, stable ids.

## Done means
Overall review >= 8.5/10 with no category below 7.5 (or 3 rounds), captures at the same six poses,
and `npm test` + `npm run smoke` still passing.
Images: codex_design/mockup_city_zombies.png
codex_design/mockup_mars_base.png
codex_design/mockup_mars_crate_highlight.png
codex_design/ref_family_mockup_city.png
codex_design/ref_family_mockup_mars.png
before/city_pad.jpg
before/city_start.jpg
before/city_zombies.jpg
before/mars_base.jpg
before/mars_canyon.jpg
before/mars_crate_highlight.jpg
r3/city_pad.jpg
r3/city_start.jpg
r3/city_zombies.jpg
r3/mars_base.jpg
r3/mars_canyon.jpg
r3/mars_crate_highlight.jpg
