// Runs the full smoke story inside the packaged app, with throwaway data and a bare environment.
//   node scripts/test-package.mjs [path to "Game Workshop.exe"]
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = path.resolve(process.argv[2] || path.join(root, 'dist', 'win-unpacked', 'Game Workshop.exe'));
const keep = ['SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles', 'COMPUTERNAME', 'USERNAME', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'ComSpec'];
const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
env.PATH = `${env.SystemRoot}\\System32;${env.SystemRoot}`;
const r = spawnSync(exe, ['--smoke'], {
  stdio: 'inherit', timeout: 600000, cwd: path.dirname(exe),
  env: { ...env, GW_DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'gw-pack-')), GW_SMOKE_OUT: path.join(root, 'test-results', 'package'), GW_FORCE_FAKE: '1', GW_FAKE_DELAY_MS: '250', GW_FAKE_TALK_MS: '60', GW_SMOKE_SDK: '1' },
});
process.exit(r.status ?? 1);
