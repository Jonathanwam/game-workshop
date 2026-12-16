import type { BootState, HostEvent, ParentView, PlayOpenResult, ProjectView, SnapshotSummary, TalkResult } from '../shared/ipc';
import type { ParentSettings, PlayStats } from '../shared/contracts';

export interface Transcript { text: string; uncertain: boolean; engine: string; ms: number }

export interface WorkshopApi {
  boot(): Promise<BootState>;
  projects: { create(): Promise<ProjectView>; select(id: string): Promise<ProjectView>; goHome(): Promise<BootState> };
  speech: { transcribe(wav: ArrayBuffer): Promise<Transcript>; speak(text: string): Promise<ArrayBuffer> };
  turn: { send(input: { projectId: string; requestId: string; text: string; source: 'voice' | 'choice' | 'typed' | 'event'; afterPlay?: PlayStats; choice?: { id: string; label: string }; snapshotId?: string; pickedObjectId?: string | null; speechUncertain?: boolean }): Promise<TalkResult> };
  jobs: { retry(jobId: string): Promise<{ jobId: string; created: boolean } | { error: string }> };
  play: {
    open(opts: { versionId?: string; checkpointId?: string }): Promise<PlayOpenResult>;
    bounds(rect: { x: number; y: number; width: number; height: number }): void;
    talk(): Promise<SnapshotSummary | null>;
    resume(): Promise<void>; close(): Promise<PlayStats | null>; highlight(id: string | null): Promise<void>; pickMode(on: boolean): Promise<void>; focus(): Promise<void>;
  };
  preview(ref: string): Promise<string | null>;
  inspireImage(game: string): Promise<{ dataUrl: string; page: string; kind: 'screenshot' | 'cover' } | null>;
  parent: {
    status(): Promise<{ pinSet: boolean }>;
    unlock(pin: string): Promise<{ ok: boolean; token?: string; retryInSeconds?: number }>;
    lock(token: string): Promise<void>;
    view(token: string, projectId?: string): Promise<ParentView>;
    update(token: string, patch: Partial<ParentSettings>): Promise<ParentSettings>;
    setKey(token: string, provider: string, key: string): Promise<{ set: boolean; hint: string }>;
    testConnection(token: string, provider: string): Promise<{ ok: boolean; detail: string }>;
    setPin(token: string, pin: string): Promise<boolean>;
    setProjectInstructions(token: string, projectId: string, text: string): Promise<boolean>;
    importSkill(token: string, scope: string, projectId?: string): Promise<string | null>;
    toggleSkill(token: string, id: string, enabled: boolean): Promise<void>;
    removeSkill(token: string, id: string): Promise<void>;
    rollback(token: string, projectId: string): Promise<boolean>;
    retryJob(token: string, jobId: string): Promise<unknown>;
    codexHandoff(token: string, projectId: string): Promise<{ dir: string; brief: string }>;
    codexImport(token: string, projectId: string): Promise<{ ok: boolean; failures: string[]; version?: number }>;
    testVoice(token: string): Promise<ArrayBuffer>;
    openDataFolder(token: string): Promise<void>;
    exportDiagnostics(token: string): Promise<boolean>;
    deleteProject(token: string, projectId: string): Promise<boolean>;
    quitApp(token: string): Promise<void>;
  };
  onEvent(cb: (e: HostEvent) => void): () => void;
}

declare global { interface Window { workshop: WorkshopApi } }

export const api = (): WorkshopApi => window.workshop;
