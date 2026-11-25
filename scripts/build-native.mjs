// Compiles the small Windows helpers with the C# compiler that ships with .NET Framework 4.x
// (present on every supported Windows 10/11 install), so no extra SDK is required.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, process.env.GW_OUT || 'out', 'native');
mkdirSync(outDir, { recursive: true });

const windir = process.env.SystemRoot || 'C:\\Windows';
const csc = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!existsSync(csc)) {
  console.error(`C# compiler not found at ${csc}. Install .NET Framework 4.8 (included with Windows 10/11).`);
  process.exit(1);
}
const wpf = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'WPF');

const targets = [
  { src: 'BuildSupervisor.cs', out: 'GameWorkshopBuildSupervisor.exe', refs: [] },
  { src: 'Speech.cs', out: 'GameWorkshopSpeech.exe', refs: ['System.Speech.dll'] },
];

for (const t of targets) {
  const args = ['/nologo', '/optimize+', '/platform:x64', '/target:exe', `/out:${path.join(outDir, t.out)}`];
  for (const r of t.refs) args.push(`/reference:${r}`);
  args.push(`/lib:${wpf}`);
  args.push(path.join(root, 'native', t.src));
  execFileSync(csc, args, { stdio: 'inherit' });
  console.log(`built ${t.out}`);
}
