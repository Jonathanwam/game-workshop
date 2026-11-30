// On-device speech. TTS: installed Windows voices via the GameWorkshopSpeech helper. STT:
// whisper.cpp (a local whisper-server kept warm on 127.0.0.1, with whisper-cli as a fallback), or
// the Windows recognizer. Raw recordings are written to a temp file only for transcription and
// deleted immediately afterwards, on success or failure.
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { utilityProcess, type UtilityProcess } from 'electron';
import { resources, dataRoot, ensureDir } from './resources';

export interface Transcript { text: string; uncertain: boolean; engine: string; ms: number }

const minimalEnv = () => ({ SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', TEMP: os.tmpdir(), TMP: os.tmpdir() });

// ---------------------------------------------------------------------------------------------
class SpeechHelper {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private waiters = new Map<string, (parts: string[]) => void>();
  private voicesWaiter: ((names: string[]) => void) | null = null;

  private ensure(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null) return this.proc;
    const exe = path.join(resources.nativeDir, 'GameWorkshopSpeech.exe');
    const p = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: minimalEnv() });
    p.stdout.setEncoding('utf8');
    readline.createInterface({ input: p.stdout }).on('line', (line) => {
      const parts = line.split('\t');
      if (parts[0] === 'voices') { this.voicesWaiter?.(parts[1] ? parts[1].split('|') : []); this.voicesWaiter = null; return; }
      const w = this.waiters.get(parts[1]);
      if (w) { this.waiters.delete(parts[1]); w(parts); }
    });
    p.on('exit', () => { for (const [, w] of this.waiters) w(['error', '-', 'speech helper stopped']); this.waiters.clear(); this.proc = null; });
    p.on('error', () => undefined);
    this.proc = p;
    return p;
  }

  voices(): Promise<string[]> {
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve([]), 8000);
      this.voicesWaiter = (v) => { clearTimeout(t); resolve(v); };
      this.ensure().stdin.write('voices\n');
    });
  }

  private call(line: string, id: string, timeoutMs: number): Promise<string[]> {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.waiters.delete(id); resolve(['error', id, 'timeout']); }, timeoutMs);
      this.waiters.set(id, (parts) => { clearTimeout(t); resolve(parts); });
      this.ensure().stdin.write(`${line}\n`);
    });
  }

  async speak(text: string, voice: string, rate: number): Promise<Buffer> {
    const id = crypto.randomUUID().slice(0, 8);
    const out = path.join(ensureDir(path.join(os.tmpdir(), 'game-workshop-tts')), `${id}.wav`);
    const b64 = Buffer.from(text, 'utf8').toString('base64');
    const r = await this.call(['speak', id, voice, String(rate), b64, out].join('\t'), id, 30000);
    if (r[0] !== 'done') throw new Error(`Speech failed: ${r[2] ?? 'unknown'}`);
    const buf = fs.readFileSync(out);
    fs.rmSync(out, { force: true });
    return buf;
  }

  async recognize(wav: string): Promise<{ text: string; confidence: number }> {
    const id = crypto.randomUUID().slice(0, 8);
    const r = await this.call(['recognize', id, wav].join('\t'), id, 30000);
    if (r[0] !== 'text') throw new Error(`Recognition failed: ${r[2] ?? 'unknown'}`);
    return { text: Buffer.from(r[2] ?? '', 'base64').toString('utf8'), confidence: Number(r[3] ?? 0) };
  }

  stop(): void { try { this.proc?.stdin.end(); this.proc?.kill(); } catch { /* ignore */ } }
}

// ---------------------------------------------------------------------------------------------
class WhisperServer {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private port = 0;
  private model = '';
  private ready: Promise<void> | null = null;

  async ensure(dir: string, model: string): Promise<number> {
    const modelFile = path.join(dir, 'models', `ggml-${model}.bin`);
    const exe = path.join(dir, 'bin', 'Release', 'whisper-server.exe');
    if (!fs.existsSync(exe) || !fs.existsSync(modelFile)) throw new Error('whisper-server or model missing');
    if (this.proc && this.proc.exitCode === null && this.model === modelFile && this.ready) { await this.ready; return this.port; }
    this.stop();
    this.port = await freePort();
    this.model = modelFile;
    const p = spawn(exe, ['-m', modelFile, '--host', '127.0.0.1', '--port', String(this.port), '-t', String(Math.max(2, Math.min(8, os.cpus().length - 2))), '-l', 'en', '-nt'], { windowsHide: true, env: minimalEnv() });
    this.proc = p;
    p.on('exit', () => { if (this.proc === p) { this.proc = null; this.ready = null; } });
    p.on('error', () => undefined);
    p.stdout.resume(); p.stderr.resume();
    this.ready = waitForPort(this.port, 20000);
    await this.ready;
    return this.port;
  }

  async transcribe(dir: string, model: string, wav: Buffer): Promise<{ text: string; uncertain: boolean }> {
    const port = await this.ensure(dir, model);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav');
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0.0');
    const res = await fetch(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`whisper-server ${res.status}`);
    const j = await res.json() as { text?: string; segments?: { avg_logprob?: number; no_speech_prob?: number; tokens?: { p?: number }[] }[] };
    const text = String(j.text ?? '').replace(/\s+/g, ' ').trim();
    let uncertain = false;
    if (Array.isArray(j.segments) && j.segments.length) {
      const logp = j.segments.map((s) => s.avg_logprob).filter((x): x is number => typeof x === 'number');
      const nsp = j.segments.map((s) => s.no_speech_prob).filter((x): x is number => typeof x === 'number');
      if (logp.length && logp.reduce((a, b) => a + b, 0) / logp.length < -0.8) uncertain = true;
      if (nsp.length && Math.max(...nsp) > 0.6) uncertain = true;
    }
    return { text, uncertain };
  }

  stop(): void { try { this.proc?.kill(); } catch { /* ignore */ } this.proc = null; this.ready = null; }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

function waitForPort(port: number, ms: number): Promise<void> {
  const end = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => { sock.destroy(); resolve(); });
      sock.once('error', () => { sock.destroy(); if (Date.now() > end) reject(new Error('whisper-server did not start')); else setTimeout(tryOnce, 250); });
    };
    tryOnce();
  });
}

function whisperCli(dir: string, model: string, wavFile: string): Promise<string> {
  const exe = path.join(dir, 'bin', 'Release', 'whisper-cli.exe');
  const modelFile = path.join(dir, 'models', `ggml-${model}.bin`);
  return new Promise((resolve, reject) => {
    execFile(exe, ['-m', modelFile, '-f', wavFile, '-nt', '-np', '-l', 'en', '-t', '6'], { windowsHide: true, env: minimalEnv(), timeout: 60000 }, (err, stdout) => {
      if (err) reject(err); else resolve(stdout.replace(/\s+/g, ' ').trim());
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Kokoro neural voice (local, free) in its own utility process with the model kept loaded.
class KokoroVoice {
  private proc: UtilityProcess | null = null;
  private ready: Promise<void> | null = null;
  private seq = 1;
  private pending = new Map<number, { resolve: (b: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  lastError = '';

  static modelDir(speechDir: string): string { return path.join(speechDir, 'tts', 'kokoro-en-v0_19'); }
  static available(speechDir: string): boolean { return fs.existsSync(path.join(KokoroVoice.modelDir(speechDir), 'model.onnx')) && fs.existsSync(resources.voiceEntry); }

  ensure(speechDir: string): Promise<void> {
    if (this.proc && this.ready) return this.ready;
    const proc = utilityProcess.fork(resources.voiceEntry, [], { serviceName: 'Game Workshop Voice', stdio: 'ignore', env: minimalEnv() });
    this.proc = proc;
    this.ready = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Kokoro voice took too long to load')), 60000);
      proc.on('message', (m: { type: string; id?: number; wav?: Uint8Array; message?: string }) => {
        if (m.type === 'started') proc.postMessage({ type: 'init', modelDir: KokoroVoice.modelDir(speechDir), threads: Math.max(2, Math.min(6, os.cpus().length - 2)) });
        else if (m.type === 'ready') { clearTimeout(t); resolve(); }
        else if (m.type === 'audio' || m.type === 'error') {
          if (m.type === 'error' && m.id === -1) { clearTimeout(t); this.lastError = m.message ?? ''; reject(new Error(m.message)); return; }
          const p = this.pending.get(m.id!);
          if (!p) return;
          this.pending.delete(m.id!); clearTimeout(p.timer);
          if (m.type === 'audio') p.resolve(Buffer.from(m.wav!)); else p.reject(new Error(m.message));
        }
      });
      proc.on('exit', () => {
        clearTimeout(t);
        for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('voice process stopped')); }
        this.pending.clear();
        if (this.proc === proc) { this.proc = null; this.ready = null; }
        reject(new Error('voice process stopped'));
      });
    });
    this.ready.catch(() => { this.ready = null; try { proc.kill(); } catch { /* ignore */ } });
    return this.ready;
  }

  async speak(speechDir: string, text: string, sid: number, speed: number): Promise<Buffer> {
    await this.ensure(speechDir);
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('voice timeout')); }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.proc!.postMessage({ type: 'speak', id, text, sid, speed });
    });
  }

  stop(): void { try { this.proc?.kill(); } catch { /* ignore */ } this.proc = null; this.ready = null; }
}

// Text the voice should read: no emoji or markup.
export function speakableText(text: string): string {
  return text.replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, '').replace(/[*_#<>`]/g, '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------------------------
export class SpeechService {
  private kokoro = new KokoroVoice();
  private helper = new SpeechHelper();
  private whisper = new WhisperServer();
  private ttsCache = new Map<string, Buffer>();

  constructor(private settings: () => { sttEngine: 'whisper' | 'windows'; whisperModel: string; whisperDir: string; ttsVoice: string; ttsRate: number; ttsEngine: 'kokoro' | 'windows'; kokoroVoice: number; kokoroSpeed: number }) {}

  kokoroAvailable(): boolean { return KokoroVoice.available(this.whisperDir()); }
  ttsEngineInUse(): 'kokoro' | 'windows' { return this.settings().ttsEngine === 'kokoro' && this.kokoroAvailable() ? 'kokoro' : 'windows'; }

  whisperDir(): string { return this.settings().whisperDir || resources.defaultSpeechDir; }

  status(): { whisper: boolean; models: string[]; dir: string } {
    const dir = this.whisperDir();
    const exe = fs.existsSync(path.join(dir, 'bin', 'Release', 'whisper-cli.exe'));
    const models = fs.existsSync(path.join(dir, 'models')) ? fs.readdirSync(path.join(dir, 'models')).filter((f) => /^ggml-.*\.bin$/.test(f)).map((f) => f.replace(/^ggml-|\.bin$/g, '')) : [];
    return { whisper: exe && models.length > 0, models, dir };
  }

  warm(): void {
    const s = this.settings();
    if (this.ttsEngineInUse() === 'kokoro') void this.kokoro.ensure(this.whisperDir()).catch(() => undefined);
    if (s.sttEngine === 'whisper' && this.status().whisper) void this.whisper.ensure(this.whisperDir(), s.whisperModel).catch(() => undefined);
  }

  voices(): Promise<string[]> { return this.helper.voices(); }

  async speak(rawText: string): Promise<Buffer> {
    const s = this.settings();
    const text = speakableText(rawText) || '…';
    const engine = this.ttsEngineInUse();
    const key = `${engine}|${s.kokoroVoice}|${s.kokoroSpeed}|${s.ttsVoice}|${s.ttsRate}|${text}`;
    const hit = this.ttsCache.get(key);
    if (hit) return hit;
    let buf: Buffer | null = null;
    if (engine === 'kokoro') {
      try { buf = await this.kokoro.speak(this.whisperDir(), text, s.kokoroVoice, s.kokoroSpeed); }
      catch { buf = null; } // fall back to the Windows voice
    }
    if (!buf) buf = await this.helper.speak(text, s.ttsVoice || (await this.defaultVoice()), s.ttsRate);
    this.ttsCache.set(key, buf);
    if (this.ttsCache.size > 40) this.ttsCache.delete(this.ttsCache.keys().next().value!);
    return buf;
  }

  private defaultVoiceName: string | null = null;
  private async defaultVoice(): Promise<string> {
    if (this.defaultVoiceName !== null) return this.defaultVoiceName;
    const v = await this.voices();
    this.defaultVoiceName = v.find((n) => /zira|aria|jenny|ana/i.test(n)) ?? v[0] ?? '';
    return this.defaultVoiceName;
  }

  async transcribe(wav: Buffer): Promise<Transcript> {
    const t0 = Date.now();
    if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV recording');
    if (wav.length > 16000 * 2 * 40 + 1024) throw new Error('Recording too long');
    const s = this.settings();
    const st = this.status();
    if (s.sttEngine === 'whisper' && st.whisper) {
      const model = st.models.includes(s.whisperModel) ? s.whisperModel : st.models[0];
      try {
        const r = await this.whisper.transcribe(this.whisperDir(), model, wav);
        return { text: r.text, uncertain: r.uncertain, engine: `whisper ${model}`, ms: Date.now() - t0 };
      } catch {
        try {
          return await this.withTempWav(wav, async (f) => ({ text: await whisperCli(this.whisperDir(), model, f), uncertain: false, engine: `whisper-cli ${model}`, ms: Date.now() - t0 }));
        } catch { /* fall through to Windows recognition */ }
      }
    }
    return this.withTempWav(wav, async (f) => {
      const r = await this.helper.recognize(f);
      return { text: r.text, uncertain: r.confidence < 0.55, engine: 'windows', ms: Date.now() - t0 };
    });
  }

  // The raw recording exists on disk only for the duration of transcription.
  private async withTempWav<T>(wav: Buffer, fn: (file: string) => Promise<T>): Promise<T> {
    const dir = ensureDir(path.join(dataRoot(), 'tmp-audio'));
    const f = path.join(dir, `${crypto.randomUUID()}.wav`);
    fs.writeFileSync(f, wav);
    try { return await fn(f); } finally { fs.rmSync(f, { force: true }); }
  }

  stop(): void { this.helper.stop(); this.whisper.stop(); this.kokoro.stop(); }
}
