# Game Workshop implementation plan

Build a Windows desktop app where a child can describe an original game aloud, make creative choices with an AI, play a verified build in the same window, and ask for changes from inside the game. The first release is for one family on one Windows PC. Design the provider settings and installer so the app could later be shared for free as a tool parents use alongside their children with their own API keys.

## Product decisions

- **Three.js is the default for new games.** Opus 5.5 chooses the implementation, mechanics, dependencies from the supported toolchain, and asset workflow. Keep the chosen stack stable across routine revisions. Use Blender when it materially improves the game, including Three.js games. Consider another runtime only when it offers something the project needs and can deliver the same play, pause, context, and verification experience. Unity is an optional later integration.
- **Claude Opus 5.5 is the initial Claude model.** The parent chooses the provider and model in settings. Build the complete Claude path first, followed by an OpenAI API option for both dialogue and game authoring. Pin the provider, model, and effective instructions for each build when it is queued. Provider switches apply to future turns and keep the project and its design history. [Claude Opus 5.5 model documentation](https://platform.claude.com/docs/en/models/opus-5-5/overview)
- **Voice comes first.** First tap starts recording. Second tap sends. Play an immediate cue for each state transition and read the assistant’s reply aloud. Keep the written reply, replay button, and meaningful picture choices available. Use short replies that are natural to hear and comfortable to read. No reading is required for the core flow.
- **Creative conversation precedes building.** Ask one concrete question at a time. Explain unfamiliar concepts in plain language. Offer examples or picture choices and accept an answer outside those choices. Invite the child to expand an idea when that choice changes the game, and accept “you pick.” Start the build when there is a clear playable loop and the meaningful choices are made or delegated. Use a brief spoken recap. A small, clear revision can proceed directly.
- **Play stays in the workshop.** Keep the sidebar visible, with Tap to talk and a clear route back. Taking the mic pauses the game and captures the current moment. A verified update returns the child to the associated checkpoint when compatible. Preserve the prior playable version through any failure.
- **Routine builds run without child-facing approvals.** Use the Windows permissions available to the normal app account. The parent enables tools and handles any required install, license, authentication, or elevation. No child-facing stop control during a build. Closing/minimizing the window leaves the job running and returning from the taskbar shows the current state. Task Manager can terminate the supervisor and its local build processes.

## Desktop design references

| Reference | Intended behavior |
| --- | --- |
| [Desktop conversation](mockups/01-desktop-conversation.png) | Wide desktop layout with room for a short spoken reply, a large Hear it again button, a dominant microphone action, and optional picture choices. |
| [In-app play](mockups/02-in-app-play.png) | Large embedded game with the workshop sidebar and Back to workshop. Apply the later decision to show Tap to talk in the idle play sidebar too. |
| [Talking from a paused game](mockups/03-talk-during-play.png) | The current scene stays visible, an identified obstacle can be highlighted, and the sidebar holds the conversational reply, replay, mic, and resume actions. |
| [Build and ready states](mockups/04-build-and-ready-reference.png) | Use the middle and right panels for progress and Play hierarchy. Translate them to the approved wide desktop layout. |
| [Voice states](mockups/05-voice-state-reference.png) | Use the icon, waveform, and button changes as state cues in the desktop layout. The mic and Send share a consistent position. |

Treat the mockups as visual direction. Illustrative game art shows the intended presentation quality. Keep status cues accessible through sound, visible text, and icons. Give main actions keyboard focus, clear focus indicators, and consistent placement. Use short spoken recovery messages for silence, missing microphones, and provider interruptions. Keep raw build output in parent diagnostics. Test at ordinary Windows display scaling and with the window resized.

## Architecture and interfaces

Use Electron with TypeScript and a bundled Chromium renderer. Start with React and Vite for the desktop UI unless the existing repository provides an equivalent. Use a pinned Three.js starter and a trusted build recipe for generated games. Select and pin current compatible versions during Phase 0. Electron Forge is a candidate for packaging. [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security) · [Three.js repository](https://github.com/mrdoob/three.js) · [Electron Forge](https://www.electronforge.io/)

- **Desktop host.** The main process owns settings, provider credentials, project storage, lifecycle, and narrow, typed IPC. Keep the bundled workshop UI and the generated game in separate rendering contexts. A `WebContentsView` is a candidate for the game. Use a sandboxed game renderer, dedicated session and game origin, restricted navigation and network access, and no Node integration or workshop IPC. Validate message source, payload, active game instance, and build ID. If a bridge is needed, expose only the fixed game protocol through a trusted wrapper or minimal sandboxed preload. [Electron WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view) · [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security)
- **Speech.** Capture only while the mic is active. Start with an on-device STT adapter such as `whisper.cpp` and an installed Windows TTS voice. Parent setup can test the microphone and voice. Keep speech adapters replaceable and measure recognition with the intended child before considering a cloud fallback. Discard raw recordings after transcription or failure. Audio cues provide immediate feedback even if the model is slow. [whisper.cpp](https://github.com/ggml-org/whisper.cpp) · [Windows speech synthesis](https://learn.microsoft.com/en-us/uwp/api/windows.media.speechsynthesis.speechsynthesizer.voice)
- **Conversation and authoring.** The dialogue path proposes a typed turn and has no direct build tools. An accepted turn can update the game brief or enqueue a build. Use the Claude Messages API for dialogue and the Claude Agent SDK for building with an explicit tool set. The OpenAI adapter uses the Responses API with the same validated authoring tools and turn contract. Both receive bounded project context and return through host validation. Keep durable project memory in the app, so work does not depend on a provider session or an SDK’s local transcript. [Claude Agent SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript) · [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling)
- **Project storage.** Use a transactional local store, preferably SQLite after a packaged-Windows smoke test, and on-disk immutable build artifacts. Store the project brief, accepted decisions, current and previous playable version, versioned checkpoints, job states and progress events, and the parent’s effective settings. Stage each job in a fresh workspace seeded from the selected base version. Keep source snapshots and artifact manifests sufficient for further edits and rollback. Validate canonical paths, including Windows junctions and symlinks, before reads, writes, or artifact serving. Only authenticated application logic may promote a version.
- **Worker supervision.** Keep a durable queue and process supervisor outside the UI renderer. Support one active build per project and idempotent job submission. Use a Windows process tree containment mechanism such as a Job Object with kill-on-close for the local build processes. Verify assignment before the worker can spawn uncontrolled descendants and test terminating the named supervisor in Task Manager. After a true process stop or PC restart, mark the job interrupted and offer a clean retry from the recorded request and base version. Crash recovery must preserve the last verified build. [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)
- **Tool access.** The builder may read and write game files and run the enabled build, test, or asset recipes automatically. Keep provider keys in the trusted host or provider client, out of tool subprocess environments and the game renderer. If using a Claude SDK subprocess, separate its credentials from game-tool execution. Use trusted build configuration and a pinned dependency set. Apply OS isolation if enabling wider shell access or executing unreviewed native code. Path checks and a Windows Job Object alone do not isolate the filesystem. The default Three.js path should work without elevation, unrestricted shell access, or access to the rest of the PC.

### Contracts to implement first

| Contract | Required behavior |
| --- | --- |
| Conversation turn | Carries `spokenText`, a typed action such as `ask`, `reply`, or `proposeBuild`, optional picture choices, and validated design facts. A build proposal needs a usable brief or a bounded revision plus the base version. Applying it twice must not create a second job. |
| Game adapter | A versioned protocol for startup/readiness, input and simulation pause/resume, bounded context capture, optional object highlighting, checkpoint export/restore, and a game-defined smoke probe. The host owns session identity and timeout handling. |
| Gameplay context | Capture `projectId`, `buildId`, `levelId`, checkpoint reference, player position and facing, and nearby interactable or blocking objects with stable scene IDs and plain-language labels. Include a bounded ring buffer of semantic events such as attempting a jump, colliding, and reaching a checkpoint. Start with the more restrictive of 15 recent seconds or 40 events, then tune after testing. Exclude arbitrary console output and command text from the model context. |
| Build event and result | A monotonic per-job sequence, timestamp, actual stage, optional safe preview reference, and terminal state. Map stages to short phrases. The result contains the artifact, source version, smoke evidence, and checkpoint schema compatibility. The build worker cannot mark its own version playable without the host’s checks. |

### Parent account setup

Default the family build to an Anthropic API key created in the linked Console organization. Anthropic documents monthly Ultra API credits for eligible accounts, currently $200, and lists both Messages API and Agent SDK use as eligible. The parent checks Console eligibility and billing. The app can show its own observed usage and spend limits but should label estimates and keep billing configuration with the provider. [Anthropic API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) · [Claude Code authentication rules](https://code.claude.com/docs/en/legal-and-compliance)

Support a parent-provided OpenAI API key when that backend is ready. ChatGPT Plus covers the parent’s own Codex use. Add an adult handoff that exports a sanitized brief and project location for the parent to submit in official Codex. The child’s voice interaction uses the chosen API path. Plus is currently ineligible for OpenAI’s separate API credit benefit. [Using Codex with a ChatGPT plan](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) · [OpenAI API credit eligibility](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) · [Sign in with ChatGPT terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)

## Implementation phases

### Phase 0. Establish the Windows project

**0.1 Repository and tools.** Inspect existing code and instructions, pick the smallest compatible workspace structure, and record the supported Node, Electron, Three.js, and Windows versions. Verify what can build with bundled tools or a standard account. Provide a keyless mock mode.

**0.2 Technical spikes.** Prove a small Three.js scene can load in an isolated game renderer, receive host pause/resume commands, and return a structured event. Probe local STT and system TTS, native helper packaging if needed, and protected credential storage. Record alternatives if a spike fails. [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)

**Exit check.** From a clean checkout, install from the lockfile and run a local smoke command. It starts a demo with no key, loads the embedded scene, exercises pause/resume through the protocol, and exits cleanly.

### Phase 1. Ship a keyless desktop slice

**1.1 Workshop shell.** Implement the wide desktop UI and states for idle, listening, sending, thinking, speaking, building, ready, paused conversation, and failure. Respect the approved sidebar, larger reply and replay controls, and consistent mic placement.

**1.2 Scripted game loop.** Use a fake provider and a small original Three.js fixture to drive idea → question → answer → build stages → verified Play → in-game conversation → test revision. A fake provider may produce scripted events in demo mode. Live jobs must report actual events.

**1.3 Local project state.** Add a project record, draft brief, version manifest, and last-good version pointer. Build Parent Settings with a test mode and disabled placeholders only where a later phase will supply the functionality. Persist stable states on window reopen.

**Exit check.** The complete scripted story can be exercised without credentials. State tests cover double taps, duplicate events, unavailable Play, and resuming the paused fixture.

### Phase 2. Add voice and Opus dialogue

**2.1 Speech loop.** Implement two-tap recording with start/sent cues, a timeout, cancellation on mic/device failure, and recovery on silence. Stop playback before opening the mic. Speak validated complete replies and support quick replay. Never launch a job from an empty or uncertain transcript. Ask again only when uncertainty matters.

**2.2 Conversation behavior.** Wire `claude-opus-5-5` under parent setup. Verify response schemas, support pictured options when they add value, and preserve accepted choices in the brief. Ask what makes the game fun, periodically help the child explore an alternative, and keep the story moving when the child delegates. Off-topic replies stay brief and guide the conversation back to making or playing.

**2.3 Child-facing content.** Disclose in the onboarding audio and UI that the helper is AI. Block sexual conduct in dialogue, visuals, and generated games. Support original fictional combat and spooky themes within the provider’s applicable safeguards. Apply content checks before speaking or showing generated content and before exposing a new game build. Do not solicit personal details. Filter incidental personal information before remote requests, including spoken names or addresses, and limit retention to what the feature requires. Review the applicable provider guidance when the account is configured or the app is distributed. [Anthropic guidance for products serving minors](https://support.claude.com/en/articles/9307344-responsible-use-of-anthropic-s-models-guidelines-for-organizations-serving-minors) · [OpenAI under-18 API guidance](https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance)

**Exit check.** A real mic turn can lead to a clear spoken follow-up and an accepted game brief. Tests exercise ambiguous speech, duplicate Send, network refusal, moderation failure, and replay. On a live run, record latency and recognition issues without saving the child’s raw audio.

### Phase 3. Build, verify, and play real projects

**3.1 Three.js generation.** Give the agent a small, pinned starter with the game adapter and approved commands. Let it choose camera, controls, mechanics, and art workflow. Build from the child’s approved direction and store the stack rationale in parent diagnostics. Start with one polished, playable level.

**3.2 Supervision and progress.** Persist job state and replay progress on reconnect. Show truthful stages such as designing, making assets, building, and checking. Use an indeterminate progress track when total work is unknown. Add occasional spoken milestones and game-rendered or Blender-rendered previews when available. Label concept art and in-game previews accurately. Closing the window minimizes to the taskbar and leaves the job active. If an external requirement blocks work, report it in Parent Settings and keep the child’s status clear. Apply parent-configured time, turn, and request/spend limits. Retry only bounded, recoverable failures.

**3.3 Verification and version promotion.** Compile, load the exact staged artifact in the isolated runtime, require a ready signal plus a basic gameplay check through the game adapter, and fail on missing assets or fatal startup errors. Have the app’s smoke harness invoke a real movement or primary interaction through the adapter and check the resulting state against the expected outcome. Promote only after tests and content checks pass. Copy the source, build, and metadata into an immutable version before atomically updating the playable pointer. Preserve the old version on failure, cancellation, or crash.

**Exit check.** Generate and play a real version in the app. Demonstrate a failed update preserving the previous playable version, minimize/reopen retaining the job, and terminating the local process tree through Task Manager in a manual test. Test limit exhaustion and blocked approvals without leaving Play pointed at an unverified build.

### Phase 4. Talk from inside the game

**4.1 Capture the moment.** Keep Tap to talk available in the play sidebar. On the first tap, pause simulation and gameplay input, capture an immutable snapshot for that build and level, then record. The same button sends the utterance on the second tap. Keep the frame visible. Tie pending snapshots to a particular play instance and discard them when stale.

**4.2 Resolve references.** Rank recent interactions and collisions alongside proximity and facing. Use stable scene IDs to highlight a strong candidate. When multiple objects fit, ask one short question or allow clicking the target in the paused game. Pass only bounded gameplay events and the selected object’s useful metadata to the model.

**4.3 Revise and return.** Keep playing resumes the frozen instance when no build is started. For a requested change, carry the object ID, state, and confirmed intent into the staged revision. After verification, offer Try the change and load the matching checkpoint when compatible. If an update changes the save schema or removes that checkpoint, start at a valid point in the same level when possible and explain it aloud.

**Exit check.** In Mars Base, collide with a crate, tap to talk, and ask to jump over “this thing.” The app correctly grounds the reply, can highlight the crate, and verifies that the revised jump clears it. Test the ambiguous case with two objects, resume without changes, and an incompatible checkpoint. Keep the selected object scoped to the active version.

### Phase 5. Improve art and add Blender capability

**5.1 Art direction and consistency.** Store a short art brief per project covering palette, camera, character silhouettes, lighting, interface, and sound. Establish a practical quality floor for readable gameplay, coherent assets, clear feedback, and a finished basic loop. Let the agent choose procedural assets, original assets, or Blender work that fits the time budget.

**5.2 Blender recipes.** Detect a parent-enabled Blender install. Run vetted background-mode recipes for original props, reusable scene assets, renders, or previews. Prefer game-friendly formats such as GLB for Three.js and validate asset size, paths, and loadability. An unavailable Blender install should still allow a good Three.js build using the enabled assets and tools. [Blender background rendering](https://docs.blender.org/manual/en/latest/advanced/command_line/render.html)

**Exit check.** A game can use a Blender-exported asset in a verified build, without Blender UI automation. The base game flow still succeeds on a PC without Blender. Review visual quality with parent-supplied feedback.

### Phase 6. Finish parent controls and the OpenAI option

**6.1 Parent settings.** Add a parent-only unlock, provider/model, protected key storage, connection test, enabled tools, time/spend limits, local data controls, and concise diagnostics. Use the platform-protected credential store, verify a round trip in the packaged app, and keep cleartext keys out of exports, logs, generated files, and child views.

**6.2 Custom instructions and skills.** Support editable global and project instructions and a parent-selected Markdown skill import. Use order of precedence from application controls to global instructions to project instructions to child design preferences. Treat skill text as guidance. Any executable tool access is enabled separately through the parent tool settings. Show the effective instruction sources in Parent Settings.

**6.3 Provider parity and adult handoff.** Add OpenAI API dialogue and game authoring using the shared contracts. Demonstrate switching providers without losing context or silently switching billing. Add a parent-facing handoff for using official Codex on the same project. Only enable child-facing OpenAI use once its data-handling and safety requirements are satisfied, including its guidance on personal data of children under 13 and zero data retention. [OpenAI under-18 API guidance](https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance)

**Exit check.** Round-trip provider settings and custom instructions, enforce limits, and finish the same project fixture with each API backend profiled for its own errors and usage. Verify that parent settings and secret material cannot be reached from the game or child-facing flows.

### Phase 7. Package and run the family trial

**7.1 Windows package and recovery.** Produce a reproducible Windows installer or portable package. Include local setup and troubleshooting for microphone permission, speech model and voice, provider key and credits, optional Blender, build recovery, taskbar behavior, and how to stop a worker from Task Manager. Verify on a standard account outside the development checkout and test updates without losing projects.

**7.2 Playtest.** Have the parent observe the child using the core loop without reading or adult intervention during ordinary play. Measure time to first spoken response and first playable build on the target PC. Aim for a first small level in a few minutes and tune the size of the initial build against the measured result. Exercise the child’s own voice in a quiet room and with normal household background noise. Use observations to tune speech cues, question length, and time limits. Start with an original city zombie game, then add a Mars level that unlocks after clearing the city. Play the city, reach Mars, and ask to change the crate jump from the running game.

**7.3 Release decision.** The family build is done when the end-to-end trial passes. A later public build can add first-run parent onboarding, clearer data and cost disclosures, licensing notices for bundled assets and models, and a review of provider and child-privacy requirements. Distribute with parent-managed API keys. Publishing is a separate decision.

**Exit check.** The packaged app reaches a verified in-window game, applies a contextual revision, recovers after failed builds and restart, and has understandable parent setup and instructions. Record automated results and the parent’s manual results separately.

### Phase 8. Optional Unity integration

**8.1 Establish eligibility.** Start with a parent-supplied Unity Web export and a compatible game adapter. Verify in-app loading, pause, context, and the same playability checks as Three.js. Define which project needs would justify choosing Unity and show an understandable parent-facing capability result if the required export path is unavailable. [Unity Web deployment](https://docs.unity.com/en-us/engine/6000.0/manual/platform-specific/webgl/building-distribution/deploying)

**8.2 Respect the existing Unity rules.** Work from files, existing logs, C# builds, and permitted automated validation. Do not open or control Unity Editor, enter Play Mode, capture desktop or Editor images, simulate input, or poll for visuals. Use parent-provided exports and manual validation where needed. Native Unity packaging and a separate player are optional later work if the parent wants them and a permitted build path exists.

**Exit check.** Unity becomes selectable only after the supported path can prove the same game contract. A Three.js build remains the normal route for a new project.

## Evidence to preserve for each completed phase

Record the commands run, package versions, tests passed, current behavior, and any genuinely blocked or manual steps. Keep fixtures for the two-enemy city game, Mars unlock, in-game crate request, ambiguous object references, and a failed update. Test project resume, renderer isolation, input and output validation, version promotion, and cost/time limits using fake-provider and failure fixtures before spending API calls. For manual Windows checks, give the parent exact steps and expected outcomes. Use supplied observations for visual quality claims.
