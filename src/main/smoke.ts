// End-to-end smoke harness. Runs inside the real app with the keyless demo provider. It drives the
// workshop through the renderer's own handlers (no simulated mouse or keyboard input) and the game
// through the adapter protocol, saves app-rendered screenshots, writes a JSON report, and exits.
//   electron . --smoke            full city -> Mars -> crate story
//   electron . --smoke --phase0   just the embedded-scene protocol check
import { app, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { Store } from './store';
import type { JobManager } from './jobs/manager';
import type { DialogueEngine } from './dialogue/engine';
import type { PlayController } from './game/play';
import type { SettingsService } from './settings';
import type { SpeechService } from './speech';
import type { ProjectView } from '../shared/ipc';
import { buildGame } from '../build/recipe';
import { verifyArtifact } from './game/verifier';
import type { SecretStore } from './secrets';
import { GameInstance } from './game/instance';
import { gameSession, serveDir, GAME_SCHEME } from './game/protocol';
import { resources, appRoot } from './resources';
import { copyTree } from '../shared/fsSafety';

interface Deps {
  store: Store; secrets: SecretStore; jobs: JobManager; engine: DialogueEngine; play: () => PlayController; win: () => BrowserWindow; settings: SettingsService; speech: SpeechService;
  projectView: (id: string) => ProjectView | null; setCurrent: (id: string) => void;
}

type Check = { name: string; ok: boolean; detail?: string; ms?: number };

export async function runSmoke(d: Deps): Promise<void> {
  const outDir = process.env.GW_SMOKE_OUT || path.join(appRoot(), 'test-results', 'smoke');
  fs.mkdirSync(outDir, { recursive: true });
  const checks: Check[] = [];
  const t0 = Date.now();
  let step = Date.now();
  const check = (name: string, ok: boolean, detail?: string) => { checks.push({ name, ok, detail, ms: Date.now() - step }); step = Date.now(); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`); };
  const finish = (code: number) => {
    const report = { ok: checks.every((c) => c.ok), totalMs: Date.now() - t0, electron: process.versions.electron, node: process.versions.node, chrome: process.versions.chrome, checks };
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`SMOKE ${report.ok ? 'PASSED' : 'FAILED'} (${checks.filter((c) => c.ok).length}/${checks.length}) in ${Math.round(report.totalMs / 1000)}s -> ${outDir}`);
    d.jobs.shutdown(); d.speech.stop();
    app.exit(report.ok ? code : 1);
  };
  const win = d.win();
  const R = <T = unknown>(js: string): Promise<T> => win.webContents.executeJavaScript(js, true) as Promise<T>;
  const shot = async (name: string) => {
    try {
      // Hidden windows do not repaint on their own; force a fresh frame first.
      win.webContents.invalidate();
      await new Promise((r) => setTimeout(r, 400));
      const img = await win.webContents.capturePage(undefined, { stayHidden: false });
      fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG());
      fs.writeFileSync(path.join(outDir, `${name}.state.json`), JSON.stringify(await R('window.__gwSmoke && window.__gwSmoke.state()'), null, 1));
    } catch (e) { console.log(`screenshot ${name} failed: ${(e as Error).message}`); }
  };
  const gameShot = async (name: string) => {
    const wc = d.play().debugWebContents();
    if (!wc) return;
    try { const img = await wc.capturePage(); fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG()); } catch { /* optional */ }
  };
  const waitFor = async <T>(fn: () => T | Promise<T>, ms: number, label: string): Promise<NonNullable<T>> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v as NonNullable<T>;
      if (Date.now() > end) throw new Error(`Timed out waiting for ${label}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  };

  try {
    await waitFor(() => !win.webContents.isLoading(), 20000, 'renderer');
    await waitFor(() => R<boolean>('!!window.__gwSmoke'), 20000, 'smoke hook');

    // ---- Phase 0: an embedded scene in the isolated runtime, pause/resume through the protocol.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-smoke-'));
    const ws = path.join(tmp, 'ws');
    copyTree(path.join(resources.fixturesDir, 'games', 'zombie-dash'), ws);
    const variants = JSON.parse(fs.readFileSync(path.join(ws, 'variants.json'), 'utf8'));
    const { title: _t, ...cfg } = variants.city;
    fs.writeFileSync(path.join(ws, 'src', 'config.js'), `export const CONFIG = ${JSON.stringify(cfg)};\n`);
    const built = await buildGame(ws, path.join(tmp, 'dist'), { threeDir: resources.threeDir, kitDir: resources.kitDir });
    check('fixture builds with the trusted recipe', built.ok, built.ok ? `${built.manifest!.files.length} files in ${built.ms} ms` : built.errors.join('; '));
    const v0 = await verifyArtifact({ artifactDir: path.join(tmp, 'dist'), sourceDir: path.join(ws, 'src'), previewFile: path.join(outDir, 'phase0-preview.jpg') });
    check('fixture passes host verification (ready, movement, checkpoint, probes, frame)', v0.ok, v0.ok ? `ready ${v0.evidence.readyMs} ms, moved ${v0.evidence.movement.distance} (${v0.evidence.movement.input}), ${v0.evidence.renderedPixels.distinctColors} colour groups` : v0.failures.join('; '));
    // Every new AI-built game starts from the kit starter, so it must build and pass the same checks.
    const sws = path.join(tmp, 'starter');
    copyTree(path.join(resources.kitDir, 'starter'), sws);
    const sb = await buildGame(sws, path.join(tmp, 'starter-dist'), { threeDir: resources.threeDir, kitDir: resources.kitDir });
    const sv = sb.ok ? await verifyArtifact({ artifactDir: path.join(tmp, 'starter-dist'), sourceDir: path.join(sws, 'src'), previewFile: path.join(outDir, 'starter-preview.jpg') }) : null;
    check('kit starter (art kit example) builds and passes host verification', !!sv?.ok, sv ? (sv.ok ? `probes ${sv.evidence.probes.map((p) => `${p.name}:${p.ok}`).join(', ')}; ${sv.evidence.renderedPixels.distinctColors} colour groups` : sv.failures.join('; ')) : sb.errors.join('; '));
    // Direct pause/resume and event round trip in a sandboxed view.
    {
      const key = 'smoke-p0';
      serveDir(key, path.join(tmp, 'dist'));
      const { BrowserWindow: BW } = await import('electron');
      const w = new BW({ show: false, width: 960, height: 540, webPreferences: { session: gameSession('gw-smoke'), sandbox: true, contextIsolation: true, nodeIntegration: false, preload: resources.preloadGame, backgroundThrottling: false } });
      const inst = new GameInstance(w.webContents, { projectId: '-', versionId: '-', servedKey: key, purpose: 'verify' });
      void w.loadURL(inst.url(`${GAME_SCHEME}://${key}/index.html`));
      const ready = await inst.ready;
      const before = await inst.request<{ tick: number }>('pause');
      await new Promise((r) => setTimeout(r, 300));
      const during = await inst.request<{ tick: number }>('getState');
      await inst.request('resume');
      await inst.request('pause');
      await inst.request('simulate', { steps: [{ frames: 30, input: { up: true } }, { frames: 1, input: { jump: true } }, { frames: 5, input: {} }] });
      const events = inst.events.map((e) => e.type);
      const isolation = await w.webContents.executeJavaScript(`(async () => JSON.stringify({ node: typeof require, process: typeof process, workshop: typeof window.workshop, host: Object.keys(window.gwHost || {}), net: await fetch('https://example.com').then(() => 'reachable', () => 'blocked'), file: await fetch('file:///C:/Windows/win.ini').then(() => 'reachable', () => 'blocked') }))()`, true);
      check('protocol: ready, pause holds the simulation, resume, structured events', ready.levels[0].id === 'city' && before.tick === during.tick && events.includes('level_start') && events.includes('jump'), `levels=${ready.levels.map((l) => l.id)} tick ${before.tick}->${during.tick} while paused; events=${[...new Set(events)].join(',')}`);
      const iso = JSON.parse(isolation);
      check('game renderer isolation (no Node, no workshop IPC, no network)', iso.node === 'undefined' && iso.process === 'undefined' && iso.workshop === 'undefined' && iso.net === 'blocked' && iso.file === 'blocked' && iso.host.join(',') === 'post,onMessage', isolation);
      inst.dispose(); w.destroy();
    }
    if (process.argv.includes('--phase0')) { finish(0); return; }

    // ---- Phase 2: on-device speech round trip (installed voice -> whisper), no audio kept.
    if (d.speech.status().whisper) {
      const ttsStart = Date.now();
      const spoken = await d.speech.speak('I want a zombie game in the city with a big slow zombie.');
      check(`reply voice (${d.speech.ttsEngineInUse()})`, spoken.length > 1000, `${Math.round(spoken.length / 1024)} KB WAV in ${Date.now() - ttsStart} ms (first call may include model load)`);
      const t2 = Date.now();
      await d.speech.speak('Want a little jump over it?');
      check('voice latency for one short sentence', true, `${Date.now() - t2} ms`);
      const tStart = Date.now();
      const heard = await d.speech.transcribe(resampleWav16k(spoken));
      check('on-device speech round trip (reply voice -> whisper)', /zombie/i.test(heard.text) && /city/i.test(heard.text), `${heard.engine}: "${heard.text}" in ${Date.now() - tStart} ms (first call includes model load)`);
      const again = Date.now();
      const heard2 = await d.speech.transcribe(resampleWav16k(await d.speech.speak('Make the jump bigger.')));
      check('warm whisper latency', /jump/i.test(heard2.text), `"${heard2.text}" in ${Date.now() - again} ms`);
      const leftovers = fs.existsSync(path.join(process.env.GW_DATA_DIR ?? '', 'tmp-audio')) ? fs.readdirSync(path.join(process.env.GW_DATA_DIR ?? '', 'tmp-audio')).length : 0;
      check('no raw recordings kept on disk', leftovers === 0, `${leftovers} files`);
    } else {
      check('on-device speech round trip', true, 'skipped: whisper not installed on this PC');
    }

    // ---- Phase 1+: the scripted story through the real UI handlers.
    await shot('01-home');
    await R('window.__gwSmoke.newProject()');
    await waitFor(() => R<boolean>(`window.__gwSmoke.state().screen === 'workshop' && !!window.__gwSmoke.state().reply`), 10000, 'greeting');
    await shot('02-greeting');
    const st = () => R<{ screen: string; voice: string; headline?: string; reply?: string; action?: string; choices?: string[]; job: { id: string; status: string; stage: string; phrase: string } | null; playable: number | null; play: { open: boolean; paused: boolean; talking: boolean; snapshot: { snapshotId: string; checkpointId: string; strongMatch: { id: string; label: string } | null; candidates: { id: string }[] } | null } }>('window.__gwSmoke.state()');
    const idle = () => waitFor(async () => (await st()).voice === 'idle', 15000, 'idle voice');

    // Double tap protection: two MIC_TAPs send once; a third while thinking is ignored.
    await R(`(() => { const s = window.__gwSmoke; s.dispatch({ type: 'MIC_TAP' }); s.dispatch({ type: 'MIC_TAP' }); s.dispatch({ type: 'MIC_TAP' }); })()`);
    const afterTaps = await st();
    check('double tap: first records, second sends, third ignored', afterTaps.voice === 'sending', `voice=${afterTaps.voice}`);
    await R(`window.__gwSmoke.dispatch({ type: 'NOTHING_HEARD' })`);

    await R(`window.__gwSmoke.say('I want a zombie game in the city')`);
    await idle();
    let s1 = await st();
    check('one concrete question with picture choices', s1.action === 'ask' && (s1.choices?.length ?? 0) >= 2, `${s1.headline}: ${s1.reply} [${s1.choices}]`);
    await shot('03-question-choices');
    const beforeChoice = s1.reply;
    await R(`window.__gwSmoke.choose('both')`);
    await idle();
    s1 = await st();
    check('picture choice right after a spoken turn gets a new answer (no repeated question)', s1.action === 'ask' && s1.reply !== beforeChoice, s1.reply);
    const pid = d.store.getUi<string>('currentProject')!;

    // "You pick" -> proposeBuild -> exactly one job, even if the turn is applied twice.
    const jobsBefore = d.store.jobs(pid).length;
    const dup1 = d.engine.handle({ projectId: pid, requestId: 'dup-test', text: 'you pick', source: 'typed' });
    const dup2 = d.engine.handle({ projectId: pid, requestId: 'dup-test', text: 'you pick', source: 'typed' });
    const [o1, o2] = await Promise.all([dup1, dup2]);
    check('duplicate Send produces one turn and one job', o1 === o2 && !!o1.jobId && d.store.jobs(pid).length === jobsBefore + 1, `job=${o1.jobId} action=${o1.turn.action}`);
    const resubmit = d.jobs.submit({ projectId: pid, idempotencyKey: `turn:${o1.turnId}`, kind: 'new', brief: d.store.brief(pid)! });
    check('applying the same build proposal twice does not create a second job', 'jobId' in resubmit && resubmit.jobId === o1.jobId && !resubmit.created);
    await R(`window.__gwSmoke.openProject(${JSON.stringify(pid)})`);
    await waitFor(async () => (await st()).job?.stage && (await st()).job!.stage !== 'queued', 20000, 'build start');
    const pBefore = await R<boolean>(`!!document.querySelector('[data-testid=play]')`);
    check('Play unavailable before a verified version exists', !pBefore);
    await waitFor(async () => ['checking', 'building', 'writing_code'].includes((await st()).job?.stage ?? ''), 30000, 'build stage');
    await shot('04-building');
    // Minimize and restore while building: the job keeps going and the view re-syncs.
    win.minimize();
    await new Promise((r) => setTimeout(r, 600));
    const midJob = d.store.job(o1.jobId!);
    win.restore();
    check('minimized window keeps the build running', !!midJob && ['running', 'verifying', 'succeeded'].includes(midJob.status), midJob?.status);
    const j1 = await waitFor(() => { const j = d.store.job(o1.jobId!); return j && ['succeeded', 'failed', 'interrupted', 'blocked'].includes(j.status) ? j : null; }, 180000, 'first build');
    const ev1 = d.store.jobEvents(j1.id);
    check('city build verified and promoted', j1.status === 'succeeded', `${j1.status} ${j1.error ?? ''}; stages: ${[...new Set(ev1.map((e) => e.stage))].join('>')}`);
    const seqOk = ev1.every((e, i) => e.seq === i) && ev1.some((e) => e.previewLabel === 'In-game preview');
    check('job events are monotonic with a labelled in-game preview', seqOk, `${ev1.length} events`);
    const v1 = d.store.playableVersion(pid)!;
    const smoke1 = JSON.parse(v1.smoke);
    check('city has fast and slow big zombies (game probe)', smoke1.probes.some((p: { name: string; ok: boolean }) => p.name === 'has_two_zombie_kinds' && p.ok), JSON.stringify(smoke1.probes));
    await waitFor(async () => (await st()).playable === 1, 10000, 'ready view');
    await shot('05-ready');

    // Play v1 in-window; pause/capture/resume.
    await R(`window.__gwSmoke.play()`);
    await waitFor(() => d.play().status().playing, 25000, 'play v1');
    await new Promise((r) => setTimeout(r, 1500));
    await shot('06-play-city');
    await gameShot('06b-game-city');
    const snapA = await d.play().pauseAndCapture();
    check('tap to talk pauses and captures context bound to the build', !!snapA && snapA.buildId === v1.id && snapA.levelId === 'city' && d.play().status().paused, snapA ? `level ${snapA.levelId}, ${snapA.nearby.length} nearby, events ${snapA.events.length}` : 'none');
    await d.play().resume();
    check('keep playing resumes the frozen instance', !d.play().status().paused);
    await R(`window.__gwSmoke.back()`);
    await waitFor(async () => (await st()).screen === 'workshop', 10000, 'back to workshop');

    // Revision: add Mars.
    await R(`window.__gwSmoke.say('Can we add a Mars level?')`);
    await idle();
    const j2 = await waitFor(() => { const j = d.store.latestJob(pid); return j && j.id !== j1.id && ['succeeded', 'failed', 'interrupted', 'blocked'].includes(j.status) ? j : null; }, 180000, 'mars build');
    const v2 = d.store.playableVersion(pid)!;
    check('Mars level added and verified (unlocks after the city)', j2.status === 'succeeded' && JSON.parse(v2.levels).join(',') === 'city,mars', `${j2.status} levels=${v2.levels}`);

    // Clear the city in v2 to unlock Mars (through the adapter), then get stuck at the crate.
    await R(`window.__gwSmoke.play()`);
    await waitFor(() => d.play().status().playing && d.play().status().versionNumber === v2.number, 25000, 'play v2');
    const pr = d.play();
    await pr.debugRequest('pause');
    await pr.debugRequest('teleport', { x: 0, z: -60, yaw: 0 });
    const cleared = await pr.debugRequest<{ levelId: string; cleared: string[]; unlocked: string[] }>('simulate', { steps: [{ frames: 40, input: { up: true } }, { frames: 160, input: {} }] });
    check('clearing the city unlocks and loads Mars', cleared.cleared.includes('city') && cleared.unlocked.includes('mars') && cleared.levelId === 'mars', JSON.stringify(cleared));
    await pr.debugRequest('teleport', { x: 0, z: -28.2, yaw: 0 });
    const stuck = await pr.debugRequest<{ player: { z: number } }>('simulate', { steps: [{ frames: 3, input: { up: true } }, { frames: 1, input: { up: true, jump: true } }, { frames: 80, input: { up: true } }] });
    check('in v2 the jump cannot clear the crate', stuck.player.z > -32, `player z=${stuck.player.z.toFixed(2)} (crate at -32)`);
    await pr.debugRequest('resume');
    await new Promise((r) => setTimeout(r, 400));

    // Contextual request about "this thing".
    await R(`window.__gwSmoke.talkInPlay('I want to jump over this thing')`);
    await idle();
    let ps = await st();
    check('context resolves "this thing" to the crate and highlights it', ps.play.snapshot?.strongMatch?.id === 'crate-1' && /crate/i.test(ps.reply ?? ''), `strong=${ps.play.snapshot?.strongMatch?.id} reply="${ps.reply}"`);
    await shot('07-talk-in-play-crate');
    await gameShot('07b-game-crate-highlight');
    const crateCheckpoint = ps.play.snapshot!.checkpointId;
    await R(`window.__gwSmoke.choose('big-bounce')`);
    await idle();
    const j3 = await waitFor(() => { const j = d.store.latestJob(pid); return j && j.id !== j2.id && ['succeeded', 'failed', 'interrupted', 'blocked'].includes(j.status) ? j : null; }, 180000, 'jump build');
    const v3 = d.store.playableVersion(pid)!;
    const smoke3 = JSON.parse(v3.smoke);
    check('revised jump verified to clear the crate', j3.status === 'succeeded' && smoke3.expectations.some((x: { objectId: string; ok: boolean }) => x.objectId === 'crate-1' && x.ok), `${j3.status}: ${JSON.stringify(smoke3.expectations)}`);
    const req3 = JSON.parse(d.store.job(j3.id)!.request);
    check('revision carries object id, snapshot and base version', req3.revision?.targetObjectId === 'crate-1' && req3.revision?.baseVersionId === v2.id && !!req3.snapshot, JSON.stringify({ target: req3.revision?.targetObjectId, base: req3.revision?.baseVersionId }));
    await waitFor(async () => (await R<boolean>(`!!document.querySelector('[data-testid=try-change]')`)), 10000, 'Try the change');
    await shot('08-try-the-change');
    await R(`window.__gwSmoke.tryChange()`);
    await waitFor(() => d.play().status().playing && d.play().status().versionNumber === v3.number, 25000, 'play v3');
    const pr3 = d.play();
    await pr3.debugRequest('pause');
    const atCp = await pr3.debugRequest<{ levelId: string; player: { z: number } }>('getState');
    const cpPos = JSON.parse(d.store.checkpoint(crateCheckpoint)!.data).pos as number[];
    check('Try the change restores the matching checkpoint', atCp.levelId === 'mars' && Math.abs(atCp.player.z - cpPos[2]) < 0.3, `level=${atCp.levelId} z=${atCp.player.z.toFixed(2)} vs checkpoint z=${cpPos[2].toFixed(2)}`);
    await pr3.debugRequest('teleport', { x: 0, z: -28.2, yaw: 0 });
    const over = await pr3.debugRequest<{ player: { z: number } }>('simulate', { steps: [{ frames: 3, input: { up: true } }, { frames: 1, input: { up: true, jump: true } }, { frames: 80, input: { up: true } }] });
    check('in v3 the player gets over the crate', over.player.z < -33, `player z=${over.player.z.toFixed(2)}`);

    // Ambiguous reference between the crate and the barrel.
    await pr3.debugRequest('loadLevel', { levelId: 'mars' }); // fresh level: no recent interactions
    await pr3.debugRequest('teleport', { x: -1.2, z: -26.4, yaw: Math.PI / 2 });
    await pr3.debugRequest('simulate', { steps: [{ frames: 2, input: {} }] });
    await pr3.debugRequest('resume');
    await new Promise((r) => setTimeout(r, 200));
    await R(`window.__gwSmoke.talkInPlay('jump over that')`);
    await idle();
    ps = await st();
    check('ambiguous reference asks one short question', ps.action === 'ask' && (ps.choices?.length ?? 0) === 2 && !ps.play.snapshot?.strongMatch, `strong=${ps.play.snapshot?.strongMatch?.id ?? 'none'} reply="${ps.reply}" choices=${ps.choices}`);
    await shot('09-ambiguous');
    // Resume without changes.
    const jobsBeforeResume = d.store.jobs(pid).length;
    await R(`window.__gwSmoke.say('never mind, keep playing')`);
    await idle();
    await new Promise((r) => setTimeout(r, 300));
    check('resume without changes starts no build', !d.play().status().paused && d.store.jobs(pid).length === jobsBeforeResume, `paused=${d.play().status().paused}`);
    await R(`window.__gwSmoke.back()`);
    await waitFor(async () => (await st()).screen === 'workshop', 10000, 'workshop');

    // A failed update preserves the previous playable version.
    await R(`window.__gwSmoke.say('break it please')`);
    await idle();
    const j4 = await waitFor(() => { const j = d.store.latestJob(pid); return j && j.id !== j3.id && ['succeeded', 'failed', 'interrupted', 'blocked'].includes(j.status) ? j : null; }, 120000, 'broken build');
    check('failed update keeps Play on the last verified version', j4.status === 'failed' && d.store.playableVersion(pid)!.id === v3.id, `${j4.status}: ${j4.error?.slice(0, 160)}`);
    await waitFor(async () => (await R<boolean>(`!!document.querySelector('[data-testid=failure-panel]')`)), 10000, 'failure panel');
    await shot('10-failed-update');

    // Interrupted build: end the supervisor (what Task Manager does) mid-build.
    await R(`window.__gwSmoke.say('Can we add more Mars?')`);
    await idle();
    const j5 = await waitFor(() => { const j = d.store.latestJob(pid); return j && j.id !== j4.id && j.status === 'running' && ['designing', 'writing_code'].includes(j.stage) && d.jobs.supervisor.running() && d.jobs.workerPids().length > 0 ? j : null; }, 30000, 'job to interrupt');
    const supPid = d.jobs.supervisor.pid!;
    const wpids = d.jobs.workerPids();
    const contained = await Promise.all(wpids.map((p) => d.jobs.supervisor.inJob(p)));
    check('build worker is inside the supervisor Job Object before it works', contained.length > 0 && contained.every(Boolean), `supervisor ${supPid}, workers ${wpids.join(',')}`);
    process.kill(supPid);
    const j5b = await waitFor(() => { const j = d.store.job(j5.id); return j && j.status !== 'running' && j.status !== 'queued' ? j : null; }, 30000, 'interrupt');
    check('terminating the supervisor ends the build tree and marks it interrupted', j5b.status === 'interrupted' && d.store.playableVersion(pid)!.id === v3.id, `${j5b.status}; playable v${d.store.playableVersion(pid)!.number}`);
    // Clean retry from the recorded request and base version.
    const rr = d.jobs.retry(j5.id);
    const j6 = await waitFor(() => { const j = 'jobId' in rr ? d.store.job(rr.jobId) : null; return j && ['succeeded', 'failed', 'interrupted', 'blocked'].includes(j.status) ? j : null; }, 180000, 'retry');
    check('retry after interruption succeeds', j6.status === 'succeeded', j6.status);

    // Incompatible checkpoint: schema 2 version, restore falls back to the level start.
    const vBefore = d.store.playableVersion(pid)!;
    const oSchema = await d.engine.handle({ projectId: pid, requestId: 'schema', text: 'make a new save format', source: 'typed' });
    await waitFor(() => { const j = oSchema.jobId ? d.store.job(oSchema.jobId) : null; return j && ['succeeded', 'failed'].includes(j.status) ? j : null; }, 180000, 'schema build');
    const v5 = d.store.playableVersion(pid)!;
    const rOpen = await d.play().open(v5.id, { checkpointId: crateCheckpoint });
    const stSchema = await d.play().debugRequest<{ levelId: string }>('getState');
    check('incompatible checkpoint starts at a valid point in the same level', v5.checkpoint_schema === 2 && rOpen.restored === 'level-start' && stSchema.levelId === 'mars', `schema ${vBefore.checkpoint_schema}->${v5.checkpoint_schema}, restored=${rOpen.restored}, level=${stSchema.levelId}`);
    await d.play().close();

    // Stale snapshot: a snapshot from a closed play instance is not used.
    const staleRow = d.store.snapshot(ps.play.snapshot!.snapshotId);
    check('snapshots are discarded when their play instance ends', !!staleRow && staleRow.stale === 1);

    // Parent settings stay locked and keys never reach the renderer.
    const leak = await R<string>(`JSON.stringify({ keys: Object.keys(window.workshop.parent), hasRequire: typeof require })`);
    let locked = false;
    try { await R(`window.workshop.parent.view('not-a-token')`); } catch { locked = true; }
    check('parent settings require the parent unlock', locked && JSON.parse(leak).hasRequire === 'undefined', leak.slice(0, 120));

    // Persistence across reopen: the window reload shows the same project and version.
    win.webContents.reload();
    await waitFor(() => R<boolean>('!!window.__gwSmoke && window.__gwSmoke.state().screen === "workshop"'), 20000, 'reload');
    const afterReload = await st();
    check('stable state restored on reopen', afterReload.playable === v5.number, `playable v${afterReload.playable}`);
    await shot('11-after-reopen');

    // Game Designer mode: voice-only interview, no picture choices, the plan grows on screen.
    d.settings.update({ conversationMode: 'designer' });
    await R('window.__gwSmoke.goHome()');
    await R('window.__gwSmoke.newProject()');
    await waitFor(async () => { const x = await st(); return x.screen === 'workshop' && /designer/i.test(x.reply ?? '') ? x : null; }, 10000, 'designer greeting');
    const g = await st();
    await R(`window.__gwSmoke.say('A rowboat going down a fast river with rocks to dodge')`);
    await idle();
    const dz = await st();
    await waitFor(() => R<boolean>(`!!document.querySelector('[data-testid="game-plan"]') && document.querySelector('[data-testid="game-plan"]').textContent.includes('rowboat')`), 5000, 'game plan panel');
    check('Game Designer mode: open questions without picture choices, plan shown in the child words', !g.choices?.length && !dz.choices?.length && dz.action === 'ask' && !/AI helper/.test(g.reply ?? ''), `${g.headline} / ${dz.reply}`);
    await shot('12-designer-plan');
    await R(`window.__gwSmoke.say('Reaching the end')`);
    await idle();
    await R(`window.__gwSmoke.say('Confetti and a finish line')`);
    await idle();
    const cards = await waitFor(() => R<string[] | null>(`(() => { const p = document.querySelector('[data-testid="inspiration"]'); return p ? [...p.querySelectorAll('.inspire-card strong')].map((x) => x.textContent) : null; })()`), 5000, 'inspiration cards');
    const tag = await R<boolean>(`!!document.querySelector('[data-testid="ai-tag"]')`);
    check('Game Designer mode: inspiration cards compare real games; the AI helper tag is shown', cards.length === 2 && cards.includes('Subway Surfers') && tag, cards.join(', '));
    await shot('13-designer-inspiration');
    // Recording shows seconds left and a draining bar.
    await R(`window.__gwSmoke.dispatch({ type: 'MIC_TAP' })`);
    const timer = await waitFor(() => R<string | null>(`(() => { const t = document.querySelector('[data-testid="mic-time"]'); return t && document.querySelector('.mic-bar i') ? t.textContent : null; })()`), 4000, 'recording countdown').catch(() => null);
    check('recording shows a countdown and a draining bar (30 s)', timer === '30' || timer === '29', `shows ${timer}`);
    await R(`window.__gwSmoke.dispatch({ type: 'NOTHING_HEARD' })`);
    d.settings.update({ conversationMode: 'basic' });
    // Packaging check (scripts/test-package.mjs): start the real Claude runtime with a deliberately
    // invalid key. Reaching the sign-in refusal proves the SDK, its program and the worker all load.
    if (process.env.GW_SMOKE_SDK) {
      d.secrets.set('anthropic', 'sk-ant-api03-packaging-check-not-a-real-key-000000');
      d.settings.update({ provider: 'anthropic' });
      const r = d.jobs.submit({ projectId: pid, idempotencyKey: `sdk-check-${Date.now()}`, kind: 'new', brief: d.store.brief(pid)! });
      if (!('jobId' in r)) check('Claude runtime starts', false, r.error);
      else {
        const done = await waitFor(() => { const j = d.store.jobs(pid).find((x) => x.id === r.jobId); return j && !['queued', 'running', 'verifying'].includes(j.status) ? j : null; }, 120000, 'Claude runtime check');
        const logs = d.store.diagnostics(200).filter((x) => x.job_id === r.jobId).map((x) => x.message).join(' | ');
        check('Claude runtime starts and refuses the invalid key', /auth|api key|401|invalid/i.test(`${done.error ?? ''} ${logs}`) && !/cannot find|not found|ENOENT|missing/i.test(done.error ?? ''), `${done.status}: ${done.error ?? ''} :: ${logs.slice(0, 400)}`);
      }
    }
    finish(0);
  } catch (e) {
    check('smoke run', false, (e as Error).stack?.slice(0, 600));
    await shot('zz-failure');
    finish(1);
  }
}

// Convert the helper's 22.05 kHz mono PCM16 WAV to the 16 kHz the recorder produces.
function resampleWav16k(wav: Buffer): Buffer {
  const rate = wav.readUInt32LE(24);
  let off = 12;
  while (off < wav.length - 8 && wav.toString('ascii', off, off + 4) !== 'data') off += 8 + wav.readUInt32LE(off + 4);
  const data = wav.subarray(off + 8, off + 8 + wav.readUInt32LE(off + 4));
  const n = Math.floor(data.length / 2);
  const outN = Math.floor((n * 16000) / rate);
  const out = Buffer.alloc(44 + outN * 2);
  for (let i = 0; i < outN; i++) out.writeInt16LE(data.readInt16LE(Math.min(n - 1, Math.floor((i * rate) / 16000)) * 2), 44 + i * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + outN * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(outN * 2, 40);
  return out;
}
