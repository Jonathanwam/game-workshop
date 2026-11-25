// Immediate audio cues for every voice state change, plus playback of spoken replies.
let ctx: AudioContext | null = null;
export const audioFlags = { muted: false };
const ac = () => (ctx ??= new AudioContext());

function tone(freq: number, at: number, dur: number, type: OscillatorType = 'sine', vol = 0.18) {
  if (audioFlags.muted) return;
  const c = ac();
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, c.currentTime + at);
  g.gain.setValueAtTime(0.0001, c.currentTime + at);
  g.gain.exponentialRampToValueAtTime(vol, c.currentTime + at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + at + dur);
  o.connect(g).connect(c.destination); o.start(c.currentTime + at); o.stop(c.currentTime + at + dur + 0.02);
}

export const cues = {
  listen: () => { tone(660, 0, 0.12, 'triangle'); tone(990, 0.1, 0.16, 'triangle'); },
  sent: () => { tone(880, 0, 0.1, 'triangle'); tone(587, 0.09, 0.14, 'triangle'); },
  thinking: () => tone(523, 0, 0.2, 'sine', 0.08),
  ready: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.11, 0.22, 'triangle', 0.14)),
  oops: () => { tone(330, 0, 0.18, 'sine'); tone(262, 0.16, 0.25, 'sine'); },
  tap: () => tone(740, 0, 0.07, 'triangle', 0.1),
  pause: () => { tone(494, 0, 0.1, 'square', 0.06); tone(392, 0.09, 0.12, 'square', 0.06); },
};

// Plays a reply as a sequence of sentences: the first sentence starts as soon as its audio is
// ready while later ones are still being generated. Hear it again replays the whole sequence.
class Speaker {
  private audio: HTMLAudioElement | null = null;
  private urls: string[] = [];
  private gen = 0;
  onEnd: (() => void) | null = null;

  async playSequence(parts: Promise<ArrayBuffer>[], onFirst?: () => void): Promise<void> {
    this.stop();
    const myGen = ++this.gen;
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    let first = true;
    for (const p of parts) {
      let wav: ArrayBuffer;
      try { wav = await p; } catch { continue; }
      if (myGen !== this.gen) return;
      const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      this.urls.push(url);
      if (first) { first = false; onFirst?.(); }
      await this.playUrl(url, myGen);
      if (myGen !== this.gen) return;
    }
  }

  play(wav: ArrayBuffer): Promise<void> { return this.playSequence([Promise.resolve(wav)]); }

  async replay(): Promise<void> {
    if (!this.urls.length || audioFlags.muted) return;
    this.stop();
    const myGen = ++this.gen;
    for (const u of [...this.urls]) { await this.playUrl(u, myGen); if (myGen !== this.gen) return; }
  }

  private playUrl(url: string, myGen: number): Promise<void> {
    if (audioFlags.muted || myGen !== this.gen) return Promise.resolve();
    const a = new Audio(url);
    this.audio = a;
    return new Promise((resolve) => {
      const done = () => { if (this.audio === a) this.audio = null; resolve(); };
      a.onended = done; a.onerror = done;
      a.play().catch(done);
    });
  }

  get speaking(): boolean { return !!this.audio && !this.audio.paused; }

  stop(): void {
    this.gen++;
    if (this.audio) { const a = this.audio; this.audio = null; a.onended = null; a.onerror = null; a.pause(); }
    this.onEnd?.();
  }
}

// Split a reply into sentences (short fragments are merged) for low-latency speech.
export function splitSentences(text: string): string[] {
  const raw = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const s of raw) {
    if (out.length && (out[out.length - 1].length < 14 || out.length >= 4)) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  return out.length ? out : [text];
}

export const speaker = new Speaker();
