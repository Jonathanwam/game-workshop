// Wraps GameWorkshopBuildSupervisor.exe, which owns a kill-on-close Windows Job Object. The build
// worker is assigned to that job before it may start, so ending the supervisor in Task Manager
// terminates the worker and every process it started.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import readline from 'node:readline';
import { resources } from '../resources';

export class Supervisor {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private waiters: { match: (line: string) => boolean; resolve: (line: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = [];
  private readyPromise: Promise<void> | null = null;
  onExit: ((code: number | null) => void) | null = null;
  pid: number | null = null;

  get exe(): string { return path.join(resources.nativeDir, 'GameWorkshopBuildSupervisor.exe'); }
  available(): boolean { return process.platform === 'win32' && fs.existsSync(this.exe); }
  running(): boolean { return !!this.proc && this.proc.exitCode === null && !this.proc.killed; }

  start(): Promise<void> {
    if (this.running() && this.readyPromise) return this.readyPromise;
    const proc = spawn(this.exe, ['--parent', String(process.pid)], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' },
    });
    this.proc = proc;
    this.pid = proc.pid ?? null;
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const i = this.waiters.findIndex((w) => w.match(line));
      if (i >= 0) { const [w] = this.waiters.splice(i, 1); clearTimeout(w.timer); w.resolve(line); }
    });
    proc.on('exit', (code) => {
      for (const w of this.waiters) { clearTimeout(w.timer); w.reject(new Error('Build supervisor stopped')); }
      this.waiters = [];
      this.proc = null; this.readyPromise = null; this.pid = null;
      this.onExit?.(code);
    });
    proc.on('error', () => undefined);
    this.readyPromise = this.wait((l) => l.startsWith('ready'), 10000).then(() => undefined);
    return this.readyPromise;
  }

  private wait(match: (line: string) => boolean, ms: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiters = this.waiters.filter((w) => w.resolve !== resolve); reject(new Error('Build supervisor did not answer')); }, ms);
      this.waiters.push({ match, resolve, reject, timer });
    });
  }

  private send(cmd: string): void { this.proc?.stdin.write(`${cmd}\n`); }

  async assign(pid: number): Promise<void> {
    await this.start();
    const p = this.wait((l) => l === `assigned ${pid}` || l.startsWith(`assign-failed ${pid}`), 5000);
    this.send(`assign ${pid}`);
    const line = await p;
    if (!line.startsWith('assigned')) throw new Error(`Could not contain the build worker: ${line}`);
  }

  async inJob(pid: number): Promise<boolean> {
    await this.start();
    const p = this.wait((l) => l.startsWith(`injob ${pid}`) || l.startsWith(`check-failed ${pid}`), 5000);
    this.send(`check ${pid}`);
    return (await p).endsWith('true');
  }

  async killTree(): Promise<void> {
    if (!this.running()) return;
    const p = this.wait((l) => l === 'killed', 5000).catch(() => '');
    this.send('kill');
    await p;
  }

  stop(): void { try { this.proc?.stdin.end(); this.proc?.kill(); } catch { /* ignore */ } }
}
