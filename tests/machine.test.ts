import { describe, expect, it } from 'vitest';
import { reducer, initialState, canPlay, isBuilding, type UiState } from '../src/renderer/state/machine';
import type { BuildEvent } from '../src/shared/contracts';
import type { ProjectView } from '../src/shared/ipc';

const project = (playable: boolean): ProjectView => ({
  id: 'p1', name: 'Zombie Dash', thumbnailRef: null,
  playable: playable ? { versionId: 'v1', number: 1, levels: ['city'], summary: '', checkpointSchema: 1 } : null,
  previousVersion: null, job: null, lastHelper: null, mode: 'basic', plan: [],
});
const ev = (seq: number, stage: BuildEvent['stage'], extra: Partial<BuildEvent> = {}): BuildEvent => ({ jobId: 'j1', seq, ts: seq, stage, phrase: stage, terminal: false, speak: false, ...extra });
const base = (over: Partial<UiState> = {}): UiState => ({ ...initialState, screen: 'workshop', project: project(false), ...over });

describe('voice taps', () => {
  it('first tap records, second sends, extra taps while sending or thinking are ignored', () => {
    let s = reducer(base(), { type: 'MIC_TAP' });
    expect(s.voice).toBe('listening');
    s = reducer(s, { type: 'MIC_TAP' });
    expect(s.voice).toBe('sending');
    expect(s.requestSeq).toBe(1);
    const again = reducer(s, { type: 'MIC_TAP' });
    expect(again).toBe(s);
    s = reducer(s, { type: 'TRANSCRIBED', text: 'zombies' });
    expect(s.voice).toBe('thinking');
    expect(reducer(s, { type: 'MIC_TAP' })).toBe(s);
  });

  it('tapping while the helper speaks interrupts and starts listening', () => {
    const s = reducer(base({ voice: 'speaking' }), { type: 'MIC_TAP' });
    expect(s.voice).toBe('listening');
  });

  it('a picture choice cannot be sent twice while thinking', () => {
    const s1 = reducer(base(), { type: 'SEND_CHOICE' });
    const s2 = reducer(s1, { type: 'SEND_CHOICE' });
    expect(s2).toBe(s1);
    expect(s1.requestSeq).toBe(1);
  });

  it('silence returns to idle; mic failure records an error', () => {
    const listening = reducer(base(), { type: 'MIC_TAP' });
    expect(reducer(listening, { type: 'NOTHING_HEARD' }).voice).toBe('idle');
    const failed = reducer(listening, { type: 'MIC_FAILED', message: 'no mic' });
    expect(failed.voice).toBe('idle');
    expect(failed.error?.kind).toBe('mic');
  });

  it('a duplicate turn result is applied once', () => {
    const s1 = reducer(base({ voice: 'thinking' }), { type: 'TURN', turnId: 't1', turn: { action: 'ask', spokenText: 'Fast or slow?' } });
    const s2 = reducer(s1, { type: 'TURN', turnId: 't1', turn: { action: 'ask', spokenText: 'Fast or slow?' } });
    expect(s2.reply).toBe(s1.reply);
  });
});

describe('build events', () => {
  it('ignores duplicate and out-of-order events', () => {
    let s = reducer(base(), { type: 'JOB_EVENT', event: ev(0, 'queued') });
    s = reducer(s, { type: 'JOB_EVENT', event: ev(1, 'designing') });
    s = reducer(s, { type: 'JOB_EVENT', event: ev(2, 'writing_code', { phrase: 'Adding zombies' }) });
    const dup = reducer(s, { type: 'JOB_EVENT', event: ev(1, 'designing') });
    expect(dup).toBe(s);
    expect(s.job?.phrase).toBe('Adding zombies');
    expect(s.job?.events.length).toBe(3);
    expect(isBuilding(s)).toBe(true);
  });

  it('a terminal failure offers retry and stops building', () => {
    let s = reducer(base(), { type: 'JOB_EVENT', event: ev(0, 'designing') });
    s = reducer(s, { type: 'JOB_EVENT', event: ev(1, 'failed', { terminal: true }) });
    expect(s.job?.status).toBe('failed');
    expect(s.job?.canRetry).toBe(true);
    expect(isBuilding(s)).toBe(false);
  });

  it('keeps the latest preview reference and label', () => {
    let s = reducer(base(), { type: 'JOB_EVENT', event: ev(0, 'checking', { previewRef: 'p1', previewLabel: 'In-game preview' }) });
    s = reducer(s, { type: 'JOB_EVENT', event: ev(1, 'promoting') });
    expect(s.job?.previewRef).toBe('p1');
    expect(s.job?.previewLabel).toBe('In-game preview');
  });
});

describe('Play availability', () => {
  it('Play is unavailable without a verified version', () => {
    expect(canPlay(base())).toBe(false);
  });
  it('Play is available once a version is promoted, but not while recording', () => {
    expect(canPlay(base({ project: project(true) }))).toBe(true);
    expect(canPlay(base({ project: project(true), voice: 'listening' }))).toBe(false);
  });
});

describe('in-game conversation', () => {
  it('talking pauses with a snapshot; keep playing resumes the same instance', () => {
    let s = reducer(base({ project: project(true) }), { type: 'PLAY_OPENED' });
    expect(s.screen).toBe('play');
    s = reducer(s, { type: 'PLAY_TALK_START', snapshot: { snapshotId: 's1', checkpointId: 'c1', levelId: 'mars', strongMatch: { id: 'crate-1', label: 'supply crate' }, candidates: [] } });
    expect(s.play.paused).toBe(true);
    expect(s.play.talking).toBe(true);
    s = reducer(s, { type: 'PICKED', id: 'crate-1', label: 'supply crate' });
    expect(s.play.picked?.id).toBe('crate-1');
    s = reducer(s, { type: 'PLAY_RESUMED' });
    expect(s.play.paused).toBe(false);
    expect(s.play.talking).toBe(false);
    expect(s.play.snapshot).toBeNull();
    expect(s.play.open).toBe(true);
  });
  it('back to workshop closes play', () => {
    const s = reducer(reducer(base({ project: project(true) }), { type: 'PLAY_OPENED' }), { type: 'PLAY_CLOSED' });
    expect(s.screen).toBe('workshop');
    expect(s.play.open).toBe(false);
  });
});
