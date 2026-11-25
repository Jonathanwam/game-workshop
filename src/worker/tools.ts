// The authoring agent's validated tool set. Shared by every backend (Claude Agent SDK, OpenAI
// Responses, and the keyless fake). Tools can only touch the job workspace, run the trusted build
// recipe, ask the host to test the build, and run vetted Blender recipes when the parent enabled
// Blender. No shell, no network, no access to the rest of the PC.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { buildGame } from '../build/recipe';
import { cleanRelative, safeResolve, walkFiles } from '../shared/fsSafety';
import { checkChildContent } from '../shared/safety';
import type { JobStage } from '../shared/contracts';
import type { WorkerJob, WorkerToHost } from '../shared/workerProtocol';
import { runBlenderRecipe, PropSpec } from './blender';

export interface ToolContext {
  job: WorkerJob;
  send: (m: WorkerToHost) => void;
  hostVerify: (withExpectations: boolean) => Promise<{ ok: boolean; failures: string[]; evidence: Record<string, unknown>; levels: { id: string; name: string }[] }>;
}

export interface ToolResult { text: string; isError?: boolean }

const WRITABLE = /^(src\/[A-Za-z0-9_\-/]+\.(js|json)|index\.html|GAME-NOTES\.md|assets\/[A-Za-z0-9_\-/]+\.(json|txt))$/;
const MAX_WRITE = 300_000;

export const TOOL_SPECS = {
  read_kit_docs: { description: 'Read GAME-KIT.md: the game adapter contract, the kit helpers, rules, and a worked example. Read this first on a new game.', shape: {} },
  list_files: { description: 'List the files in the game workspace with their sizes.', shape: {} },
  read_file: { description: 'Read a text file from the workspace (e.g. src/main.js). Kit files can be read as kit/gw-adapter.js, kit/gw-kit.js or kit/gw-art.js.', shape: { path: z.string().describe('Workspace-relative path') } },
  write_file: { description: 'Create or replace a workspace file. Allowed: src/**/*.js, src/**/*.json, index.html, GAME-NOTES.md, assets/**/*.json|txt.', shape: { path: z.string(), content: z.string() } },
  edit_file: { description: 'Replace exactly one occurrence of old_text with new_text in a workspace file.', shape: { path: z.string(), old_text: z.string(), new_text: z.string() } },
  delete_file: { description: 'Delete a workspace file you created.', shape: { path: z.string() } },
  build_game: { description: 'Bundle the game with the trusted Three.js recipe (entry src/main.js). Returns build errors to fix.', shape: {} },
  test_game: { description: 'Load the latest build in the real isolated game player and run the host checks: ready signal, real movement through the adapter, checkpoint round trip, your probes, a rendered frame, content rules, and (when set) the requested change, e.g. that the player can now get past an object. Always fix every failure.', shape: { check_requested_change: z.boolean().describe('Also verify the checkable expectation from the request, if any') } },
  set_progress: { description: 'Tell the child what you are doing now, in 2 to 5 friendly words (e.g. "Adding zombies"). Use the stage that is really happening.', shape: { stage: z.enum(['designing', 'making_assets', 'writing_code', 'building', 'checking']), phrase: z.string() } },
  make_prop_with_blender: { description: 'Build an original low-poly prop from simple parts in Blender (background mode, vetted recipe), export it as assets/models/<name>.glb, and render a preview. Only available when the parent enabled Blender.', shape: PropSpec.shape },
  finish: { description: 'Call once when the game builds and test_game passes. Summarise the result for the parent and explain the stack choice.', shape: { summary: z.string().describe('One or two sentences: what the child can now play'), stack_rationale: z.string().describe('Why this implementation and asset approach') } },
} as const;

export type ToolName = keyof typeof TOOL_SPECS;

export class ToolBox {
  finished: { summary: string; rationale: string } | null = null;
  lastBuildOk = false;
  lastTestOk = false;
  private stage: JobStage | null = null;

  constructor(private ctx: ToolContext) {}

  private progress(stage: JobStage, phrase?: string, extra: Partial<Extract<WorkerToHost, { type: 'progress' }>> = {}): void {
    if (stage === this.stage && !phrase && !extra.previewRef) return;
    this.stage = stage;
    this.ctx.send({ type: 'progress', stage, phrase, ...extra });
  }

  // First visible step for real builders: the model may think for a few minutes before its first
  // set_progress call, and "Getting ready" for that long looks stuck.
  begin(): void {
    const k = this.ctx.job.kind;
    this.progress('designing', k === 'new' ? 'Dreaming up your game' : k === 'repair' ? 'Fixing a little problem' : 'Looking at your game');
  }

  names(): ToolName[] {
    return (Object.keys(TOOL_SPECS) as ToolName[]).filter((n) => n !== 'make_prop_with_blender' || !!this.ctx.job.tools.blender);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    try {
      switch (name as ToolName) {
        case 'read_kit_docs': return { text: fs.readFileSync(path.join(this.ctx.job.recipe.kitDir, 'GAME-KIT.md'), 'utf8') };
        case 'list_files': {
          const files = walkFiles(this.ctx.job.workspaceDir).map((f) => `${f.rel} (${f.size} bytes)`);
          return { text: files.length ? files.join('\n') : '(empty workspace)' };
        }
        case 'read_file': return this.readFile(String(args.path ?? ''));
        case 'write_file': return this.writeFile(String(args.path ?? ''), String(args.content ?? ''));
        case 'edit_file': return this.editFile(String(args.path ?? ''), String(args.old_text ?? ''), String(args.new_text ?? ''));
        case 'delete_file': {
          const rel = cleanRelative(String(args.path ?? ''));
          if (!WRITABLE.test(rel) && !rel.startsWith('assets/')) return { text: 'That file cannot be deleted', isError: true };
          fs.rmSync(safeResolve(this.ctx.job.workspaceDir, rel, { mustExist: true }));
          return { text: `Deleted ${rel}` };
        }
        case 'build_game': return this.build();
        case 'test_game': return this.test(!!args.check_requested_change);
        case 'set_progress': {
          const phrase = String(args.phrase ?? '').slice(0, 40);
          const stage = (['designing', 'making_assets', 'writing_code', 'building', 'checking'] as const).find((s) => s === args.stage) ?? 'writing_code';
          if (!checkChildContent(phrase).ok) return { text: 'Use a different, kid-friendly phrase', isError: true };
          this.progress(stage, phrase);
          return { text: 'ok' };
        }
        case 'make_prop_with_blender': {
          if (!this.ctx.job.tools.blender) return { text: 'Blender is not enabled on this PC. Build the prop from Three.js primitives instead.', isError: true };
          this.progress('making_assets', 'Making a 3D model');
          const spec = PropSpec.parse(args);
          const r = await runBlenderRecipe(this.ctx.job, spec);
          if (r.previewRef) this.progress('making_assets', 'Making a 3D model', { previewRef: r.previewRef, previewLabel: 'Blender render' });
          return { text: r.message, isError: !r.ok };
        }
        case 'finish': {
          if (!this.lastBuildOk) return { text: 'Run build_game successfully before finishing.', isError: true };
          if (!this.lastTestOk) return { text: 'Run test_game and fix every failure before finishing.', isError: true };
          this.finished = { summary: String(args.summary ?? '').slice(0, 400), rationale: String(args.stack_rationale ?? '').slice(0, 2000) };
          return { text: 'Finished. The host will now run its final checks.' };
        }
        default: return { text: `Unknown tool ${name}`, isError: true };
      }
    } catch (e) {
      return { text: `Error: ${(e as Error).message}`.slice(0, 1000), isError: true };
    }
  }

  readFile(p: string): ToolResult {
    const rel = cleanRelative(p);
    if (rel.startsWith('kit/')) {
      const name = rel.slice(4);
      if (!['gw-adapter.js', 'gw-kit.js', 'gw-art.js', 'GAME-KIT.md'].includes(name)) return { text: 'Unknown kit file', isError: true };
      return { text: fs.readFileSync(path.join(this.ctx.job.recipe.kitDir, name), 'utf8') };
    }
    const abs = safeResolve(this.ctx.job.workspaceDir, rel, { mustExist: true });
    const st = fs.statSync(abs);
    if (st.size > 400_000) return { text: 'File too large to read', isError: true };
    const text = fs.readFileSync(abs, 'utf8');
    return { text: text || '(empty file)' };
  }

  writeFile(p: string, content: string): ToolResult {
    const rel = cleanRelative(p);
    if (!WRITABLE.test(rel)) return { text: `Not allowed: ${rel}. Write game code under src/ (entry src/main.js), index.html, or small JSON/TXT assets.`, isError: true };
    if (/^src\/(gw-adapter|gw-kit|gw-art)\.js$/.test(rel)) return { text: 'gw-adapter.js, gw-kit.js and gw-art.js are supplied by the host; import them, do not write them.', isError: true };
    if (content.length > MAX_WRITE) return { text: 'File too large; split it into modules under src/.', isError: true };
    const safety = checkChildContent(content);
    if (!safety.ok) return { text: `Content not allowed in a child's game (${safety.findings.map((f) => f.term).join(', ')}). Remove it.`, isError: true };
    const abs = safeResolve(this.ctx.job.workspaceDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    if (rel.startsWith('src/') || rel === 'index.html') this.progress('writing_code');
    this.lastBuildOk = false; this.lastTestOk = false;
    return { text: `Wrote ${rel} (${content.length} chars)` };
  }

  editFile(p: string, oldText: string, newText: string): ToolResult {
    const rel = cleanRelative(p);
    if (!WRITABLE.test(rel)) return { text: `Not allowed: ${rel}`, isError: true };
    const abs = safeResolve(this.ctx.job.workspaceDir, rel, { mustExist: true });
    const text = fs.readFileSync(abs, 'utf8');
    const count = oldText ? text.split(oldText).length - 1 : 0;
    if (count !== 1) return { text: count === 0 ? 'old_text was not found' : `old_text matches ${count} places; include more context`, isError: true };
    const next = text.replace(oldText, () => newText);
    if (!checkChildContent(newText).ok) return { text: 'Content not allowed in a child\'s game. Remove it.', isError: true };
    fs.writeFileSync(abs, next);
    this.progress('writing_code');
    this.lastBuildOk = false; this.lastTestOk = false;
    return { text: `Edited ${rel}` };
  }

  async build(): Promise<ToolResult> {
    this.progress('building');
    const r = await buildGame(this.ctx.job.workspaceDir, path.join(this.ctx.job.stagingDir, 'dist'), this.ctx.job.recipe);
    this.lastBuildOk = r.ok;
    this.lastTestOk = false;
    if (!r.ok) return { text: `Build failed:\n${r.errors.join('\n')}`, isError: true };
    return { text: `Build succeeded in ${r.ms} ms (${r.manifest!.files.length} files, ${Math.round(r.manifest!.totalBytes / 1024)} KB).${r.warnings.length ? `\nWarnings:\n${r.warnings.join('\n')}` : ''}` };
  }

  async test(withExpectations: boolean): Promise<ToolResult> {
    if (!this.lastBuildOk) return { text: 'Run build_game first (the last build is missing or out of date).', isError: true };
    this.progress('checking');
    const r = await this.ctx.hostVerify(withExpectations || !!this.ctx.job.revision?.expectation);
    this.lastTestOk = r.ok;
    const ev = r.evidence as { movement?: { distance: number; input: string }; probes?: { name: string; ok: boolean; detail: string }[]; expectations?: { objectId: string; ok: boolean; detail: string }[]; readyMs?: number; renderedPixels?: { distinctColors: number } };
    const lines = [
      r.ok ? 'ALL CHECKS PASSED.' : 'CHECKS FAILED:',
      ...r.failures.map((f) => `- ${f}`),
      `ready in ${ev.readyMs ?? '?'} ms; levels: ${r.levels.map((l) => l.id).join(', ') || '?'}`,
      `movement: ${ev.movement ? `${ev.movement.distance} units with "${ev.movement.input}"` : '?'}`,
      ...(ev.probes ?? []).map((p) => `probe ${p.name}: ${p.ok ? 'ok' : 'FAILED'} - ${p.detail}`),
      ...(ev.expectations ?? []).map((x) => `requested change (${x.objectId}): ${x.ok ? 'ok' : 'FAILED'} - ${x.detail}`),
      `rendered frame: ${ev.renderedPixels?.distinctColors ?? 0} colour groups`,
    ];
    return { text: lines.join('\n'), isError: !r.ok };
  }
}
