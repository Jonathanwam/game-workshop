// Microphone capture, only while the mic is active. Produces 16 kHz mono 16-bit WAV in memory,
// reports a live level for the waveform, and detects silence. Nothing is stored.
export interface RecordingResult { wav: ArrayBuffer; seconds: number; peak: number; voiced: number }

export class MicError extends Error { constructor(message: string, readonly kind: 'no-mic' | 'denied' | 'device' | 'other') { super(message); } }

const TARGET_RATE = 16000;

export class Recorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private rate = 48000;
  private peak = 0;
  private voicedFrames = 0;
  private frames = 0;
  level = 0;
  onLevel: ((l: number) => void) | null = null;
  onDeviceLost: (() => void) | null = null;

  async start(): Promise<void> {
    this.chunks = []; this.peak = 0; this.voicedFrames = 0; this.frames = 0;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new MicError('No microphone found', 'no-mic');
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new MicError('Microphone permission denied', 'denied');
      throw new MicError(String((e as Error).message), name === 'NotReadableError' ? 'device' : 'other');
    }
    const track = this.stream.getAudioTracks()[0];
    track.addEventListener('ended', () => this.onDeviceLost?.());
    this.ctx = new AudioContext();
    this.rate = this.ctx.sampleRate;
    const src = this.ctx.createMediaStreamSource(this.stream);
    // ScriptProcessor is deprecated but universally available and fine for short clips.
    const proc = this.ctx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (ev) => {
      const data = ev.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(data));
      let sum = 0, pk = 0;
      for (let i = 0; i < data.length; i++) { const v = data[i]; sum += v * v; if (Math.abs(v) > pk) pk = Math.abs(v); }
      const rms = Math.sqrt(sum / data.length);
      this.peak = Math.max(this.peak, pk);
      this.frames++;
      if (rms > 0.02) this.voicedFrames++;
      this.level = Math.min(1, rms * 8);
      this.onLevel?.(this.level);
    };
    src.connect(proc);
    proc.connect(this.ctx.destination);
    this.node = proc;
  }

  get active(): boolean { return !!this.stream; }

  async stop(): Promise<RecordingResult> {
    const chunks = this.chunks;
    this.release();
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const merged = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { merged.set(c, o); o += c.length; }
    const pcm = resample(merged, this.rate, TARGET_RATE);
    return { wav: encodeWav(pcm, TARGET_RATE), seconds: pcm.length / TARGET_RATE, peak: this.peak, voiced: this.frames ? this.voicedFrames / this.frames : 0 };
  }

  cancel(): void { this.release(); this.chunks = []; }

  private release(): void {
    try { if (this.node) { (this.node as ScriptProcessorNode).onaudioprocess = null; this.node.disconnect(); } } catch { /* ignore */ }
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close().catch(() => undefined);
    this.stream = null; this.ctx = null; this.node = null; this.level = 0;
  }
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export function encodeWav(pcm: Float32Array, rate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const s = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}
