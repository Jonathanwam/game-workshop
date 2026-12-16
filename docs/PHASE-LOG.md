# Phase log and evidence

Automated results and the parent's manual results are recorded separately. "Keyless" means the
fake provider; build, verification, promotion, supervision, and the game runtime are real in
every run.

## Phase 0. Establish the Windows project — done

Commands (clean checkout):

```
npm ci
npm run smoke:phase0
```

Evidence (2026-11-24): `SMOKE PASSED (4/4)`:

- fixture builds with the trusted recipe (2 files, ~0.4 s)
- fixture passes host verification: ready in ~160 ms, real movement 4 units, checkpoint round trip, probes, 262 colour groups in the rendered frame
- protocol: ready, pause holds the simulation (tick 4 -> 4 while paused), resume, structured events (`level_start`, `jump`)
- game renderer isolation: no `require`/`process`, no `window.workshop`, bridge exposes only `post,onMessage`, `https://` and `file://` fetches blocked

Spikes: local STT (whisper base.en 1.9 s / small.en 4.2 s for a 5 s clip via CLI), SAPI TTS through the C# helper, `safeStorage` (self-test in Parent Settings > Diagnostics), Job Object containment of a utility process and its grandchild (both terminated when the supervisor is killed).

## Phase 1. Keyless desktop slice — done

Commands: `npm test` (30 unit tests) and `npm run smoke` (full story, 34 checks, ~30 s).

Covered: double taps, duplicate events and duplicate Send, Play unavailable before a verified version, resume of a paused game, idempotent build submission, minimize during a build, stable state on reopen, failure preservation, interrupted builds, project state and version pointer, Parent Settings gating. Screenshots (app- and game-rendered) are written to `out/smoke/`.

Manual (parent): look at the app at normal scaling and resized; see `docs/MANUAL-TESTS.md`.

## Phases 2–3 (live). First real Claude builds — 2026-11-25

The parent ran the app with an Anthropic key (Claude Opus 5.5), voice input on whisper small.en and
the Kokoro voice. Three real builds, all verified and promoted on the first try; evidence pulled
from the app's own database and version folders (read-only):

| Game | Job | Wall time | Host checks |
|---|---|---|---|
| Splat City Escape v1 (new) | job_bdea9addd2eb47a6 | 6 min 52 s | movement, checkpoint, 4 game probes (chase, zippy dash, blaster splat, reach copter), non-blank frame, content check |
| Splat City Escape v2 ("make level 1 harder") | job_1ee92caf74b24c57 | 53 s | same + `level1_is_harder` (13 wobblers, 9 zippies) |
| Star Smasher v1 (new) | job_938a23eaa59443f1 | 8 min 2 s | movement, checkpoint, 3 probes (rock breaks up, moon shop upgrade, smash planets clears level) |

Game-rendered frames (`node scripts/capture.mjs <out> <version>/dist`, generic start/run poses):
`docs/live-builds/2026-11-25/`. Both games use the kit's renderer, lights, follow camera, HUD and
highlighter; Star Smasher also uses `mat`/`box`/`outline`. Neither uses the batching helpers.

Problems found and fixed:

- **Build cost was recorded as $0.** The worker stopped the agent as soon as it called `finish`,
  before the SDK's final cost report, and per-message usage was sent with `costUsd: 0`. The three
  builds read ~2.9 M input tokens (mostly cache reads) but only dialogue (~$0.20) counted towards
  the monthly limit. Now: input and cache tokens are priced per API message (cache reads 0.1x,
  writes 1.25x), output is estimated from content and reconciled with the SDK's `total_cost_usd`
  (the worker waits up to 20 s for it after `finish`); each job stores its usage total; and the
  SDK's `maxBudgetUsd` caps a build at the remaining monthly budget. Not yet re-verified live.
- **"Getting ready" for 3.4 minutes** before the first progress phrase (the model plans before
  its first `set_progress`). Real builders now show "Dreaming up your game" / "Looking at your
  game" as soon as they start.
- **Brief fields cut mid-phrase** (tone ended "…explosions and"). Fields are now shortened at a
  word boundary without a dangling joiner, and `tone` allows 160 characters.

Observed, not changed: whisper small.en took 4.6–6.7 s per child turn (base.en is ~1.2 s warm).

Automated after the fixes: typecheck clean, 47 unit tests, `npm run smoke` 39/39.

## Art kit for AI-built games — 2026-11-25

Reviewing the live builds showed that generated games inherit the kit's camera, lights and HUD
but build every character and building from scratch (Splat City: flat boxes on a very dark
street). New `game-kit/gw-art.js` (allowed by the build recipe, readable by the builder):

- `createWorld({ look })` / `setLook()`: nine bright presets (day, sunset, night, spooky, space,
  underwater, snow, desert, candy) with a gradient sky and stars.
- `makeCharacter`: kid (cap, bow, space suit), monster (googly eyes, horns, antenna), robot,
  animal (cat, bear, bunny, dog), blob; recolourable, outlined, with `animate()`.
- Scenery and props: ground surfaces, road, trees (6 kinds), rocks that fill their collision box,
  lamps, fence, cone, barrel, crate (highlight-ready), buildings (shop, house, tower; lit windows).
- Goals (pad, flag, portal, chest) and pickups (star, coin, gem, heart).
- `createBatcher({ vertexColors: true })` merges plain colours into one mesh: the gallery with 13
  characters dropped from ~600 to ~330 draw calls.

The starter (what every new game begins from) is now a little village built from the kit, and
GAME-KIT.md plus the authoring prompt tell the builder to start from the art kit. Gallery game:
`fixtures/games/kit-gallery` (`node scripts/capture.mjs <out> fixtures/games/kit-gallery`);
frames in `docs/kit/`. Smoke gained "kit starter builds and passes host verification" (40/40).
Not yet checked with a live Claude build.

## Phase 7. Windows installer — built 2026-11-29

`npm run dist` makes `dist/Game-Workshop-Setup-1.0.0.exe` (662 MB, unsigned, per-user NSIS): app,
unmodified Claude Agent SDK runtime, whisper base.en, Kokoro voice, and Microsoft's C++ runtime DLLs
(whisper.cpp needs them and a fresh PC may not have them). `npm run dist:test` runs the smoke story
inside the packaged app with throwaway data and a bare PATH: 41/41, including starting the real
Claude runtime with an invalid key and reaching the sign-in refusal. The archive test of the
installer passes and it holds no keys, databases or family paths. `--smoke` and `--capture` now only
run on throwaway data (`GW_DATA_DIR`). If whisper cannot start, listening falls back to Windows.

Not done here: installing on a second computer (the parent does this first on the laptop).

## Game Designer mode — 2026-12-04

A third helper style for older children (about 9 to 12), chosen in Parent Settings: a voice-only
design interview. No picture choices (the host strips any the model sends); the helper asks for more
detail after each answer, offers ideas only when asked, checks its understanding in design words,
teaches the idea behind each design question (goal, end, challenge, controls, difficulty, rewards,
look), reads the plan back and builds only after the child agrees. The plan appears on screen as
"Our game plan" in the child's words; the model sees 24 recent turns instead of 14 in this mode.
Automated: 51 unit tests, smoke 41/41 (keyless; the demo helper runs a short scripted interview).
Not yet tried with the real Claude dialogue: to be checked by the parent in the app.

## 1.1.0 — 2026-12-16

- Game Designer mode shows inspiration cards: two or three real, all-ages games to compare a
  mechanic or an art style, each with a picture from English Wikipedia. The model names the games;
  the host finds the article, prefers a gameplay screenshot, falls back only to the article's main
  image (never other files, which can be photos of people), downloads only from Wikimedia image
  hosts, blocks a list of mature games, caches results, and does not cache rate-limit errors. Only
  the game's name is sent. Parents can turn the pictures off. Checked live on 8 titles: 6 pictures
  (4 gameplay screenshots, 2 covers), 1 not found, 1 mature title blocked.
- Recording limit 20 s -> 30 s, with a countdown and a draining bar on the button.
- Greetings no longer say "an AI helper" aloud; a small "AI helper" tag under the robot keeps
  the AI disclosure on screen.
- README rewritten for a public repository.

Automated: 58 unit tests, smoke 43/43.
