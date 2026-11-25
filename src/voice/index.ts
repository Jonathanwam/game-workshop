// Voice process (Electron utility process "Game Workshop Voice"): keeps the Kokoro model loaded
// with sherpa-onnx and turns sentences into WAV audio. Runs apart from the main process so a
// native crash cannot take the app down; the host restarts it on demand.
/* eslint-disable @typescript-eslint/no-require-imports */
type Req = { type: 'init'; modelDir: string; threads: number } | { type: 'speak'; id: number; text: string; sid: number; speed: number };

const port = process.parentPort;
let tts: { generate(o: { text: string; sid: number; speed: number; enableExternalBuffer: boolean }): { samples: Float32Array; sampleRate: number }; numSpeakers: number } | null = null;

function wav(samples: Float32Array, rate: number): Buffer {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + samples.length * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), 44 + i * 2);
  }
  return out;
}

port.on('message', (e: { data: Req }) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const sherpa = require('sherpa-onnx-node');
      const d = m.modelDir.replace(/\\/g, '/');
      const t0 = Date.now();
      tts = new sherpa.OfflineTts({
        model: { kokoro: { model: `${d}/model.onnx`, voices: `${d}/voices.bin`, tokens: `${d}/tokens.txt`, dataDir: `${d}/espeak-ng-data` }, debug: false, numThreads: m.threads, provider: 'cpu' },
        maxNumSentences: 1,
      });
      // Warm up so the child's first line is not the slow one.
      tts!.generate({ text: 'Hi.', sid: 0, speed: 1, enableExternalBuffer: false });
      port.postMessage({ type: 'ready', ms: Date.now() - t0, speakers: tts!.numSpeakers });
    } else if (m.type === 'speak') {
      if (!tts) throw new Error('voice not loaded');
      const t0 = Date.now();
      const a = tts.generate({ text: m.text, sid: m.sid, speed: m.speed, enableExternalBuffer: false });
      port.postMessage({ type: 'audio', id: m.id, wav: wav(a.samples, a.sampleRate), ms: Date.now() - t0, seconds: a.samples.length / a.sampleRate });
    }
  } catch (err) {
    port.postMessage({ type: 'error', id: m.type === 'speak' ? m.id : -1, message: String((err as Error).message ?? err).slice(0, 300) });
  }
});
port.postMessage({ type: 'started' });
