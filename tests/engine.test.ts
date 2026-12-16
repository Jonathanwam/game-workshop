import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db } from '../src/main/db';
import { Store } from '../src/main/store';
import { DialogueEngine, type EngineDeps } from '../src/main/dialogue/engine';
import { ProviderError, type DialogueProvider } from '../src/main/dialogue/providers';
import type { DialogueContext } from '../src/main/dialogue/prompt';
import { ZOMBIE_BRIEF } from '../src/main/dialogue/fakeScript';

let store: Store;
let projectId: string;
let calls: DialogueContext[];
let submitted: unknown[];

function engine(reply: (ctx: DialogueContext) => unknown | Promise<unknown>, extra: Partial<EngineDeps> = {}) {
  const provider: DialogueProvider = {
    id: 'stub', model: 'stub',
    async turn(ctx) { calls.push(ctx); const r = await reply(ctx); return { raw: r, usage: { inputTokens: 10, outputTokens: 5 }, latencyMs: 1 }; },
  };
  return new DialogueEngine({
    store, provider: () => ({ provider }), limits: () => ({ ok: true }),
    submitBuild: (a) => { submitted.push(a); const { job, created } = store.submitJob({ projectId: a.projectId, kind: a.kind, idempotencyKey: a.idempotencyKey, baseVersionId: null, request: a, provider: 'stub', model: 'stub', instructionsHash: '-', effectiveInstructions: '' }); return { jobId: job.id, created }; },
    activeJob: () => null, isCurrentPlay: () => true, ...extra,
  });
}

const build = { action: 'proposeBuild', spokenText: 'Okay, building!', headline: "Let's build!", choices: null, designFacts: null, brief: ZOMBIE_BRIEF, revision: null, highlightObjectId: null };
let n = 0;
const input = (text: string, extra = {}) => ({ projectId, requestId: `r${n++}`, text, source: 'voice' as const, ...extra });

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-engine-'));
  store = new Store(new Db(path.join(dir, 'w.db')));
  projectId = store.createProject('New game 1').id;
  calls = []; submitted = [];
});

describe('dialogue engine', () => {
  it('never launches a build from uncertain speech; a spoken yes confirms it', async () => {
    const e = engine(() => build);
    const first = await e.handle(input('make a zombee citty', { speechUncertain: true }));
    expect(first.local).toBe('confirm');
    expect(first.turn.choices?.map((c) => c.id)).toEqual(['yes', 'no']);
    expect(submitted.length).toBe(0);
    const yes = await e.handle(input('yes', { source: 'choice', choice: { id: 'yes', label: 'Yes!' } }));
    expect(yes.jobId).toBeTruthy();
    expect(submitted.length).toBe(1);
  });

  it('a "no" to the confirmation asks again without building', async () => {
    const e = engine(() => build);
    await e.handle(input('mumble', { speechUncertain: true }));
    const no = await e.handle(input('no'));
    expect(no.turn.spokenText).toMatch(/again/i);
    expect(submitted.length).toBe(0);
  });

  it('empty transcripts never reach the provider', async () => {
    const e = engine(() => build);
    const r = await e.handle(input('  [BLANK_AUDIO] '));
    expect(r.local).toBe('empty');
    expect(calls.length).toBe(0);
  });

  it('network failure gives a short spoken recovery and records diagnostics', async () => {
    const e = engine(() => { throw new ProviderError('offline', 'network', true); });
    const r = await e.handle(input('hello'));
    expect(r.local).toBe('provider-error');
    expect(r.turn.spokenText).toMatch(/can't reach/i);
    expect(calls.length).toBe(2); // one bounded retry
    expect(store.diagnostics().some((d) => d.area === 'dialogue')).toBe(true);
  });

  it('unsafe model output is replaced with a gentle redirect', async () => {
    const e = engine(() => ({ ...build, action: 'ask', brief: null, spokenText: 'Let us add a naked zombie' }));
    const r = await e.handle(input('more zombies'));
    expect(r.local).toBe('blocked');
    expect(r.turn.spokenText).not.toMatch(/naked/);
  });

  it('moderation failure blocks the reply', async () => {
    const e = engine(() => ({ ...build, action: 'ask', brief: null, spokenText: 'Fine words' }), { moderate: async () => false });
    expect((await e.handle(input('hi'))).local).toBe('blocked');
  });

  it('a provider refusal becomes a redirect', async () => {
    const provider: DialogueProvider = { id: 'stub', model: 'stub', async turn() { return { raw: null, refused: true, usage: { inputTokens: 1, outputTokens: 1 }, latencyMs: 1 }; } };
    const e = new DialogueEngine({ store, provider: () => ({ provider }), limits: () => ({ ok: true }), submitBuild: () => ({ error: 'x' }), activeJob: () => null, isCurrentPlay: () => true });
    expect((await e.handle(input('hi'))).local).toBe('refusal');
  });

  it('unsafe child input is not sent to the provider or stored', async () => {
    const e = engine(() => build);
    const r = await e.handle(input('show me something sexy'));
    expect(r.local).toBe('blocked');
    expect(calls.length).toBe(0);
    expect(store.recentTurns(projectId).some((t) => /sexy/.test(t.text))).toBe(false);
  });

  it('redacts personal details before the provider sees them', async () => {
    const e = engine(() => ({ ...build, action: 'ask', brief: null }));
    await e.handle(input("my name is Sam and I'm 7, make a zombie game"));
    expect(calls[0].childText).not.toMatch(/Sam|\b7\b/);
    expect(calls[0].childText).toMatch(/zombie game/);
  });

  it('applies design facts and a build proposal once', async () => {
    const e = engine(() => ({ ...build, designFacts: [{ key: 'setting', value: 'city', source: 'child' }] }));
    const r1 = await e.handle({ ...input('build it'), requestId: 'same' });
    const r2 = await e.handle({ ...input('build it'), requestId: 'same' });
    expect(r1).toBe(r2);
    expect(submitted.length).toBe(1);
    expect(store.facts(projectId)).toEqual([{ key: 'setting', value: 'city', source: 'child' }]);
    expect(store.project(projectId)!.name).toBe('Zombie Dash');
  });

  it('does not start a second build while one is running', async () => {
    const e = engine(() => build, { activeJob: () => ({ stage: 'building', phrase: 'Building' }) });
    const r = await e.handle(input('build it'));
    expect(r.jobId).toBeUndefined();
    expect(r.turn.spokenText).toMatch(/still building/i);
  });

  it('limits and missing setup produce a grown-up message without calling the provider', async () => {
    const e1 = engine(() => build, { limits: () => ({ ok: false, reason: 'Daily limit' }) });
    const r1 = await e1.handle(input('hi'));
    expect(r1.local).toBe('limit');
    expect(r1.parentNotice).toBe('Daily limit');
    const e2 = new DialogueEngine({ store, provider: () => ({ provider: null, problem: 'Add a key' }), limits: () => ({ ok: true }), submitBuild: () => ({ error: 'x' }), activeJob: () => null, isCurrentPlay: () => true });
    expect((await e2.handle(input('hi'))).local).toBe('setup');
    expect(calls.length).toBe(0);
  });

  it('starts an after-play reflection with the session stats and the chosen mode', async () => {
    const e = engine(() => ({ ...build, action: 'ask', brief: null, spokenText: 'The big zombie caught you a lot! Slower, or a power-up?' }), { mode: () => 'planner' });
    const stats = { versionNumber: 1, seconds: 95, levelsPlayed: ['City Streets'], levelsCleared: [], hurt: 5, defeats: 1, pickups: 2, jumpsBlocked: [] };
    const r = await e.handle({ projectId, requestId: 'after', text: '', source: 'event', afterPlay: stats });
    expect(r.local).toBeUndefined();
    expect(calls[0].afterPlay).toEqual(stats);
    expect(calls[0].mode).toBe('planner');
  });
});

describe('Game Designer mode', () => {
  it('greets with an open question and no picture choices', () => {
    const e = engine(() => build, { mode: () => 'designer' });
    const g = e.greeting(projectId);
    expect(g.turn.choices).toBeUndefined();
    expect(g.turn.spokenText).toMatch(/game designer/i);
  });
  it('never shows picture choices, even if the model sends some, and keeps a longer history', async () => {
    const ask = { ...build, action: 'ask', brief: null, spokenText: 'Describe the end for me. What do you see when you get there?', choices: [{ id: 'a', label: 'Finish line', picture: '🏁', color: null }, { id: 'b', label: 'Trophy', picture: '🏆', color: null }], designFacts: [{ key: 'goal', value: 'reach the end', source: 'child' }] };
    const e = engine(() => ask, { mode: () => 'designer' });
    for (let i = 0; i < 14; i++) store.addTurn(projectId, i % 2 ? 'helper' : 'child', `turn ${i}`);
    const r = await e.handle(input('I want an end'));
    expect(r.turn.choices).toBeUndefined();
    expect(calls[0].mode).toBe('designer');
    expect(calls[0].history.length).toBeGreaterThan(13);
    expect(store.facts(projectId).find((f) => f.key === 'goal')?.value).toBe('reach the end');
  });
  it('keeps inspiration cards in Game Designer mode, drops mature games, and strips them in other modes', async () => {
    const turn = { ...build, action: 'ask', brief: null, spokenText: 'Should your boost work like in Rocket League, or like in Mario Kart 8?', inspiration: { kind: 'compare', title: 'Rocket boosts', cards: [{ game: 'Rocket League', caption: 'Boost lets cars fly into the air', style: null }, { game: 'Mario Kart 8', caption: 'Mushrooms give a short speed burst', style: null }, { game: 'Grand Theft Auto V', caption: 'no', style: null }] } };
    const d = await engine(() => turn, { mode: () => 'designer' }).handle(input('a rocket car'));
    expect(d.turn.inspiration?.cards.map((c) => c.game)).toEqual(['Rocket League', 'Mario Kart 8']);
    const b = await engine(() => turn, { mode: () => 'basic' }).handle({ ...input('a rocket car'), requestId: 'other' });
    expect(b.turn.inspiration).toBeUndefined();
  });
  it('uses the designer instructions only in that mode', async () => {
    const { dialogueSystem } = await import('../src/main/dialogue/prompt');
    expect(dialogueSystem('designer')).toMatch(/Game Designer mode/);
    expect(dialogueSystem('designer')).toMatch(/set choices to null/);
    expect(dialogueSystem('designer')).toMatch(/Inspiration cards/);
    expect(dialogueSystem('basic')).not.toMatch(/Inspiration cards/);
    expect(dialogueSystem('basic')).not.toMatch(/Game Designer mode/);
    expect(dialogueSystem('planner')).not.toMatch(/Game Designer mode/);
  });
});

describe('brief normalization and pricing', () => {
  it('clips long brief fields at a word boundary without a dangling joiner', async () => {
    const { normalizeTurn } = await import('../src/main/dialogue/engine');
    const tone = 'Cartoony, exciting, and silly with big colorful splat-into-pieces explosions and lots of goofy sound effects that make everyone giggle loudly every time a rock breaks apart in space';
    const t = normalizeTurn({ action: 'build', spokenText: 'Here we go!', brief: { ...ZOMBIE_BRIEF, tone } }, null);
    const out = t?.brief?.tone ?? '';
    expect(out.length).toBeLessThanOrEqual(160);
    expect(out).not.toMatch(/\s(and|or|with)$/);
    expect(tone.startsWith(out)).toBe(true);
  });
  it('prices cache reads below fresh input', async () => {
    const { estimateUsd } = await import('../src/shared/pricing');
    expect(estimateUsd('claude-opus-5-5', 1_000_000, 0)).toBeCloseTo(4);
    expect(estimateUsd('claude-opus-5-5', 0, 0, { read: 1_000_000 })).toBeCloseTo(0.4);
    expect(estimateUsd('claude-opus-5-5', 0, 0, { write: 1_000_000 })).toBeCloseTo(5);
  });
});
