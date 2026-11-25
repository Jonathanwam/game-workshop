// Pure workshop UI state machine. Side effects (recording, sending, speaking) are performed by
// the controller in response to the state this reducer produces, so taps and events can be
// tested without a DOM.
import type { BuildEvent, ConversationTurn } from '../../shared/contracts';
import type { JobView, ProjectView, SnapshotSummary } from '../../shared/ipc';

export type Voice = 'idle' | 'listening' | 'sending' | 'thinking' | 'speaking';
export type Screen = 'home' | 'workshop' | 'play';

export interface UiState {
  screen: Screen;
  voice: Voice;
  project: ProjectView | null;
  reply: { turnId: string; turn: ConversationTurn } | null;
  job: JobView | null;
  seenSeq: Record<string, number>;
  play: { open: boolean; paused: boolean; talking: boolean; snapshot: SnapshotSummary | null; levelId?: string; versionNumber?: number; picked: { id: string; label?: string } | null; notice: string | null };
  requestSeq: number;       // increments on each Send; used to build request ids
  error: { kind: 'mic' | 'provider' | 'play' | 'speech'; message: string } | null;
  heard: string | null;     // what the child said (shown small)
}

export const initialState: UiState = {
  screen: 'home', voice: 'idle', project: null, reply: null, job: null, seenSeq: {},
  play: { open: false, paused: false, talking: false, snapshot: null, picked: null, notice: null },
  requestSeq: 0, error: null, heard: null,
};

export type Action =
  | { type: 'BOOT'; screen: Screen; project: ProjectView | null }
  | { type: 'PROJECT'; project: ProjectView | null; screen?: Screen }
  | { type: 'MIC_TAP' }
  | { type: 'MIC_FAILED'; message: string }
  | { type: 'TRANSCRIBED'; text: string }
  | { type: 'NOTHING_HEARD' }
  | { type: 'SEND_CHOICE' }
  | { type: 'TURN'; turnId: string; turn: ConversationTurn }
  | { type: 'TURN_FAILED'; message: string }
  | { type: 'SPEAK_START' }
  | { type: 'SPEAK_END' }
  | { type: 'JOB_EVENT'; event: BuildEvent }
  | { type: 'PLAY_OPENED'; notice?: string | null }
  | { type: 'PLAY_STATUS'; playing: boolean; paused: boolean; levelId?: string; versionNumber?: number }
  | { type: 'PLAY_TALK_START'; snapshot: SnapshotSummary | null }
  | { type: 'PLAY_RESUMED' }
  | { type: 'PLAY_CLOSED' }
  | { type: 'PICKED'; id: string | null; label?: string }
  | { type: 'LOCAL_REPLY'; turnId: string; headline: string; text: string }
  | { type: 'CLEAR_ERROR' };

// Is Play available right now? Only a promoted (verified) version can be played.
export function canPlay(s: UiState): boolean {
  return !!s.project?.playable && s.voice !== 'listening' && s.voice !== 'sending';
}

export function isBuilding(s: UiState): boolean {
  return !!s.job && ['queued', 'running', 'verifying'].includes(s.job.status);
}

export function reducer(s: UiState, a: Action): UiState {
  switch (a.type) {
    case 'BOOT':
      return { ...s, screen: a.screen, project: a.project, job: a.project?.job ?? null, reply: a.project?.lastHelper ?? null, seenSeq: seedSeen(a.project?.job ?? null) };
    case 'PROJECT': {
      const job = a.project?.job ?? null;
      return { ...s, project: a.project, screen: a.screen ?? s.screen, job: mergeJob(s.job, job), seenSeq: { ...s.seenSeq, ...seedSeen(job) }, reply: a.screen === 'workshop' && a.project?.lastHelper ? a.project.lastHelper : s.reply };
    }
    case 'MIC_TAP':
      // First tap records; second tap sends. Taps while sending/thinking are ignored.
      if (s.voice === 'idle' || s.voice === 'speaking') return { ...s, voice: 'listening', error: null, heard: null };
      if (s.voice === 'listening') return { ...s, voice: 'sending', requestSeq: s.requestSeq + 1 };
      return s;
    case 'MIC_FAILED':
      return { ...s, voice: 'idle', error: { kind: 'mic', message: a.message } };
    case 'NOTHING_HEARD':
      return { ...s, voice: 'idle' };
    case 'TRANSCRIBED':
      return s.voice === 'sending' ? { ...s, voice: 'thinking', heard: a.text } : s;
    case 'SEND_CHOICE':
      if (s.voice === 'sending' || s.voice === 'thinking') return s;
      return { ...s, voice: 'thinking', requestSeq: s.requestSeq + 1 };
    case 'TURN':
      if (s.reply?.turnId === a.turnId && a.turnId) return { ...s, voice: s.voice === 'thinking' ? 'idle' : s.voice }; // duplicate result
      return { ...s, voice: 'idle', reply: { turnId: a.turnId, turn: a.turn } };
    case 'TURN_FAILED':
      return { ...s, voice: 'idle', error: { kind: 'provider', message: a.message } };
    case 'SPEAK_START':
      return s.voice === 'idle' ? { ...s, voice: 'speaking' } : s;
    case 'SPEAK_END':
      return s.voice === 'speaking' ? { ...s, voice: 'idle' } : s;
    case 'JOB_EVENT': {
      const seen = s.seenSeq[a.event.jobId] ?? -1;
      if (a.event.seq <= seen) return s; // duplicate or replayed event
      const base: JobView = s.job && s.job.jobId === a.event.jobId ? s.job : { jobId: a.event.jobId, status: 'running', stage: a.event.stage, phrase: '', events: [], previewRef: null, previewLabel: null, error: null, kind: 'new', canRetry: false };
      const terminalStatus = a.event.stage === 'done' ? 'succeeded' : a.event.stage === 'failed' ? 'failed' : a.event.stage === 'interrupted' ? 'interrupted' : a.event.stage === 'blocked' ? 'blocked' : null;
      const job: JobView = {
        ...base, stage: a.event.stage, phrase: a.event.phrase, events: [...base.events, a.event].slice(-30),
        previewRef: a.event.previewRef ?? base.previewRef, previewLabel: a.event.previewLabel ?? base.previewLabel,
        status: terminalStatus ?? (base.status === 'queued' ? 'running' : base.status), canRetry: terminalStatus !== null && terminalStatus !== 'succeeded',
      };
      return { ...s, job, seenSeq: { ...s.seenSeq, [a.event.jobId]: a.event.seq } };
    }
    case 'PLAY_OPENED':
      return { ...s, screen: 'play', play: { ...s.play, open: true, paused: false, talking: false, snapshot: null, picked: null, notice: a.notice ?? null } };
    case 'PLAY_STATUS':
      return { ...s, play: { ...s.play, open: a.playing, paused: a.paused, levelId: a.levelId ?? s.play.levelId, versionNumber: a.versionNumber ?? s.play.versionNumber } };
    case 'PLAY_TALK_START':
      return { ...s, play: { ...s.play, paused: true, talking: true, snapshot: a.snapshot ?? s.play.snapshot, picked: null, notice: null } };
    case 'PLAY_RESUMED':
      return { ...s, voice: s.voice === 'speaking' ? 'idle' : s.voice, play: { ...s.play, paused: false, talking: false, snapshot: null, picked: null } };
    case 'PLAY_CLOSED':
      return { ...s, screen: 'workshop', play: { ...initialState.play } };
    case 'PICKED':
      return { ...s, play: { ...s.play, picked: a.id ? { id: a.id, label: a.label } : null } };
    case 'LOCAL_REPLY':
      // App-generated lines (build finished, failed...) shown and replayable like helper turns.
      return { ...s, reply: { turnId: a.turnId, turn: { action: 'reply', spokenText: a.text, headline: a.headline } } };
    case 'CLEAR_ERROR':
      return { ...s, error: null };
    default:
      return s;
  }
}

function seedSeen(job: JobView | null): Record<string, number> {
  if (!job || !job.events.length) return {};
  return { [job.jobId]: Math.max(...job.events.map((e) => e.seq)) };
}

function mergeJob(current: JobView | null, incoming: JobView | null): JobView | null {
  if (!incoming) return null;
  if (current && current.jobId === incoming.jobId && current.events.length > incoming.events.length) return { ...incoming, events: current.events };
  return incoming;
}
