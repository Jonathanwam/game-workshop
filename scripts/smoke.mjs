// Runs the in-app smoke test with a fresh, temporary data folder and the keyless demo provider.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const phase0 = process.argv.includes('--phase0');
const data = mkdtempSync(path.join(os.tmpdir(), 'gw-smoke-data-'));
const env = { ...process.env, GW_DATA_DIR: data, GW_FORCE_FAKE: '1', GW_FAKE_DELAY_MS: process.env.GW_FAKE_DELAY_MS ?? '250', GW_FAKE_TALK_MS: '60' };
delete env.ANTHROPIC_API_KEY; delete env.OPENAI_API_KEY;
// Tests build into out-dev/ so they never touch the copy in out/ that the family launches.
const outName = process.env.GW_OUT || 'out-dev';
if (!process.argv.includes('--no-build')) {
  const b = spawnSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, env: { ...process.env, GW_OUT: outName }, stdio: 'inherit' });
  if (b.status !== 0) process.exit(b.status ?? 1);
}
const args = [path.join(root, outName, 'main', 'index.js'), '--smoke', ...(phase0 ? ['--phase0'] : [])];
const r = spawnSync(electron, args, { cwd: root, env, stdio: 'inherit', timeout: 20 * 60_000 });
if (!process.argv.includes('--keep')) rmSync(data, { recursive: true, force: true });
else console.log(`data kept at ${data}`);
process.exit(r.status ?? 1);
