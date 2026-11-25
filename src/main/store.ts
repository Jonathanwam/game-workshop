// Project, version, job, and conversation records. All writes that must be atomic go through
// Db.tx. Only host logic (never the worker, the game, or the renderer) can promote a version.
import crypto from 'node:crypto';
import type { Db } from './db';
import type { BuildEvent, DesignFact, GameBrief, JobStage, JobStatus, SmokeEvidence } from '../shared/contracts';

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

export interface ProjectRow {
  id: string; name: string; created_at: number; updated_at: number; stack: string; brief: string | null; art_brief: string | null;
  instructions: string; playable_version_id: string | null; previous_version_id: string | null; thumbnail: string | null; archived: number;
}
export interface VersionRow {
  id: string; project_id: string; number: number; job_id: string | null; created_at: number; dir: string; manifest: string; smoke: string;
  checkpoint_schema: number; levels: string; summary: string; rationale: string; provider: string | null; model: string | null;
}
export interface JobRow {
  id: string; project_id: string; kind: string; idempotency_key: string; base_version_id: string | null; request: string; provider: string;
  model: string; instructions_hash: string; effective_instructions: string; status: JobStatus; stage: JobStage; created_at: number; updated_at: number;
  started_at: number | null; finished_at: number | null; result_version_id: string | null; error: string | null; attempt: number; retry_of: string | null; usage: string | null;
}
export interface TurnRow { id: string; project_id: string; seq: number; role: 'child' | 'helper' | 'system'; text: string; payload: string | null; created_at: number }

export class Store {
  constructor(readonly db: Db) {}

  // ---- projects ------------------------------------------------------------------------------
  createProject(name: string): ProjectRow {
    const now = Date.now();
    const id = newId('prj');
    this.db.run('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', id, name, now, now);
    return this.project(id)!;
  }
  project(id: string): ProjectRow | undefined { return this.db.get<ProjectRow>('SELECT * FROM projects WHERE id = ?', id); }
  projects(): ProjectRow[] { return this.db.all<ProjectRow>('SELECT * FROM projects WHERE archived = 0 ORDER BY updated_at DESC'); }
  renameProject(id: string, name: string): void { this.db.run('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?', name, Date.now(), id); }
  setBrief(id: string, brief: GameBrief): void { this.db.run('UPDATE projects SET brief = ?, updated_at = ? WHERE id = ?', JSON.stringify(brief), Date.now(), id); }
  brief(id: string): GameBrief | null { const p = this.project(id); return p?.brief ? JSON.parse(p.brief) : null; }
  setArtBrief(id: string, text: string): void { this.db.run('UPDATE projects SET art_brief = ?, updated_at = ? WHERE id = ?', text, Date.now(), id); }
  setProjectInstructions(id: string, text: string): void { this.db.run('UPDATE projects SET instructions = ?, updated_at = ? WHERE id = ?', text, Date.now(), id); }
  setThumbnail(id: string, ref: string): void { this.db.run('UPDATE projects SET thumbnail = ? WHERE id = ?', ref, id); }
  archiveProject(id: string): void { this.db.run('UPDATE projects SET archived = 1 WHERE id = ?', id); }

  // ---- design facts ----------------------------------------------------------------------------
  upsertFacts(projectId: string, facts: DesignFact[]): void {
    const now = Date.now();
    this.db.tx(() => {
      for (const f of facts) {
        this.db.run('INSERT INTO design_facts (project_id, key, value, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, source = excluded.source, updated_at = excluded.updated_at', projectId, f.key, f.value, f.source ?? 'child', now);
      }
    });
  }
  facts(projectId: string): DesignFact[] {
    return this.db.all<{ key: string; value: string; source: DesignFact['source'] }>('SELECT key, value, source FROM design_facts WHERE project_id = ? ORDER BY updated_at', projectId);
  }

  // ---- turns ------------------------------------------------------------------------------------
  addTurn(projectId: string, role: TurnRow['role'], text: string, payload?: unknown): TurnRow {
    return this.db.tx(() => {
      const seq = (this.db.get<{ m: number | null }>('SELECT MAX(seq) m FROM turns WHERE project_id = ?', projectId)?.m ?? 0) + 1;
      const id = newId('turn');
      this.db.run('INSERT INTO turns (id, project_id, seq, role, text, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, projectId, seq, role, text, payload === undefined ? null : JSON.stringify(payload), Date.now());
      return this.db.get<TurnRow>('SELECT * FROM turns WHERE id = ?', id)!;
    });
  }
  recentTurns(projectId: string, limit = 16): TurnRow[] {
    return this.db.all<TurnRow>('SELECT * FROM turns WHERE project_id = ? ORDER BY seq DESC LIMIT ?', projectId, limit).reverse();
  }
  turn(id: string): TurnRow | undefined { return this.db.get<TurnRow>('SELECT * FROM turns WHERE id = ?', id); }

  // ---- versions ---------------------------------------------------------------------------------
  versions(projectId: string): VersionRow[] { return this.db.all<VersionRow>('SELECT * FROM versions WHERE project_id = ? ORDER BY number DESC', projectId); }
  version(id: string): VersionRow | undefined { return this.db.get<VersionRow>('SELECT * FROM versions WHERE id = ?', id); }
  playableVersion(projectId: string): VersionRow | undefined {
    const p = this.project(projectId);
    return p?.playable_version_id ? this.version(p.playable_version_id) : undefined;
  }
  nextVersionNumber(projectId: string): number {
    return (this.db.get<{ m: number | null }>('SELECT MAX(number) m FROM versions WHERE project_id = ?', projectId)?.m ?? 0) + 1;
  }

  // Atomic promotion: insert the immutable version record and move the playable pointer in one
  // transaction. The previous playable version is kept for rollback.
  promoteVersion(v: Omit<VersionRow, 'created_at'>, jobId: string): VersionRow {
    return this.db.tx(() => {
      const now = Date.now();
      this.db.run(
        'INSERT INTO versions (id, project_id, number, job_id, created_at, dir, manifest, smoke, checkpoint_schema, levels, summary, rationale, provider, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        v.id, v.project_id, v.number, v.job_id, now, v.dir, v.manifest, v.smoke, v.checkpoint_schema, v.levels, v.summary, v.rationale, v.provider, v.model,
      );
      const p = this.project(v.project_id)!;
      this.db.run('UPDATE projects SET previous_version_id = ?, playable_version_id = ?, updated_at = ? WHERE id = ?', p.playable_version_id, v.id, now, v.project_id);
      this.db.run("UPDATE jobs SET status = 'succeeded', stage = 'done', result_version_id = ?, finished_at = ?, updated_at = ? WHERE id = ?", v.id, now, now, jobId);
      return this.version(v.id)!;
    });
  }

  // Parent-only rollback to the previous verified version.
  rollback(projectId: string): boolean {
    return this.db.tx(() => {
      const p = this.project(projectId);
      if (!p?.previous_version_id) return false;
      this.db.run('UPDATE projects SET playable_version_id = ?, previous_version_id = ?, updated_at = ? WHERE id = ?', p.previous_version_id, p.playable_version_id, Date.now(), projectId);
      return true;
    });
  }

  // ---- jobs ---------------------------------------------------------------------------------
  // Idempotent submission: the same idempotency key (e.g. the accepted turn id) returns the
  // existing job instead of creating a second one.
  submitJob(input: { projectId: string; kind: string; idempotencyKey: string; baseVersionId: string | null; request: unknown; provider: string; model: string; instructionsHash: string; effectiveInstructions: string; retryOf?: string; attempt?: number }): { job: JobRow; created: boolean } {
    return this.db.tx(() => {
      const existing = this.db.get<JobRow>('SELECT * FROM jobs WHERE idempotency_key = ?', input.idempotencyKey);
      if (existing) return { job: existing, created: false };
      const id = newId('job');
      const now = Date.now();
      this.db.run(
        'INSERT INTO jobs (id, project_id, kind, idempotency_key, base_version_id, request, provider, model, instructions_hash, effective_instructions, status, stage, created_at, updated_at, attempt, retry_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, input.projectId, input.kind, input.idempotencyKey, input.baseVersionId, JSON.stringify(input.request), input.provider, input.model, input.instructionsHash, input.effectiveInstructions, 'queued', 'queued', now, now, input.attempt ?? 1, input.retryOf ?? null,
      );
      this.addJobEvent(id, { stage: 'queued', phrase: 'Getting ready', terminal: false, speak: false });
      return { job: this.job(id)!, created: true };
    });
  }
  job(id: string): JobRow | undefined { return this.db.get<JobRow>('SELECT * FROM jobs WHERE id = ?', id); }
  jobs(projectId: string, limit = 20): JobRow[] { return this.db.all<JobRow>('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?', projectId, limit); }
  activeJob(projectId: string): JobRow | undefined {
    return this.db.get<JobRow>("SELECT * FROM jobs WHERE project_id = ? AND status IN ('queued','running','verifying') ORDER BY created_at LIMIT 1", projectId);
  }
  allActiveJobs(): JobRow[] { return this.db.all<JobRow>("SELECT * FROM jobs WHERE status IN ('queued','running','verifying') ORDER BY created_at"); }
  latestJob(projectId: string): JobRow | undefined { return this.db.get<JobRow>('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 1', projectId); }
  setJobStatus(id: string, status: JobStatus, stage: JobStage, error?: string | null): void {
    const now = Date.now();
    const terminal = ['succeeded', 'failed', 'interrupted', 'blocked'].includes(status);
    this.db.run('UPDATE jobs SET status = ?, stage = ?, error = COALESCE(?, error), updated_at = ?, started_at = COALESCE(started_at, CASE WHEN ? = \'running\' THEN ? END), finished_at = CASE WHEN ? THEN ? ELSE finished_at END WHERE id = ?',
      status, stage, error ?? null, now, status, now, terminal ? 1 : 0, now, id);
  }
  setJobUsage(id: string, usage: unknown): void { this.db.run('UPDATE jobs SET usage = ? WHERE id = ?', JSON.stringify(usage), id); }

  addJobEvent(jobId: string, e: { stage: JobStage; phrase: string; previewRef?: string; previewLabel?: string; terminal?: boolean; speak?: boolean; detail?: string }): BuildEvent {
    return this.db.tx(() => {
      const seq = (this.db.get<{ m: number | null }>('SELECT MAX(seq) m FROM job_events WHERE job_id = ?', jobId)?.m ?? -1) + 1;
      const ts = Date.now();
      this.db.run('INSERT INTO job_events (job_id, seq, ts, stage, phrase, preview_ref, preview_label, terminal, speak, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        jobId, seq, ts, e.stage, e.phrase, e.previewRef ?? null, e.previewLabel ?? null, e.terminal ? 1 : 0, e.speak ? 1 : 0, e.detail ?? null);
      return { jobId, seq, ts, stage: e.stage, phrase: e.phrase, previewRef: e.previewRef, previewLabel: e.previewLabel as BuildEvent['previewLabel'], terminal: !!e.terminal, speak: !!e.speak };
    });
  }
  jobEvents(jobId: string, afterSeq = -1): (BuildEvent & { detail: string | null })[] {
    return this.db.all<{ job_id: string; seq: number; ts: number; stage: JobStage; phrase: string; preview_ref: string | null; preview_label: string | null; terminal: number; speak: number; detail: string | null }>('SELECT * FROM job_events WHERE job_id = ? AND seq > ? ORDER BY seq', jobId, afterSeq)
      .map((r) => ({ jobId: r.job_id, seq: r.seq, ts: r.ts, stage: r.stage, phrase: r.phrase, previewRef: r.preview_ref ?? undefined, previewLabel: (r.preview_label ?? undefined) as BuildEvent['previewLabel'], terminal: !!r.terminal, speak: !!r.speak, detail: r.detail }));
  }

  // Called at startup: anything that was running when the app or PC stopped is interrupted.
  markInterruptedOnStartup(): JobRow[] {
    const active = this.allActiveJobs();
    for (const j of active) {
      this.setJobStatus(j.id, 'interrupted', 'interrupted', 'The app or PC stopped while this build was running.');
      this.addJobEvent(j.id, { stage: 'interrupted', phrase: 'The building stopped', terminal: true, detail: 'Marked interrupted at startup' });
    }
    return active;
  }

  // ---- checkpoints & snapshots ----------------------------------------------------------------
  saveCheckpoint(projectId: string, versionId: string, levelId: string, schema: number, data: unknown): string {
    const id = newId('cp');
    this.db.run('INSERT INTO checkpoints (id, project_id, version_id, level_id, schema, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, projectId, versionId, levelId, schema, JSON.stringify(data), Date.now());
    return id;
  }
  checkpoint(id: string): { id: string; project_id: string; version_id: string; level_id: string; schema: number; data: string } | undefined {
    return this.db.get('SELECT * FROM checkpoints WHERE id = ?', id);
  }
  saveSnapshot(s: { id: string; projectId: string; versionId: string; playInstanceId: string; data: unknown; checkpointId: string }): void {
    this.db.run('INSERT INTO snapshots (id, project_id, version_id, play_instance_id, data, checkpoint_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', s.id, s.projectId, s.versionId, s.playInstanceId, JSON.stringify(s.data), s.checkpointId, Date.now());
  }
  snapshot(id: string): { id: string; project_id: string; version_id: string; play_instance_id: string; data: string; checkpoint_id: string; stale: number } | undefined {
    return this.db.get('SELECT * FROM snapshots WHERE id = ?', id);
  }
  markSnapshotsStale(playInstanceId: string): void { this.db.run('UPDATE snapshots SET stale = 1 WHERE play_instance_id = ?', playInstanceId); }

  // ---- usage & diagnostics ----------------------------------------------------------------------
  recordUsage(u: { provider: string; model: string; purpose: string; inputTokens: number; outputTokens: number; estUsd: number; projectId?: string }): void {
    this.db.run('INSERT INTO usage (ts, provider, model, purpose, input_tokens, output_tokens, est_usd, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', Date.now(), u.provider, u.model, u.purpose, u.inputTokens, u.outputTokens, u.estUsd, u.projectId ?? null);
  }
  usageSince(ts: number): { requests: number; usd: number; inputTokens: number; outputTokens: number } {
    const r = this.db.get<{ n: number; usd: number | null; i: number | null; o: number | null }>('SELECT COUNT(*) n, SUM(est_usd) usd, SUM(input_tokens) i, SUM(output_tokens) o FROM usage WHERE ts >= ?', ts)!;
    return { requests: r.n, usd: r.usd ?? 0, inputTokens: r.i ?? 0, outputTokens: r.o ?? 0 };
  }
  usageByProvider(ts: number): { provider: string; model: string; requests: number; usd: number }[] {
    return this.db.all('SELECT provider, model, COUNT(*) requests, SUM(est_usd) usd FROM usage WHERE ts >= ? GROUP BY provider, model', ts);
  }
  diag(level: 'info' | 'warn' | 'error', area: string, message: string, jobId?: string): void {
    this.db.run('INSERT INTO diagnostics (ts, level, area, message, job_id) VALUES (?, ?, ?, ?, ?)', Date.now(), level, area, message.slice(0, 4000), jobId ?? null);
  }
  diagnostics(limit = 200): { id: number; ts: number; level: string; area: string; message: string; job_id: string | null }[] {
    return this.db.all('SELECT * FROM diagnostics ORDER BY id DESC LIMIT ?', limit);
  }

  // ---- settings & UI session -----------------------------------------------------------------
  getSetting<T>(key: string): T | undefined { const r = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : undefined; }
  setSetting(key: string, value: unknown): void { this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value)); }
  getUi<T>(key: string): T | undefined { const r = this.db.get<{ value: string }>('SELECT value FROM ui_session WHERE key = ?', key); return r ? JSON.parse(r.value) : undefined; }
  setUi(key: string, value: unknown): void { this.db.run('INSERT INTO ui_session (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value)); }

  // ---- skills -------------------------------------------------------------------------------------
  skills(): { id: string; name: string; file_name: string; text: string; enabled: number; scope: string; project_id: string | null }[] { return this.db.all('SELECT * FROM skills ORDER BY created_at'); }
  addSkill(s: { name: string; fileName: string; text: string; scope: 'global' | 'project'; projectId?: string }): string {
    const id = newId('skill');
    this.db.run('INSERT INTO skills (id, name, file_name, text, enabled, scope, project_id, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)', id, s.name, s.fileName, s.text, s.scope, s.projectId ?? null, Date.now());
    return id;
  }
  setSkillEnabled(id: string, enabled: boolean): void { this.db.run('UPDATE skills SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id); }
  removeSkill(id: string): void { this.db.run('DELETE FROM skills WHERE id = ?', id); }
}

export function parseSmoke(v: VersionRow): SmokeEvidence { return JSON.parse(v.smoke); }
