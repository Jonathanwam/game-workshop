// Durable build queue and supervision. One active build per project (and one at a time overall),
// idempotent submission, truthful progress events, host-side verification, atomic promotion, and
// recovery that never moves Play off the last verified version.
import { utilityProcess, type UtilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Store, JobRow } from '../store';
import { newId } from '../store';
import type { BuildEvent, GameBrief, JobStage } from '../../shared/contracts';
import { STAGE_PHRASES } from '../../shared/contracts';
import type { HostToWorker, WorkerJob, WorkerToHost } from '../../shared/workerProtocol';
import { buildGame } from '../../build/recipe';
import { verifyArtifact, type Expectation } from '../game/verifier';
import { copyTree, makeReadOnly } from '../../shared/fsSafety';
import { checkChildContent } from '../../shared/safety';
import { estimateUsd } from '../../shared/pricing';
import { resources, dataRoot, ensureDir } from '../resources';
import { Supervisor } from './supervisor';
import type { RevisionInput } from '../dialogue/engine';

export interface JobRequest { brief?: GameBrief; revision?: RevisionInput; snapshot?: unknown; repairNotes?: string }

export interface JobLaunchConfig {
  provider: 'fake' | 'anthropic' | 'openai';
  model: string;
  secret: string | null;
  instructions: string;
  instructionsHash: string;
  limits: { minutes: number; turns: number; budgetUsd?: number };
  blenderPath: string | null;
  problem?: string; // a parent-facing reason the job cannot start (missing key, limits)
}

interface Running { job: JobRow; child: UtilityProcess | null; timer: NodeJS.Timeout | null; finishing: boolean; killedFor: 'timeout' | 'stop' | null; verifyCount: number; turns: number; usage: { inputTokens: number; outputTokens: number; estUsd: number } }

export class JobManager {
  readonly supervisor = new Supervisor();
  private running = new Map<string, Running>(); // jobId -> running
  onEvent: ((projectId: string, e: BuildEvent) => void) | null = null;
  onChanged: ((projectId: string) => void) | null = null;
  onParentNotice: ((msg: string) => void) | null = null;
  fakeDelayMs = Number(process.env.GW_FAKE_DELAY_MS ?? 450);

  constructor(private store: Store, private config: (projectId: string) => JobLaunchConfig) {
    this.supervisor.onExit = () => {
      // Ending the supervisor (Task Manager) terminates the job object; workers exit next.
      for (const r of this.running.values()) if (!r.finishing) r.killedFor = r.killedFor ?? 'stop';
    };
  }

  projectDir(projectId: string): string { return ensureDir(path.join(dataRoot(), 'projects', projectId)); }
  previewsDir(): string { return ensureDir(path.join(dataRoot(), 'previews')); }

  // ---- submission ----------------------------------------------------------------------------
  submit(args: { projectId: string; idempotencyKey: string; kind: 'new' | 'revision'; brief?: GameBrief; revision?: RevisionInput; retryOf?: string; attempt?: number }): { jobId: string; created: boolean } | { error: string } {
    const cfg = this.config(args.projectId);
    const base = args.kind === 'revision' ? args.revision?.baseVersionId ?? null : null;
    let snapshot: unknown = null;
    if (args.revision?.snapshotId) {
      const s = this.store.snapshot(args.revision.snapshotId);
      if (s) { const d = JSON.parse(s.data); snapshot = { levelId: d.levelId, player: d.player, nearby: d.nearby, events: d.events }; }
    }
    const request: JobRequest = { brief: args.brief, revision: args.revision, snapshot };
    // The provider, model, and effective instructions are pinned when the build is queued.
    const { job, created } = this.store.submitJob({
      projectId: args.projectId, kind: args.kind, idempotencyKey: args.idempotencyKey, baseVersionId: base, request,
      provider: cfg.provider, model: cfg.model, instructionsHash: cfg.instructionsHash, effectiveInstructions: cfg.instructions,
      retryOf: args.retryOf, attempt: args.attempt,
    });
    if (created) {
      this.emit(job.project_id, this.store.jobEvents(job.id).at(-1)!);
      setImmediate(() => this.pump());
    }
    return { jobId: job.id, created };
  }

  retry(jobId: string): { jobId: string; created: boolean } | { error: string } {
    const old = this.store.job(jobId);
    if (!old || !['failed', 'interrupted', 'blocked'].includes(old.status)) return { error: 'Only a stopped build can be retried' };
    const req = JSON.parse(old.request) as JobRequest;
    const project = this.store.project(old.project_id);
    if (!project) return { error: 'Project not found' };
    // Retry from the recorded request; a revision retries against the version it was based on,
    // or the current playable version if that one is gone.
    const revision = req.revision ? { ...req.revision, baseVersionId: this.store.version(req.revision.baseVersionId) ? req.revision.baseVersionId : project.playable_version_id! } : undefined;
    return this.submit({ projectId: old.project_id, idempotencyKey: `retry:${old.id}`, kind: old.kind === 'revision' ? 'revision' : 'new', brief: req.brief, revision, retryOf: old.id });
  }

  activeFor(projectId: string): JobRow | undefined { return this.store.activeJob(projectId); }

  // ---- scheduling -----------------------------------------------------------------------------
  private pumping = false;
  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.running.size === 0) {
        const next = this.store.db.get<JobRow>("SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1");
        if (!next) break;
        await this.start(next);
      }
    } finally {
      this.pumping = false;
    }
  }

  private event(job: JobRow, e: { stage: JobStage; phrase?: string; detail?: string; speak?: boolean; previewRef?: string; previewLabel?: string; terminal?: boolean }): void {
    const phrase = (e.phrase && checkChildContent(e.phrase).ok ? e.phrase : STAGE_PHRASES[e.stage]).slice(0, 60);
    const ev = this.store.addJobEvent(job.id, { ...e, phrase });
    this.emit(job.project_id, ev);
  }

  private emit(projectId: string, e: BuildEvent): void { this.onEvent?.(projectId, e); this.onChanged?.(projectId); }

  private block(job: JobRow, reason: string): void {
    this.store.setJobStatus(job.id, 'blocked', 'blocked', reason);
    this.store.diag('warn', 'jobs', `Build blocked: ${reason}`, job.id);
    this.event(job, { stage: 'blocked', phrase: 'Waiting for a grown-up', terminal: true, speak: true, detail: reason });
    this.onParentNotice?.(reason);
  }

  private async start(job: JobRow): Promise<void> {
    const cfg = this.config(job.project_id);
    if (cfg.problem) { this.block(job, cfg.problem); return; }
    if (job.provider !== cfg.provider && job.provider !== 'fake') {
      // Never silently switch billing: a job pinned to another provider needs that provider's key.
      const pinned = job.provider as JobLaunchConfig['provider'];
      if (!this.secretFor(pinned)) { this.block(job, `This build was queued for ${pinned}, which is no longer set up. Retry it to use the current provider.`); return; }
    }
    const req = JSON.parse(job.request) as JobRequest;
    const pdir = this.projectDir(job.project_id);
    const jdir = ensureDir(path.join(pdir, 'jobs', job.id));
    const workspace = path.join(jdir, 'workspace');
    const run: Running = { job, child: null, timer: null, finishing: false, killedFor: null, verifyCount: 0, turns: 0, usage: { inputTokens: 0, outputTokens: 0, estUsd: 0 } };
    this.running.set(job.id, run);
    this.store.setJobStatus(job.id, 'running', 'designing');
    this.onChanged?.(job.project_id);

    try {
      if (!fs.existsSync(workspace) || job.kind !== 'repair') {
        fs.rmSync(workspace, { recursive: true, force: true });
        ensureDir(workspace);
        const base = job.base_version_id ? this.store.version(job.base_version_id) : undefined;
        if (base) copyTree(path.join(base.dir, 'source'), workspace);
        else if (job.provider !== 'fake') copyTree(path.join(resources.kitDir, 'starter'), workspace);
      }
      const history = this.store.versions(job.project_id).slice(0, 6).map((v) => ({ number: v.number, summary: v.summary }));
      const project = this.store.project(job.project_id)!;
      const wjob: WorkerJob = {
        jobId: job.id, projectId: job.project_id, kind: job.kind as WorkerJob['kind'], workspaceDir: workspace,
        stagingDir: ensureDir(path.join(jdir, 'staging')), previewDir: this.previewsDir(),
        provider: job.provider as WorkerJob['provider'], model: job.model, brief: req.brief ?? this.store.brief(job.project_id), artBrief: project.art_brief ?? '',
        revision: req.revision ? { change: req.revision.change, targetObjectId: req.revision.targetObjectId, targetLabel: req.revision.targetLabel, expectation: req.revision.expectation } : undefined,
        snapshot: req.snapshot as WorkerJob['snapshot'], repairNotes: req.repairNotes, versionHistory: history,
        instructions: job.effective_instructions, limits: cfg.limits,
        recipe: { threeDir: resources.threeDir, kitDir: resources.kitDir }, tools: { blender: cfg.blenderPath, recipesDir: resources.recipesDir },
        claudeExecutable: resources.claudeExecutable, sdkConfigDir: ensureDir(path.join(dataRoot(), 'agent-sdk')),
        fixtureDir: path.join(resources.fixturesDir, 'games', 'zombie-dash'), fakeDelayMs: this.fakeDelayMs,
      };
      await this.launchWorker(run, wjob, job.provider === 'fake' ? null : this.secretFor(job.provider as 'anthropic' | 'openai'));
    } catch (e) {
      this.store.diag('error', 'jobs', `Could not start build: ${(e as Error).stack ?? e}`, job.id);
      this.finishFailed(run, `Could not start the build: ${(e as Error).message}`, false);
    }
  }

  secretFor: (p: 'anthropic' | 'openai' | 'fake') => string | null = () => null;

  private async launchWorker(run: Running, wjob: WorkerJob, secret: string | null): Promise<void> {
    const env: Record<string, string> = {
      SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
      PATH: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'),
      TEMP: ensureDir(path.join(path.dirname(wjob.workspaceDir), 'tmp')),
      TMP: path.join(path.dirname(wjob.workspaceDir), 'tmp'),
    };
    if (resources.esbuildBinary) env.ESBUILD_BINARY_PATH = resources.esbuildBinary;
    const child = utilityProcess.fork(resources.workerEntry, [], { serviceName: 'Game Workshop Build Worker', stdio: 'pipe', env });
    run.child = child;
    child.stdout?.on('data', (d) => this.store.diag('info', 'worker', String(d).slice(0, 2000), run.job.id));
    child.stderr?.on('data', (d) => this.store.diag('warn', 'worker', String(d).slice(0, 2000), run.job.id));
    child.on('exit', (code) => this.onWorkerExit(run, code));
    child.on('message', (m: WorkerToHost) => void this.onWorkerMessage(run, wjob, m));
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      setTimeout(() => reject(new Error('Worker did not start')), 15000);
    });
    // Contain the worker in the Job Object before it is allowed to begin.
    if (this.supervisor.available()) {
      await this.supervisor.assign(child.pid!);
    } else {
      this.store.diag('warn', 'jobs', 'Build supervisor unavailable; worker runs without Job Object containment', run.job.id);
    }
    const msg: HostToWorker = { type: 'start', job: wjob, secret };
    child.postMessage(msg);
    run.timer = setTimeout(() => {
      run.killedFor = 'timeout';
      this.store.diag('warn', 'jobs', `Build time limit (${wjob.limits.minutes} min) reached`, run.job.id);
      void this.killWorker(run);
    }, wjob.limits.minutes * 60_000);
  }

  private async killWorker(run: Running): Promise<void> {
    try { run.child?.kill(); } catch { /* ignore */ }
    await this.supervisor.killTree().catch(() => undefined);
  }

  private async onWorkerMessage(run: Running, wjob: WorkerJob, m: WorkerToHost): Promise<void> {
    const job = run.job;
    switch (m.type) {
      case 'progress':
        if (run.finishing) return;
        this.store.setJobStatus(job.id, 'running', m.stage);
        this.event(job, { stage: m.stage, phrase: m.phrase, detail: m.detail, speak: m.speak, previewRef: m.previewRef, previewLabel: m.previewLabel });
        break;
      case 'usage':
        run.turns++;
        if (m.provider !== 'fake') {
          const estUsd = m.costUsd ?? estimateUsd(m.model, m.inputTokens, m.outputTokens);
          this.store.recordUsage({ provider: m.provider, model: m.model, purpose: 'build', inputTokens: m.inputTokens, outputTokens: m.outputTokens, estUsd, projectId: job.project_id });
          run.usage.inputTokens += m.inputTokens; run.usage.outputTokens += m.outputTokens; run.usage.estUsd += estUsd;
          this.store.setJobUsage(job.id, { ...run.usage, estUsd: Math.round(run.usage.estUsd * 10000) / 10000 });
        }
        break;
      case 'log':
        this.store.diag(m.level, 'worker', m.message, job.id);
        break;
      case 'hostRequest': {
        let reply: HostToWorker;
        try {
          const result = await this.verifyStaging(run, wjob, m.params.expectations);
          reply = { type: 'hostResult', reqId: m.reqId, ok: true, result };
        } catch (e) {
          reply = { type: 'hostResult', reqId: m.reqId, ok: false, error: (e as Error).message };
        }
        try { run.child?.postMessage(reply); } catch { /* worker gone */ }
        break;
      }
      case 'done':
        run.finishing = true;
        await this.finalize(run, wjob, m.summary, m.rationale);
        break;
      case 'failed':
        run.finishing = true;
        if (m.blocked) { this.cleanup(run); this.block(job, m.reason); this.afterRun(run); }
        else this.finishFailed(run, m.reason, m.recoverable);
        break;
      default:
        break;
    }
  }

  // The worker's test tool: verify the worker's own staging build in the isolated runtime.
  private async verifyStaging(run: Running, wjob: WorkerJob, withExpectations: boolean) {
    run.verifyCount++;
    const previewRef = `${run.job.id}-try${run.verifyCount}`;
    const r = await verifyArtifact({
      artifactDir: path.join(wjob.stagingDir, 'dist'), sourceDir: path.join(wjob.workspaceDir, 'src'),
      expectations: withExpectations ? this.expectations(run.job) : [], previewFile: path.join(this.previewsDir(), `${previewRef}.jpg`),
    });
    if (r.previewFile) this.event(run.job, { stage: 'checking', phrase: 'Testing your game', previewRef, previewLabel: 'In-game preview' });
    return { ok: r.ok, failures: r.failures, evidence: r.evidence, levels: r.ready?.levels ?? [] };
  }

  private expectations(job: JobRow): Expectation[] {
    const req = JSON.parse(job.request) as JobRequest;
    const ex = req.revision?.expectation;
    return ex ? [{ kind: 'canPass', objectId: ex.objectId, levelId: ex.levelId, from: ex.from }] : [];
  }

  // Host-side final checks and promotion. The worker cannot mark its own version playable.
  private async finalize(run: Running, wjob: WorkerJob, summary: string, rationale: string): Promise<void> {
    const job = run.job;
    this.store.setJobStatus(job.id, 'verifying', 'checking');
    this.event(job, { stage: 'checking', phrase: 'Testing your game' });
    const jdir = path.dirname(wjob.workspaceDir);
    const finalDist = path.join(jdir, 'final', 'dist');
    try {
      const built = await buildGame(wjob.workspaceDir, finalDist, wjob.recipe);
      if (!built.ok) { this.finishFailed(run, `Final build failed: ${built.errors.join('; ')}`, true); return; }
      const previewRef = `${job.id}-final`;
      const v = await verifyArtifact({ artifactDir: finalDist, sourceDir: path.join(wjob.workspaceDir, 'src'), expectations: this.expectations(job), previewFile: path.join(this.previewsDir(), `${previewRef}.jpg`) });
      if (!v.ok || !v.ready) { this.finishFailed(run, `Checks failed: ${v.failures.join('; ')}`, true); return; }
      this.event(job, { stage: 'promoting', phrase: 'Almost ready', previewRef: v.previewFile ? previewRef : undefined, previewLabel: v.previewFile ? 'In-game preview' : undefined });
      // Immutable version: copy source, build, and metadata, then flip the pointer atomically.
      const versionId = newId('ver');
      const number = this.store.nextVersionNumber(job.project_id);
      const vdir = path.join(this.projectDir(job.project_id), 'versions', versionId);
      copyTree(wjob.workspaceDir, path.join(vdir, 'source'), (rel) => rel === 'index.html' || rel.startsWith('src/') || rel.startsWith('assets/') || rel === 'GAME-NOTES.md');
      copyTree(finalDist, path.join(vdir, 'dist'));
      const meta = { versionId, number, jobId: job.id, provider: job.provider, model: job.model, instructionsHash: job.instructions_hash, summary, rationale, smoke: v.evidence, manifest: built.manifest, createdAt: Date.now() };
      fs.writeFileSync(path.join(vdir, 'metadata.json'), JSON.stringify(meta, null, 2));
      makeReadOnly(vdir);
      const contentHash = crypto.createHash('sha256').update(JSON.stringify(built.manifest)).digest('hex').slice(0, 16);
      this.store.promoteVersion({
        id: versionId, project_id: job.project_id, number, job_id: job.id, dir: vdir, manifest: JSON.stringify({ ...built.manifest, contentHash }),
        smoke: JSON.stringify(v.evidence), checkpoint_schema: v.ready.checkpointSchema, levels: JSON.stringify(v.ready.levels.map((l) => l.id)),
        summary: summary.slice(0, 400), rationale: rationale.slice(0, 2000), provider: job.provider, model: job.model,
      }, job.id);
      if (v.previewFile) this.store.setThumbnail(job.project_id, previewRef);
      this.cleanup(run);
      this.event(job, { stage: 'done', phrase: 'Ready to play!', terminal: true, speak: true, previewRef: v.previewFile ? previewRef : undefined, previewLabel: v.previewFile ? 'In-game preview' : undefined });
      this.store.diag('info', 'jobs', `Promoted version ${number} (${versionId}). Stack rationale: ${rationale.slice(0, 400)}`, job.id);
      this.afterRun(run);
    } catch (e) {
      this.finishFailed(run, `Verification error: ${(e as Error).message}`, true);
    }
  }

  private finishFailed(run: Running, reason: string, recoverable: boolean): void {
    const job = run.job;
    this.cleanup(run);
    this.store.diag('error', 'jobs', reason, job.id);
    // One bounded automatic repair for a real agent whose game failed the host's checks.
    if (recoverable && job.provider !== 'fake' && job.attempt < 2 && run.killedFor === null) {
      const req = JSON.parse(job.request) as JobRequest;
      this.store.setJobStatus(job.id, 'failed', 'failed', reason);
      this.event(job, { stage: 'designing', phrase: 'Fixing a problem', detail: reason });
      const r = this.store.submitJob({
        projectId: job.project_id, kind: 'repair', idempotencyKey: `repair:${job.id}`, baseVersionId: job.base_version_id,
        request: { ...req, repairNotes: reason }, provider: job.provider, model: job.model, instructionsHash: job.instructions_hash,
        effectiveInstructions: job.effective_instructions, retryOf: job.id, attempt: job.attempt + 1,
      });
      // The repair continues in the same workspace.
      if (r.created) {
        const src = path.join(this.projectDir(job.project_id), 'jobs', job.id, 'workspace');
        const dst = path.join(this.projectDir(job.project_id), 'jobs', r.job.id, 'workspace');
        copyTree(src, dst);
      }
      this.afterRun(run);
      return;
    }
    const limit = run.killedFor === 'timeout';
    this.store.setJobStatus(job.id, 'failed', 'failed', limit ? `Time limit reached. ${reason}` : reason);
    this.event(job, { stage: 'failed', phrase: limit ? 'Out of building time' : 'That one did not work', terminal: true, speak: true, detail: reason });
    this.afterRun(run);
  }

  private onWorkerExit(run: Running, code: number | null): void {
    if (run.finishing || !this.running.has(run.job.id)) return;
    const job = run.job;
    if (run.killedFor === 'timeout') { this.finishFailed(run, 'The build ran out of time.', false); return; }
    // A true process stop (Task Manager, crash): interrupted, offer a clean retry.
    this.cleanup(run);
    this.store.setJobStatus(job.id, 'interrupted', 'interrupted', `The build worker stopped (exit ${code}).`);
    this.event(job, { stage: 'interrupted', phrase: 'The building stopped', terminal: true, speak: true, detail: `Worker exit code ${code}; supervisor ${this.supervisor.running() ? 'running' : 'stopped'}` });
    this.afterRun(run);
  }

  private cleanup(run: Running): void {
    if (run.timer) clearTimeout(run.timer);
    run.timer = null;
    run.finishing = true;
    try { run.child?.kill(); } catch { /* ignore */ }
  }

  private afterRun(run: Running): void {
    this.running.delete(run.job.id);
    this.onChanged?.(run.job.project_id);
    setImmediate(() => this.pump());
  }

  resumeQueue(): void { setImmediate(() => this.pump()); }

  shutdown(): void {
    for (const r of this.running.values()) { r.finishing = true; try { r.child?.kill(); } catch { /* ignore */ } }
    this.supervisor.stop();
  }

  isRunning(): boolean { return this.running.size > 0; }
  workerPids(): number[] { return [...this.running.values()].map((r) => r.child?.pid).filter((p): p is number => !!p); }
}
