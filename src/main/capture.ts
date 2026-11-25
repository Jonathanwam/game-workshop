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

export async function runCapture(): Promise<void> {
  const out = process.env.GW_CAPTURE_OUT!;
  const variant = process.env.GW_CAPTURE_VARIANT || 'mars-jump';
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-capture-'));
  const ws = path.join(tmp, 'ws');
  copyTree(path.join(resources.fixturesDir, 'games', 'zombie-dash'), ws);
  const variants = JSON.parse(fs.readFileSync(path.join(ws, 'variants.json'), 'utf8'));
  const { title: _t, ...cfg } = variants[variant];
  fs.writeFileSync(path.join(ws, 'src', 'config.js'), `export const CONFIG = ${JSON.stringify(cfg)};\n`);
  const built = await buildGame(ws, path.join(tmp, 'dist'), { threeDir: resources.threeDir, kitDir: resources.kitDir });
  if (!built.ok) { console.log(`BUILD FAILED ${built.errors.join('; ')}`); app.exit(1); return; }
  serveDir('capture', path.join(tmp, 'dist'));
  const w = new BrowserWindow({ show: false, width: 1600, height: 900, useContentSize: true, paintWhenInitiallyHidden: true, webPreferences: { session: gameSession('gw-capture'), sandbox: true, contextIsolation: true, preload: resources.preloadGame, backgroundThrottling: false } });
  const inst = new GameInstance(w.webContents, { projectId: '-', versionId: '-', servedKey: 'capture', purpose: 'verify' });
  void w.loadURL(inst.url(`${GAME_SCHEME}://capture/index.html`));
  try {
    await inst.ready;
    await inst.request('pause');
    for (const p of POSES) {
      await inst.request('loadLevel', { levelId: p.level });
      await inst.request('teleport', { x: p.x, z: p.z, yaw: p.yaw });
      await inst.request('simulate', { steps: [{ frames: p.frames ?? 10, input: {} }] });
      await inst.request('highlight', { objectId: p.highlight ?? null });
      // Let render-side smoothing (camera follow, animations) settle on the pose.
      for (let i = 0; i < 20; i++) await inst.request('snapshot', undefined, 8000);
      const url = await inst.request<string>('snapshot', undefined, 8000);
      fs.writeFileSync(path.join(out, `${p.name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
      const stats = await w.webContents.executeJavaScript('JSON.stringify(globalThis.__gwStats || null)', true).catch(() => 'null');
      console.log(`captured ${p.name} ${stats}`);
    }
  } catch (e) {
    console.log(`CAPTURE FAILED ${(e as Error).message}; console: ${inst.consoleErrors.join(' | ')}`);
    app.exit(1);
    return;
  }
  app.exit(0);
}
