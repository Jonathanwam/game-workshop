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
