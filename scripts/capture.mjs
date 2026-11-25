// Saves game-rendered frames of the fixture game at fixed poses (art before/after comparisons).
// usage: node scripts/capture.mjs <outDir> [variant | path to a built game version directory]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(process.argv[2] || path.join(root, 'test-results', 'capture'));
const arg = process.argv[3] || 'mars-jump';
const builtDir = existsSync(arg) ? path.resolve(arg) : '';
const variant = builtDir ? '' : arg;
const b = spawnSync(process.execPath, [path.join(root, 'scripts/build.mjs'), 'main', 'assets', 'native'], { cwd: root, env: { ...process.env, GW_OUT: 'out-dev' }, stdio: 'inherit' });
if (b.status !== 0) process.exit(b.status ?? 1);
const r = spawnSync(electron, [path.join(root, 'out-dev', 'main', 'index.js'), '--capture'], {
  cwd: root, stdio: 'inherit', timeout: 300000,
  env: { ...process.env, GW_DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'gw-cap-data-')), GW_CAPTURE_OUT: outDir, GW_CAPTURE_VARIANT: variant, GW_CAPTURE_DIR: builtDir },
});
process.exit(r.status ?? 1);
