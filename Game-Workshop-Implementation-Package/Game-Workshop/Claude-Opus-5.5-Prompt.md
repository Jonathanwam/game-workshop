# Claude Opus 5.5 implementation prompt

Select Claude Opus 5.5 in Claude Code. Extract this package into a project folder or make it available to Claude Code from the intended project. Paste the block below as the kickoff message.

```text
Implement Game Workshop, a Windows desktop app for a parent and their seven-year-old to make original games by talking to an AI. Use the sibling Implementation-Plan.md as the specification and the PNGs in mockups/ as visual references. Locate those files first. Read the target repository's instructions before making changes. This is an implementation task. Start with Phase 0 and build phase by phase.

Product requirements

- Default to Three.js for new games. The authoring agent chooses how to implement each game and when to use Blender or another enabled tool. Ship the complete Three.js family experience before attempting optional Unity support. Use Claude Opus 5.5 as the default Claude model for the workshop.
- Make it possible to use the core flow without reading. First tap records, second tap sends. Speak short, age-appropriate replies, also show them on screen, and provide a large Hear it again button. Ask one concrete question at a time. Help the child develop an idea with brief examples or an occasional what-if question, accept “you pick,” and build when the important choices are settled. Use original game content and enforce the app's ban on sexual conduct alongside applicable provider safeguards.
- Build while the window is minimized, continue when closed to the taskbar, and reattach to the same job on reopen. Show actual milestones and honest progress. Use actual game-rendered previews or clearly labeled concept images. Route required tool, license, and Windows prompts to the parent. Routine game edits, tests, and builds should proceed with the enabled tools and standard Windows permissions. Keep the child-facing build screen free of a stop action and verify parent termination via Task Manager.
- Keep the workshop sidebar visible during in-app play. Tap to talk pauses the game and captures the context for that exact moment. Bind the request to the running version, level, character position and facing, relevant objects, and recent structured gameplay events. Use context to resolve references like “this thing.” Highlight a strong match, ask one short question when ambiguous, and offer Keep playing or a tested revision. Restore a compatible checkpoint when trying the new build.
- Enable Play only after the staged build loads and passes a basic gameplay check in its intended runner. Preserve the last verified version when builds fail. Generated games must run apart from the workshop's privileged UI and secrets.
- Put provider/model, keys, limits, enabled tools, and global or per-project instructions and skill imports in Parent Settings. Use the parent's Anthropic API key for Claude and add the optional OpenAI API backend through the same app contracts. The adult Codex handoff uses official Codex for requests the parent submits. Follow each provider's authentication, child-safety, and data-handling requirements. Keep credentials out of prompts, project workspaces, preview renderers, and build subprocesses.

Implementation workflow

1. Inspect the repository, then record the stack choices and Windows toolchain prerequisites. Reuse existing project conventions when they satisfy the plan. Begin with the keyless scripted slice and a small in-window Three.js fixture.
2. Work through each numbered subphase in order. Keep the prototype runnable at each phase boundary. Verify the exit checks and record evidence, including the exact commands, important package versions, and what is still manual or blocked.
3. Keep moving on keyless, local, and fixture-backed work when live provider credentials, hardware, or approvals are unavailable. Request a parent-only step when actually required. Avoid routine approval questions. Do not hardcode credentials or request that secrets be pasted into chat.
4. Use the existing Unity and desktop-automation rules. Do not open, activate, or control Unity Editor, change Play Mode, capture the desktop or application windows, simulate user input, or poll Unity logs for visual validation. Use file checks, permitted builds, direct protocol tests, and app/game-rendered artifacts. For visual and hands-on verification, give the parent exact manual steps and use their feedback. Optional Unity work starts only after the Three.js family release and the eligible build path in the plan.
5. Treat the city-to-Mars story as the end-to-end acceptance test. Produce a verified city level with fast and slow big zombies, add Mars as a level unlocked after clearing the city, and support a contextual request about the blocking crate during Mars play. Verify crash recovery, protected parent settings, and the previous playable version. Package the Windows app and document parent setup. Keep Phase 8 and any public distribution outside the initial family release.

Begin by locating the plan and inspecting the repository. Then implement the first subphase and proceed through the family release phases as their gates pass.
```
