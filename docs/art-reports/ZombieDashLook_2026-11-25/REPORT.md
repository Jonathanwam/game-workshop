# Zombie Dash look + shared kit look: report

Result: **BELOW BAR after 3 rounds** (pass bar 8.5 overall, no category below 7.5). The parent decides
whether to accept it or run another pass.

| Round | Overall | Form | Materials | Integration | Mockup | Readability |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| r1 | 6.8 | 7.0 | 6.9 | 5.9 | 6.5 | 7.6 |
| r2 | 7.5 | 7.3 | 7.1 | 7.8 | 6.8 | 8.5 |
| r3 | 7.6 | 7.6 | 7.2 | 7.7 | 6.9 | 8.6 |

Planner and reviewer: Codex (gpt-6.2-sol); no fallback rounds. Implementer: Opus 5.5 (main session, one lane:
the fixture and kit share files).

## What changed
- Kit (`game-kit/gw-kit.js`, inherited by every generated game): lower 3/4 follow camera (FOV 40), warm key +
  cool fill with a shadow box that follows the player, exact-size rounded boxes, shared geometry/material
  caches, static batching (`createBatcher`, `mergeStatic`), navy character outlines, a cyan highlight outline
  with proxy support, seamless detail textures, lathe/ellipsoid helpers.
- Fixture (`fixtures/games/zombie-dash/src/art.js` + `main.js`): new hero (city and astronaut), fast and big
  zombies with bent-elbow reaches, storefronts with recessed windows, sills, awnings and doors, lamps, trees,
  textured road/sidewalks, a park at the street end, Mars boulder walls fitted to their collision boxes,
  dusty two-scale ground, compact habitat with airlock, dish and landing, crate with straps, lid seam and
  corner lights, barrel, star pickups, beveled exit pad with cyan rim.
- Gameplay, collision boxes, ids, checkpoints, and probes are unchanged.

## Measurements
Draw calls per frame (shadow pass included): city 145-312, Mars 178-266 (target <= 450).
`npm test` 45/45, `npm run smoke` 39/39 (crate jump expectation, ambiguous reference, checkpoints).

## Open fixes from the last review (not done)
Squatter, broader canyon boulders; a single crate contour (the outline still shows inner traces from above);
softer shadow edges and satin highlights on plastics; deeper window reveals and curved awning ends; arched
habitat doorway; slightly closer camera (hero ~15% of frame height vs ~21% in the mockup); more saturated pad face.

## Parent's tests
Play City Streets and Mars Base in the app: is everything readable while moving, do the zombies look
silly-not-scary, does the crate highlight read when you talk about "this thing", and does it run smoothly?
