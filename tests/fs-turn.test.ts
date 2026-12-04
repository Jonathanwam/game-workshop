import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanRelative, safeResolve, walkFiles } from '../src/shared/fsSafety';
import { normalizeTurn, turnIsSafe } from '../src/main/dialogue/engine';
import { composeInstructions } from '../src/main/settings';
import { fakeTurn } from '../src/main/dialogue/fakeScript';
import type { GameplaySnapshot } from '../src/shared/contracts';

describe('path safety', () => {
  it('rejects traversal, absolute paths, devices and streams', () => {
    for (const bad of ['../x.js', 'src/../../x', 'C:/Windows/win.ini', '\\\\server\\share', 'src/con.js', 'src/a.js:stream', 'src/a.js.', '']) {
      expect(() => cleanRelative(bad), bad).toThrow();
    }
    expect(cleanRelative('src\\levels\\mars.js')).toBe('src/levels/mars.js');
  });
  it('refuses to follow a junction out of the workspace', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-fs-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-out-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
    fs.mkdirSync(path.join(root, 'src'));
    fs.symlinkSync(outside, path.join(root, 'src', 'link'), 'junction');
    expect(() => safeResolve(root, 'src/link/secret.txt')).toThrow();
    expect(() => walkFiles(root)).toThrow();
    expect(safeResolve(root, 'src/main.js')).toBe(path.join(fs.realpathSync.native(root), 'src', 'main.js'));
  });
});

describe('turn validation', () => {
  it('clamps lengths, drops non-emoji pictures, and requires a revision for proposeRevision', () => {
    const t = normalizeTurn({ action: 'ask', spokenText: 'x'.repeat(400), headline: 'A very long headline that goes on and on', choices: [{ id: 'City!', label: 'City', picture: '<b>', color: null }], designFacts: null, brief: null, revision: null, highlightObjectId: null }, null)!;
    expect(t.spokenText.length).toBeLessThanOrEqual(320);
    expect(t.headline!.length).toBeLessThanOrEqual(32);
    expect(t.choices![0].picture).toBe('⭐');
    expect(t.choices![0].id).toBe('city-');
    expect(normalizeTurn({ action: 'proposeRevision', spokenText: 'ok', revision: null }, null)!.action).toBe('ask');
  });
  it('rejects malformed turns and flags unsafe ones', () => {
    expect(normalizeTurn({ action: 'launchMissiles', spokenText: 'hi' }, null)).toBeNull();
    expect(normalizeTurn('nope', null)).toBeNull();
    expect(turnIsSafe({ action: 'ask', spokenText: 'Want a sexy hero?' })).toBe(false);
  });
  it('drops highlight ids when there is no gameplay snapshot', () => {
    expect(normalizeTurn({ action: 'ask', spokenText: 'hi', highlightObjectId: 'crate-1' }, null)!.highlightObjectId).toBeUndefined();
  });
});

describe('instruction precedence', () => {
  it('orders app > global > skill > project > child and hashes the result', () => {
    const r = composeInstructions([
      { layer: 'child', name: 'Design', text: 'zombies' },
      { layer: 'project', name: 'P', text: 'project rule' },
      { layer: 'app', name: 'App', text: 'app rule' },
      { layer: 'global', name: 'G', text: 'global rule' },
      { layer: 'skill', name: 'S', text: 'skill text' },
    ]);
    const order = ['app rule', 'global rule', 'skill text', 'project rule', 'zombies'].map((x) => r.text.indexOf(x));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(r.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(r.sources.map((s) => s.layer)).toEqual(['app', 'global', 'skill', 'project', 'child']);
  });
});

describe('scripted demo dialogue', () => {
  const snap = (strong?: string): GameplaySnapshot => ({
    snapshotId: 's', projectId: 'p', buildId: 'v2', versionNumber: 2, playInstanceId: 'i', levelId: 'mars', checkpointRef: 'c',
    player: { position: [0, 0, -30], facingDegrees: 0 }, events: [], strongMatchId: strong, capturedAt: 0,
    nearby: [
      { id: 'crate-1', label: 'supply crate', kind: 'crate', position: [0, 0, -32], radius: 0.9, blocking: true, interactable: false, distance: 1, inFront: true, score: 9 },
      { id: 'barrel-1', label: 'fuel barrel', kind: 'barrel', position: [-3.6, 0, -21], radius: 0.45, blocking: true, interactable: false, distance: 5, inFront: false, score: 1 },
    ],
  });
  const ctx = (text: string, s: GameplaySnapshot | null) => ({ projectName: 'Z', facts: [], brief: null, playable: { number: 2, levels: ['city', 'mars'], summary: '' }, activeJob: null, lastFailure: null, history: [], snapshot: s, childText: text, speechUncertain: false });
  it('grounds "this thing" to the strong match and highlights it', () => {
    const t = fakeTurn(ctx('jump over this thing', snap('crate-1')));
    expect(t.highlightObjectId).toBe('crate-1');
    expect(t.spokenText).toMatch(/crate/);
  });
  it('asks which one when ambiguous', () => {
    const t = fakeTurn(ctx('jump over that', snap()));
    expect(t.action).toBe('ask');
    expect(t.choices?.length).toBe(2);
  });

  it('reflects after play with ideas tied to what happened', () => {
    const t = fakeTurn({ ...ctx('', null), afterPlay: { versionNumber: 1, seconds: 60, levelsPlayed: ['City Streets'], levelsCleared: [], hurt: 4, defeats: 1, pickups: 0, jumpsBlocked: [] } });
    expect(t.action).toBe('ask');
    expect(t.spokenText).toMatch(/caught you/);
    expect(t.choices?.length).toBe(3);
  });
  it('designer mode interviews without picture choices, then builds after the plan is confirmed', () => {
    const base = { ...ctx('a rowboat going down a fast river', null), playable: null, mode: 'designer' as const };
    const t1 = fakeTurn(base);
    expect(t1.choices).toBeUndefined();
    expect(t1.spokenText).toMatch(/goal/);
    expect(t1.designFacts?.[0].key).toBe('idea');
    const facts = [{ key: 'idea', value: 'rowboat', source: 'child' as const }, { key: 'goal', value: 'an end', source: 'child' as const }];
    const t2 = fakeTurn({ ...base, childText: 'confetti and a finish line', facts });
    expect(t2.choices).toBeUndefined();
    expect(t2.action).toBe('ask');
    const done = fakeTurn({ ...base, childText: 'yes', facts: [...facts, { key: 'end', value: 'confetti', source: 'child' as const }, { key: 'challenge', value: 'rocks', source: 'child' as const }] });
    expect(done.action).toBe('proposeBuild');
  });
  it('planner mode asks a design question about the goal first', () => {
    const t = fakeTurn({ ...ctx('I want a zombie shooter', null), playable: null, mode: 'planner' });
    expect(t.headline).toMatch(/plan/i);
    expect(t.spokenText).toMatch(/goal/);
  });
});
