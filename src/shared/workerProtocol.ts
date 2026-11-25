// Messages between the host (main process) and the build worker (utility process).
import type { GameBrief, GameplaySnapshot, JobStage } from './contracts';

export interface WorkerJob {
  jobId: string;
  projectId: string;
  kind: 'new' | 'revision' | 'repair';
  workspaceDir: string;
  stagingDir: string;
  previewDir: string;
  provider: 'fake' | 'anthropic' | 'openai';
  model: string;
  brief: GameBrief | null;
  artBrief: string;
  revision?: { change: string; targetObjectId?: string; targetLabel?: string; expectation?: { kind: 'canPass'; objectId: string; levelId?: string; from?: [number, number] } };
  snapshot?: Pick<GameplaySnapshot, 'levelId' | 'player' | 'nearby' | 'events'> | null;
  repairNotes?: string;
  versionHistory: { number: number; summary: string }[];
  instructions: string;
  limits: { minutes: number; turns: number; budgetUsd?: number };
  recipe: { threeDir: string; kitDir: string };
  tools: { blender: string | null; recipesDir: string };
  claudeExecutable?: string;
  sdkConfigDir: string;
  fixtureDir: string;
  fakeDelayMs: number;
}

export type HostToWorker =
  | { type: 'start'; job: WorkerJob; secret: string | null }
  | { type: 'hostResult'; reqId: number; ok: boolean; result?: unknown; error?: string };

export type WorkerToHost =
  | { type: 'waiting'; pid: number }
  | { type: 'progress'; stage: JobStage; phrase?: string; detail?: string; speak?: boolean; previewRef?: string; previewLabel?: 'In-game preview' | 'Blender render' | 'Concept image' }
  | { type: 'hostRequest'; reqId: number; method: 'verify'; params: { expectations: boolean } }
  | { type: 'usage'; provider: string; model: string; inputTokens: number; outputTokens: number; costUsd?: number }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  | { type: 'done'; summary: string; rationale: string; turns: number }
  | { type: 'failed'; reason: string; recoverable: boolean; blocked?: boolean };
