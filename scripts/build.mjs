// Builds the app into out/: main, preloads, worker (esbuild), renderer (Vite), the trusted game
// kit, the pinned Three.js copy, fixtures, recipes, and the native Windows helpers.
import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import { cpSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, process.env.GW_OUT || 'out');
const only = process.argv.slice(2);
const want = (k) => only.length === 0 || only.includes(k);

const common = {
  bundle: true, platform: 'node', format: 'cjs', target: 'node22', sourcemap: 'linked', logLevel: 'warning',
  external: ['electron', 'esbuild', '@anthropic-ai/claude-agent-sdk', 'sherpa-onnx-node'],
};

if (want('main')) {
  await build({ ...common, entryPoints: [path.join(root, 'src/main/index.ts')], outfile: path.join(out, 'main/index.js') });
  await build({ ...common, entryPoints: [path.join(root, 'src/worker/index.ts')], outfile: path.join(out, 'worker/index.js') });
  await build({ ...common, entryPoints: [path.join(root, 'src/voice/index.ts')], outfile: path.join(out, 'voice/index.js') });
  for (const p of ['workshop', 'game']) {
    await build({ ...common, sourcemap: false, entryPoints: [path.join(root, `src/preload/${p}.ts`)], outfile: path.join(out, `preload/${p}.js`) });
  }
  console.log('built main, worker, preloads');
}

if (want('assets')) {
  const three = path.join(root, 'node_modules/three');
  const vendor = path.join(out, 'vendor/three');
  rmSync(vendor, { recursive: true, force: true });
  mkdirSync(vendor, { recursive: true });
  cpSync(path.join(three, 'build'), path.join(vendor, 'build'), { recursive: true });
  cpSync(path.join(three, 'examples/jsm'), path.join(vendor, 'examples/jsm'), { recursive: true });
  cpSync(path.join(three, 'LICENSE'), path.join(vendor, 'LICENSE'));
  cpSync(path.join(three, 'package.json'), path.join(vendor, 'package.json'));
  for (const d of ['game-kit', 'fixtures', 'recipes']) {
    rmSync(path.join(out, d), { recursive: true, force: true });
    cpSync(path.join(root, d), path.join(out, d), { recursive: true });
  }
  console.log('copied three, game-kit, fixtures, recipes');
}

if (want('native')) {
  const need = ['GameWorkshopBuildSupervisor.exe', 'GameWorkshopSpeech.exe'].some((f) => !existsSync(path.join(out, 'native', f)));
  if (need || only.includes('native')) execFileSync(process.execPath, [path.join(root, 'scripts/build-native.mjs')], { stdio: 'inherit', env: { ...process.env, GW_OUT: path.relative(root, out) } });
}

if (want('renderer')) {
  await viteBuild({ configFile: path.join(root, 'vite.config.mjs'), logLevel: 'warn', build: { outDir: path.join(out, 'renderer') } });
  console.log('built renderer');
}
