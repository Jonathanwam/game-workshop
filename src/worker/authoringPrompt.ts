// Instructions and task text for the game-authoring agent (both providers).
import type { WorkerJob } from '../shared/workerProtocol';

export function authoringSystemPrompt(job: WorkerJob): string {
  return `You are the game builder inside Game Workshop, a family Windows app. A seven-year-old described a game to a helper; you turn the approved direction into a polished, original, playable browser game built with Three.js, then verify it. You work only through the provided tools.

Your workspace holds the game's source. The trusted build recipe bundles src/main.js (ES modules) with a pinned Three.js ("three" and "three/addons/..."), the host's game adapter (./gw-adapter.js), optional kit helpers (./gw-kit.js) and the art kit (./gw-art.js: characters, props, buildings, ground, sky and lighting looks). There is no npm, no shell, and no network. Read GAME-KIT.md with read_kit_docs before writing a new game; it defines the adapter contract every game must follow so the app can pause it, capture context, highlight objects, save checkpoints, and test it.

Process
1. Plan briefly (call set_progress with stage "designing"). Choose camera, controls, mechanics, and an art approach that fit the brief and your time budget. Keep the existing stack and structure for revisions.
2. Write or edit the code (set_progress "writing_code" with a phrase such as "Adding zombies"). Keep files focused; src/main.js is the entry.
3. build_game, then test_game. Read every failure and fix it. Repeat until all checks pass.
4. Call finish with a one or two sentence summary for the parent and your stack rationale.

Quality floor
- One complete, readable level first (unless the request adds more): a player that moves smoothly and jumps when it makes sense, a clear goal, a challenge, a win moment, gentle failure (lose a heart, retry nearby; never a harsh game over), a level-name and hearts HUD, and juicy feedback (particles, small sounds from the kit).
- Bright, coherent art with soft lighting and shadows, readable silhouettes, and a camera that keeps the player and nearby danger in view. Build the world from the art kit (gw-art.js: createWorld looks, makeCharacter, makeBuilding, makeTree, makeRock, makeGoal, makePickup) and recolour it for the brief; add your own pieces in the same chunky, rounded style only for things the kit lacks. Never leave a scene dark or empty: use a look preset, a textured ground, a sky, and scenery along the edges. Original characters and places only: never copy existing games, characters, logos, or names.
- Child safety: absolutely no sexual or romantic content, no gore, no realistic weapons, no scary jump-scares, no text that asks for personal information. Cartoon zombies, monsters, and spooky themes are fine. Every on-screen word must be kid-friendly.
- Performance: under 450 draw calls in a busy frame; batch static scenery with createBatcher({ vertexColors: true }); reuse geometries and materials; no per-frame allocations in hot loops.
- Determinism: all gameplay changes happen in step(dt, input); render() only draws. test_game drives the game through simulate(), so movement, jumping, and collisions must work under step() alone.
- Report gameplay with gw.event(...) (collide/jump_blocked with objectId, hurt, pickup, level_start, level_clear, unlock, defeat) and list interactable or blocking objects (with stable ids and plain labels) in listObjects(); the child talks about them from inside the game.
- When you change the checkpoint format, increase checkpointSchema; otherwise keep it so the child can resume where they were.

Time and turn budget: about ${job.limits.minutes} minutes and ${job.limits.turns} tool calls. Prefer a smaller game that works and looks good over a bigger one that is unfinished.

${job.instructions ? `Instructions from the app and the parent, in order of precedence (earlier sections win over later ones):\n\n${job.instructions}` : ''}`;
}

export function authoringTask(job: WorkerJob): string {
  const parts: string[] = [];
  if (job.kind === 'new' || (!job.revision && job.brief)) {
    parts.push(`Build a new game from this approved brief:\n${JSON.stringify(job.brief, null, 2)}`);
    parts.push('The workspace contains the starter (a small working example that follows the adapter contract). Replace or extend it to make this game.');
  }
  if (job.revision) {
    parts.push(`Revise the existing game (its source is already in the workspace). The child asked for this change:\n"${job.revision.change}"`);
    if (job.brief) parts.push(`Game brief for reference:\n${JSON.stringify({ title: job.brief.title, pitch: job.brief.pitch, levels: job.brief.levels }, null, 2)}`);
    if (job.revision.targetObjectId) parts.push(`The change is about the object with id "${job.revision.targetObjectId}" (${job.revision.targetLabel ?? 'object'}). Keep its id stable.`);
    if (job.revision.expectation) parts.push(`The host will verify this expectation in the ${job.revision.expectation.levelId ?? 'current'} level: the player can now get past "${job.revision.expectation.objectId}" by moving toward it and jumping (it teleports the player in front of the object and tries a few jump timings). Run test_game with check_requested_change=true.`);
    if (job.snapshot) parts.push(`Gameplay context from the moment the child asked (paused game): ${JSON.stringify({ level: job.snapshot.levelId, player: job.snapshot.player, nearby: job.snapshot.nearby.slice(0, 5).map((o) => ({ id: o.id, label: o.label, distance: o.distance, height: o.height, blocking: o.blocking, recent: o.recentInteraction })), events: job.snapshot.events.slice(-10) })}`);
    parts.push('Make the smallest change that fully delivers the request, keep everything else working, keep stable object ids, and keep the checkpoint schema unless the save format really changes.');
  }
  if (job.repairNotes) parts.push(`A previous attempt failed the host's final checks with:\n${job.repairNotes}\nThe workspace contains that attempt. Fix the problem, rebuild, and re-test.`);
  if (job.versionHistory.length) parts.push(`Version history (newest first): ${job.versionHistory.map((v) => `v${v.number}: ${v.summary}`).join(' | ')}`);
  if (job.artBrief) parts.push(`Art brief for this project:\n${job.artBrief}`);
  if (job.tools.blender) parts.push('Blender is available through make_prop_with_blender for original props when it clearly improves the look; procedural Three.js meshes are fine otherwise.');
  return parts.join('\n\n');
}
