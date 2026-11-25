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
