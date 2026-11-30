// Locations of bundled resources (dev checkout vs packaged app) and per-user data.
import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

// The build output folder this process runs from (out/ for the parent's copy, out-dev/ for tests).
export function outDir(): string { return path.resolve(__dirname, '..'); }

export function appRoot(): string {
  // <out>/main/index.js -> repo root (dev) or resources/app.asar (packaged).
  return path.resolve(outDir(), '..');
}

// Files that native tools (esbuild, Blender, whisper) must read from real disk live outside asar.
export function unpackedRoot(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'bundle');
  return outDir();
}

export const resources = {
  get kitDir() { return path.join(unpackedRoot(), 'game-kit'); },
  get threeDir() { return path.join(unpackedRoot(), 'vendor', 'three'); },
  get fixturesDir() { return path.join(unpackedRoot(), 'fixtures'); },
  get nativeDir() { return path.join(unpackedRoot(), 'native'); },
  get recipesDir() { return path.join(unpackedRoot(), 'recipes'); },
  get rendererIndex() { return path.join(outDir(), 'renderer', 'index.html'); },
  get preloadWorkshop() { return path.join(outDir(), 'preload', 'workshop.js'); },
  get preloadGame() { return path.join(outDir(), 'preload', 'game.js'); },
  get workerEntry() { return path.join(outDir(), 'worker', 'index.js'); },
  get voiceEntry() { return path.join(outDir(), 'voice', 'index.js'); },
  get claudeExecutable(): string | undefined {
    const candidates = app.isPackaged
      ? [path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe')]
      : [path.join(appRoot(), 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe')];
    return candidates.find((c) => fs.existsSync(c));
  },
  get esbuildBinary(): string | undefined {
    const candidates = app.isPackaged
      ? [path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe')]
      : [path.join(appRoot(), 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe')];
    return candidates.find((c) => fs.existsSync(c));
  },
  // Speech files: the dev checkout's .speech folder; in an installed app, <data>/speech when the
  // parent installed extra models there, otherwise the files shipped with the installer.
  get defaultSpeechDir(): string {
    const dev = path.join(appRoot(), '.speech');
    if (!app.isPackaged && fs.existsSync(dev)) return dev;
    const own = path.join(dataRoot(), 'speech');
    const shipped = path.join(process.resourcesPath, 'speech');
    if (app.isPackaged && !fs.existsSync(path.join(own, 'models')) && fs.existsSync(shipped)) return shipped;
    return own;
  },
};

let dataRootOverride: string | null = null;
export function setDataRoot(p: string): void { dataRootOverride = p; }
export function dataRoot(): string {
  return dataRootOverride || process.env.GW_DATA_DIR || app.getPath('userData');
}

export function ensureDir(p: string): string {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
