// Builds the Windows installer: dist/Game-Workshop-Setup-<version>.exe
//   npm run dist
// Ships the app, the Claude Agent SDK runtime, on-device speech (whisper base.en + Kokoro voice)
// and Microsoft's C++ runtime DLLs that whisper.cpp needs. No keys, projects or settings.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, globSync, mkdirSync, rmSync, statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const speech = path.join(root, '.speech');
const stage = path.join(root, 'dist', 'stage', 'speech');
for (const need of ['bin/Release/whisper-server.exe', 'models/ggml-base.en.bin', 'tts/kokoro-en-v0_19/model.onnx']) {
  if (!existsSync(path.join(speech, need))) throw new Error(`Missing .speech/${need}. Run: powershell -ExecutionPolicy Bypass -File scripts\\setup-speech.ps1 -Target .speech`);
}
const redist = globSync('C:/Program Files*/Microsoft Visual Studio/*/*/VC/Redist/MSVC/*/x64').sort().at(-1);
if (!redist) throw new Error("Visual Studio's C++ redistributable folder was not found (install VS Build Tools with C++).");

execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'inherit' });
rmSync(path.join(root, 'dist'), { recursive: true, force: true });
mkdirSync(path.join(stage, 'models'), { recursive: true });
cpSync(path.join(speech, 'bin'), path.join(stage, 'bin'), { recursive: true });
cpSync(path.join(speech, 'models', 'ggml-base.en.bin'), path.join(stage, 'models', 'ggml-base.en.bin'));
cpSync(path.join(speech, 'tts', 'kokoro-en-v0_19'), path.join(stage, 'tts', 'kokoro-en-v0_19'), { recursive: true });
for (const dll of ['CRT/msvcp140.dll', 'CRT/vcruntime140.dll', 'CRT/vcruntime140_1.dll', 'OpenMP/vcomp140.dll']) {
  const [kind, name] = dll.split('/');
  const src = globSync(`${redist.replaceAll('\\', '/')}/Microsoft.VC*.${kind}/${name}`)[0];
  if (!src) throw new Error(`${name} not found under ${redist}`);
  cpSync(src, path.join(stage, 'bin', 'Release', name));
}
execFileSync(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), '--win', '--x64', '--publish', 'never'], { cwd: root, stdio: 'inherit' });
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const exe = path.join(root, 'dist', `Game-Workshop-Setup-${version}.exe`);
console.log(`${exe}  ${(statSync(exe).size / 1048576).toFixed(0)} MB`);
