// Typed surface between the workshop renderer and the host (exposed by the workshop preload).
import type { BuildEvent, ConversationMode, ConversationTurn, JobStage, ParentSettings, ProviderId } from './contracts';

export interface ProjectSummary { id: string; name: string; thumbnailRef: string | null; updatedAt: number; hasPlayable: boolean }

export interface JobView { jobId: string; status: string; stage: JobStage; phrase: string; events: BuildEvent[]; previewRef: string | null; previewLabel: string | null; error: string | null; kind: string; canRetry: boolean }

export interface ProjectView {
  id: string; name: string; thumbnailRef: string | null;
  playable: { versionId: string; number: number; levels: string[]; summary: string; checkpointSchema: number } | null;
  previousVersion: { versionId: string; number: number } | null;
  job: JobView | null; // the active job, or the most recent one when it is recent and not yet seen
  lastHelper: { turnId: string; turn: ConversationTurn } | null;
  mode: ConversationMode;
  plan: { key: string; value: string }[]; // design facts so far, shown as "Our game plan"
}

export interface BootState {
  projects: ProjectSummary[];
  current: ProjectView | null;
  screen: 'home' | 'workshop' | 'play';
  provider: ProviderId;
  typedInputAllowed: boolean;
  demoMode: boolean;
  speech: { whisper: boolean; engine: string };
  pinSet: boolean;
  appVersion: string;
}

export interface TalkResult {
  turnId: string; turn: ConversationTurn; jobId?: string; highlightObjectId?: string; local?: string;
}

export interface PlayOpenResult { ok: boolean; restored: 'checkpoint' | 'level-start' | 'fresh'; message?: string }

export interface SnapshotSummary { snapshotId: string; checkpointId: string; levelId: string; strongMatch: { id: string; label: string } | null; candidates: { id: string; label: string }[] }

export type HostEvent =
  | { kind: 'job'; projectId: string; event: BuildEvent }
  | { kind: 'project'; projectId: string; view: ProjectView }
  | { kind: 'play'; status: { playing: boolean; paused: boolean; versionId?: string; versionNumber?: number; levelId?: string; levels?: { id: string; name: string }[] } }
  | { kind: 'gameEvent'; type: string; label?: string }
  | { kind: 'picked'; objectId: string | null; label?: string }
  | { kind: 'playCrash'; message: string }
  | { kind: 'parentNotice'; message: string }
  | { kind: 'focus' };

export interface ParentView {
  settings: ParentSettings;
  keys: { anthropic: { set: boolean; hint: string }; openai: { set: boolean; hint: string } };
  secureStorage: boolean;
  voices: string[];
  speech: { whisper: boolean; models: string[]; dir: string; kokoro: boolean; ttsInUse: 'kokoro' | 'windows' };
  blender: { detected: string | null };
  usage: { today: { requests: number; usd: number }; month: { requests: number; usd: number }; byProvider: { provider: string; model: string; requests: number; usd: number }[] };
  effectiveInstructions: { text: string; hash: string; sources: { layer: string; name: string; chars: number }[] };
  skills: { id: string; name: string; fileName: string; enabled: boolean; scope: string; projectId: string | null }[];
  projectInstructions: string;
  projects: { id: string; name: string; versions: { id: string; number: number; summary: string; createdAt: number; playable: boolean }[]; jobs: { id: string; status: string; kind: string; provider: string; model: string; error: string | null; createdAt: number }[] }[];
  diagnostics: { ts: number; level: string; area: string; message: string }[];
  notices: string[];
  supervisor: { available: boolean; running: boolean; pid: number | null };
  dataDir: string;
}
