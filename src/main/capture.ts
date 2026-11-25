// Art capture tool: builds the fixture game and saves game-rendered frames at fixed poses, so
// visual changes can be compared before/after at identical cameras.
//   node scripts/capture.mjs <outDir> [variant]
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildGame } from '../build/recipe';
import { GameInstance } from './game/instance';
import { gameSession, serveDir, GAME_SCHEME } from './game/protocol';
import { resources } from './resources';
import { copyTree } from '../shared/fsSafety';

interface Pose { name: string; level: string; x: number; z: number; yaw: number; frames?: number; highlight?: string }

export const POSES: Pose[] = [
  { name: 'city_start', level: 'city', x: 0, z: 4, yaw: Math.PI, frames: 30 },
  { name: 'city_zombies', level: 'city', x: 0.5, z: -15, yaw: 0, frames: 12 },
  { name: 'city_pad', level: 'city', x: 0, z: -57, yaw: 0, frames: 10 },
  { name: 'mars_canyon', level: 'mars', x: 0, z: -22, yaw: 0, frames: 10 },
  { name: 'mars_crate_highlight', level: 'mars', x: 0, z: -29.6, yaw: 0, frames: 4, highlight: 'crate-1' },
  { name: 'mars_base', level: 'mars', x: -1, z: -55, yaw: 0, frames: 10 },
];

// Generic poses for any built game (e.g. an AI-built version): each level at its start, then after
// running forward for a while. Only the game's own step() moves anything.
function genericPoses(levels: { id: string }[]): Array<{ name: string; level: string; steps: { frames: number; input: Record<string, boolean> }[] }> {
  const out = [];
  for (const l of levels.slice(0, 4)) {
    out.push({ name: `${l.id}_start`, level: l.id, steps: [{ frames: 30, input: {} }] });
    out.push({ name: `${l.id}_run`, level: l.id, steps: [{ frames: 60, input: { up: true } }, { frames: 2, input: { up: true, action: true } }, { frames: 30, input: { up: true, right: true } }] });
    out.push({ name: `${l.id}_far`, level: l.id, steps: [{ frames: 200, input: { up: true } }, { frames: 40, input: { up: true, left: true } }] });
  }
  return out;
}

export async function runCapture(): Promise<void> {
  const out = process.env.GW_CAPTURE_OUT!;
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-capture-'));
  const builtDir = process.env.GW_CAPTURE_DIR;
  let poses: Array<Pose & { steps?: { frames: number; input: Record<string, boolean> }[] }> = POSES;
  if (builtDir && fs.existsSync(path.join(builtDir, 'src', 'main.js'))) {
    // A game source folder (e.g. the kit starter): build it with the trusted recipe first.
    const built = await buildGame(builtDir, path.join(tmp, 'dist'), { threeDir: resources.threeDir, kitDir: resources.kitDir });
    if (!built.ok) { console.log(`BUILD FAILED ${built.errors.join('; ')}`); app.exit(1); return; }
  } else if (builtDir) {
    copyTree(builtDir, path.join(tmp, 'dist'));
  } else {
    const variant = process.env.GW_CAPTURE_VARIANT || 'mars-jump';
    const ws = path.join(tmp, 'ws');
    copyTree(path.join(resources.fixturesDir, 'games', 'zombie-dash'), ws);
    const variants = JSON.parse(fs.readFileSync(path.join(ws, 'variants.json'), 'utf8'));
    const { title: _t, ...cfg } = variants[variant];
    fs.writeFileSync(path.join(ws, 'src', 'config.js'), `export const CONFIG = ${JSON.stringify(cfg)};\n`);
    const built = await buildGame(ws, path.join(tmp, 'dist'), { threeDir: resources.threeDir, kitDir: resources.kitDir });
    if (!built.ok) { console.log(`BUILD FAILED ${built.errors.join('; ')}`); app.exit(1); return; }
  }
  serveDir('capture', path.join(tmp, 'dist'));
  const w = new BrowserWindow({ show: false, width: 1600, height: 900, useContentSize: true, paintWhenInitiallyHidden: true, webPreferences: { session: gameSession('gw-capture'), sandbox: true, contextIsolation: true, preload: resources.preloadGame, backgroundThrottling: false } });
  const inst = new GameInstance(w.webContents, { projectId: '-', versionId: '-', servedKey: 'capture', purpose: 'verify' });
  void w.loadURL(inst.url(`${GAME_SCHEME}://capture/index.html`));
  try {
    const ready = await inst.ready;
    if (builtDir) poses = genericPoses(ready.levels).map((g) => ({ ...g, x: 0, z: 0, yaw: 0 }));
    await inst.request('pause');
    for (const p of poses) {
      await inst.request('loadLevel', { levelId: p.level });
      if (p.steps) await inst.request('simulate', { steps: p.steps });
      else {
        await inst.request('teleport', { x: p.x, z: p.z, yaw: p.yaw });
        await inst.request('simulate', { steps: [{ frames: p.frames ?? 10, input: {} }] });
      }
      await inst.request('highlight', { objectId: p.highlight ?? null });
      // Let render-side smoothing (camera follow, animations) settle on the pose.
      for (let i = 0; i < 20; i++) await inst.request('snapshot', undefined, 8000);
      const url = await inst.request<string>('snapshot', undefined, 8000);
      fs.writeFileSync(path.join(out, `${p.name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
      const stats = await w.webContents.executeJavaScript('JSON.stringify(globalThis.__gwStats || null)', true).catch(() => 'null');
      const draw = await w.webContents.executeJavaScript('(() => { try { const c = document.querySelector("canvas"); return c ? c.width + "x" + c.height : "no canvas"; } catch { return "?"; } })()', true).catch(() => '?');
      console.log(`captured ${p.name} ${stats} canvas ${draw}`);
    }
    if (inst.consoleErrors.length) console.log(`console errors: ${inst.consoleErrors.join(' | ')}`);
  } catch (e) {
    console.log(`CAPTURE FAILED ${(e as Error).message}; console: ${inst.consoleErrors.join(' | ')}`);
    app.exit(1);
    return;
  }
  app.exit(0);
}
