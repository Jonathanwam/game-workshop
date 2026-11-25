// The host's smoke harness. Loads an exact staged artifact in an isolated, hidden game renderer
// and requires: a ready signal, no fatal errors or missing assets, a real movement through the
// adapter, a checkpoint round trip, every game-defined probe, any checkable expectation from the
// request (for example "the player can now pass the crate"), a non-blank rendered frame, and a
// clean content check of the shipped source.
import { BrowserWindow, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GameInstance, type ReadyInfo } from './instance';
import { gameSession, serveDir, unserve, missingAssets, GAME_SCHEME } from './protocol';
import { GameState, GAME_PROTOCOL_VERSION, type SmokeEvidence, type SimInput, type SceneObject } from '../../shared/contracts';
import { checkGameSource } from '../../shared/safety';
import { walkFiles } from '../../shared/fsSafety';
import { resources } from '../resources';

export interface Expectation { kind: 'canPass'; objectId: string; levelId?: string; from?: [number, number] }
export interface VerifyOptions { artifactDir: string; sourceDir?: string; expectations?: Expectation[]; previewFile?: string; timeoutMs?: number }
export interface VerifyResult { ok: boolean; failures: string[]; evidence: SmokeEvidence; ready?: ReadyInfo; previewFile?: string }

type Raw = { state: unknown; objects: SceneObject[]; events: unknown[]; checkpoint: unknown };

const DIRS: { name: keyof SimInput; vec: [number, number] }[] = [
  { name: 'up', vec: [0, -1] }, { name: 'down', vec: [0, 1] }, { name: 'left', vec: [-1, 0] }, { name: 'right', vec: [1, 0] },
];

export async function verifyArtifact(opts: VerifyOptions): Promise<VerifyResult> {
  const failures: string[] = [];
  const key = `verify-${crypto.randomBytes(6).toString('hex')}`;
  serveDir(key, opts.artifactDir);
  const win = new BrowserWindow({
    show: false, width: 1280, height: 720, paintWhenInitiallyHidden: true,
    webPreferences: {
      session: gameSession('gw-verify'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: resources.preloadGame, backgroundThrottling: false, spellcheck: false, devTools: false,
    },
  });
  const inst = new GameInstance(win.webContents, { projectId: '-', versionId: '-', servedKey: key, purpose: 'verify' });
  const evidence: SmokeEvidence = {
    readyMs: -1, protocol: GAME_PROTOCOL_VERSION, levels: [], movement: { input: '-', from: [], to: [], distance: 0 }, checkpointRoundTrip: false,
    probes: [], expectations: [], renderedPixels: { distinctColors: 0, nonBlank: false }, consoleErrors: [], missingAssets: [], contentCheck: { ok: true, findings: [] },
  };
  let previewFile: string | undefined;
  let ready: ReadyInfo | undefined;
  try {
    // Content check of the shipped source first (cheap, and must pass regardless).
    const srcFiles: { path: string; text: string }[] = [];
    if (opts.sourceDir && fs.existsSync(opts.sourceDir)) {
      for (const f of walkFiles(opts.sourceDir)) if (/\.(js|html|json|txt|md)$/i.test(f.rel) && f.size < 2_000_000) srcFiles.push({ path: f.rel, text: fs.readFileSync(f.abs, 'utf8') });
    }
    const idx = path.join(opts.artifactDir, 'index.html');
    if (fs.existsSync(idx)) srcFiles.push({ path: 'index.html', text: fs.readFileSync(idx, 'utf8') });
    evidence.contentCheck = checkGameSource(srcFiles);
    if (!evidence.contentCheck.ok) failures.push(`Content check failed: ${evidence.contentCheck.findings.join('; ')}`);

    void win.loadURL(inst.url(`${GAME_SCHEME}://${key}/index.html`)).catch(() => undefined);
    ready = await withTimeout(inst.ready, opts.timeoutMs ?? 20000, 'The game never said it was ready');
    evidence.readyMs = ready.readyMs;
    evidence.levels = ready.levels.map((l) => l.id);
    await delay(150);
    if (inst.fatal.length) throw new Error(inst.fatal[0]);

    const s0 = GameState.parse(await inst.request('pause'));
    const cp0 = await inst.request('exportCheckpoint');

    // 1. Real movement through the adapter.
    let best = { input: '-', from: [s0.player.x, s0.player.z], to: [s0.player.x, s0.player.z], distance: 0 };
    let moved = 0;
    for (const d of DIRS) {
      await inst.request('restoreCheckpoint', { checkpoint: cp0 });
      const st = GameState.parse(await inst.request('simulate', { steps: [{ frames: 40, input: { [d.name]: true } }] }));
      const dx = st.player.x - s0.player.x, dz = st.player.z - s0.player.z;
      const along = dx * d.vec[0] + dz * d.vec[1];
      const dist = Math.hypot(dx, dz);
      if (along > 0.4) moved++;
      if (along > best.distance) best = { input: d.name, from: [r2(s0.player.x), r2(s0.player.z)], to: [r2(st.player.x), r2(st.player.z)], distance: r2(dist) };
    }
    evidence.movement = best;
    if (moved < 2 || best.distance < 0.5) failures.push(`Movement check failed: the player moved ${best.distance} units (needs at least 0.5 in two directions)`);

    // 2. Checkpoint round trip.
    const restored = await inst.request<boolean>('restoreCheckpoint', { checkpoint: cp0 });
    const s1 = GameState.parse(await inst.request('getState'));
    evidence.checkpointRoundTrip = !!restored && Math.hypot(s1.player.x - s0.player.x, s1.player.z - s0.player.z) < 0.1 && s1.levelId === s0.levelId;
    if (!evidence.checkpointRoundTrip) failures.push('Checkpoint export/restore did not return to the same spot');

    // 3. Game-defined probes.
    for (const name of ready.probes.slice(0, 8)) {
      await inst.request('restoreCheckpoint', { checkpoint: cp0 });
      try {
        const r = await inst.request<{ ok: boolean; detail: string }>('runProbe', { name }, 8000);
        evidence.probes.push({ name, ok: !!r.ok, detail: String(r.detail ?? '').slice(0, 300) });
        if (!r.ok) failures.push(`Probe "${name}" failed: ${r.detail}`);
      } catch (e) {
        evidence.probes.push({ name, ok: false, detail: (e as Error).message.slice(0, 300) });
        failures.push(`Probe "${name}" crashed: ${(e as Error).message}`);
      }
    }

    // 4. Checkable expectations carried from the request.
    for (const ex of opts.expectations ?? []) {
      const r = await checkCanPass(inst, ex);
      evidence.expectations.push({ kind: ex.kind, objectId: ex.objectId, ok: r.ok, detail: r.detail });
      if (!r.ok) failures.push(`Expected change not working: ${r.detail}`);
    }

    // 5. A real rendered frame.
    await inst.request('restoreCheckpoint', { checkpoint: cp0 });
    const dataUrl = await inst.request<string | null>('snapshot', undefined, 8000);
    if (dataUrl && dataUrl.startsWith('data:image/')) {
      const img = nativeImage.createFromDataURL(dataUrl);
      evidence.renderedPixels = pixelStats(img);
      if (opts.previewFile) {
        fs.mkdirSync(path.dirname(opts.previewFile), { recursive: true });
        fs.writeFileSync(opts.previewFile, img.toJPEG(82));
        previewFile = opts.previewFile;
      }
    }
    if (!evidence.renderedPixels.nonBlank) failures.push('The game drew a blank picture');
  } catch (e) {
    failures.push((e as Error).message);
  } finally {
    evidence.consoleErrors = inst.consoleErrors.slice(0, 20);
    evidence.missingAssets = missingAssets(key).filter((m) => m !== 'favicon.ico');
    if (evidence.missingAssets.length) failures.push(`Missing files: ${evidence.missingAssets.join(', ')}`);
    if (inst.fatal.length && !failures.some((f) => f.includes(inst.fatal[0]))) failures.push(inst.fatal[0]);
    const uncaught = evidence.consoleErrors.filter((m) => /Uncaught|TypeError|ReferenceError|SyntaxError/.test(m));
    if (uncaught.length) failures.push(`Script errors: ${uncaught[0]}`);
    inst.dispose();
    unserve(key);
    if (!win.isDestroyed()) win.destroy();
  }
  return { ok: failures.length === 0, failures: [...new Set(failures)], evidence, ready, previewFile };
}

// Teleport in front of the object along the approach direction and try a few jump timings.
async function checkCanPass(inst: GameInstance, ex: Expectation): Promise<{ ok: boolean; detail: string }> {
  try {
    if (ex.levelId) await inst.request('loadLevel', { levelId: ex.levelId });
    const raw = await inst.request<Raw>('captureContext');
    const obj = raw.objects.find((o) => o.id === ex.objectId);
    if (!obj) return { ok: false, detail: `${ex.objectId} is not in the level any more` };
    const cp = await inst.request('exportCheckpoint');
    // Approach from where the child was, snapped to the nearest input axis.
    let ax = 0, az = 1;
    if (ex.from) {
      const vx = ex.from[0] - obj.position[0], vz = ex.from[1] - obj.position[2];
      if (Math.abs(vx) > Math.abs(vz)) { ax = Math.sign(vx); az = 0; } else { ax = 0; az = Math.sign(vz) || 1; }
    }
    const dir = { x: -ax, z: -az }; // movement direction toward the object
    const key: keyof SimInput = dir.z < 0 ? 'up' : dir.z > 0 ? 'down' : dir.x < 0 ? 'left' : 'right';
    const half = obj.radius ?? 0.5;
    let bestProgress = -Infinity;
    for (const gap of [2.6, 2.2, 1.9, 1.6, 1.3, 1.0]) {
      await inst.request('restoreCheckpoint', { checkpoint: cp });
      const startX = obj.position[0] + ax * (half + gap);
      const startZ = obj.position[2] + az * (half + gap);
      await inst.request('teleport', { x: startX, z: startZ, yaw: Math.atan2(-dir.x, -dir.z) });
      const st = GameState.parse(await inst.request('simulate', { steps: [
        { frames: 2, input: { [key]: true } }, { frames: 1, input: { [key]: true, jump: true } }, { frames: 110, input: { [key]: true } },
      ] }));
      const progress = (st.player.x - obj.position[0]) * dir.x + (st.player.z - obj.position[2]) * dir.z;
      bestProgress = Math.max(bestProgress, progress);
      if (progress > half + 0.3 && st.alive !== false) return { ok: true, detail: `cleared the ${obj.label} after a jump started ${gap} units before it` };
    }
    return { ok: false, detail: `the player could not get past the ${obj.label} (best progress ${r2(bestProgress)} of ${r2(half + 0.3)} needed)` };
  } catch (e) {
    return { ok: false, detail: (e as Error).message };
  }
}

function pixelStats(img: Electron.NativeImage): { distinctColors: number; nonBlank: boolean } {
  const size = img.getSize();
  if (!size.width) return { distinctColors: 0, nonBlank: false };
  const small = img.resize({ width: 96 });
  const bmp = small.toBitmap();
  const seen = new Set<number>();
  for (let i = 0; i < bmp.length; i += 4) seen.add(((bmp[i] >> 4) << 8) | ((bmp[i + 1] >> 4) << 4) | (bmp[i + 2] >> 4));
  return { distinctColors: seen.size, nonBlank: seen.size >= 24 };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
