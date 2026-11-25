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

class Speaker {
  private audio: HTMLAudioElement | null = null;
  private lastUrl: string | null = null;
  onEnd: (() => void) | null = null;

  play(wav: ArrayBuffer): Promise<void> {
    this.stop();
    if (this.lastUrl) URL.revokeObjectURL(this.lastUrl);
    this.lastUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    return this.replay();
  }

  replay(): Promise<void> {
    if (!this.lastUrl || audioFlags.muted) return Promise.resolve();
    this.stop();
    const a = new Audio(this.lastUrl);
    this.audio = a;
    return new Promise((resolve) => {
      const done = () => { if (this.audio === a) this.audio = null; this.onEnd?.(); resolve(); };
      a.onended = done; a.onerror = done;
      a.play().catch(done);
    });
  }

  get speaking(): boolean { return !!this.audio && !this.audio.paused; }

  stop(): void {
    if (this.audio) { const a = this.audio; this.audio = null; a.onended = null; a.onerror = null; a.pause(); this.onEnd?.(); }
  }
}

export const speaker = new Speaker();
