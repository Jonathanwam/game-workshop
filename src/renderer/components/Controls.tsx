import { useEffect, useRef, useState } from 'react';
import type { PictureChoice } from '../../shared/contracts';
import type { Voice } from '../state/machine';

// The one big voice button. It stays in the same place through every state: mic -> send ->
// thinking dots -> mic. Label and icon change, so the state is clear without reading.
export function MicButton({ voice, onTap, level, compact, label, limitMs }: { voice: Voice; onTap: () => void; level: number; compact?: boolean; label?: string; limitMs?: number }) {
  const busy = voice === 'sending' || voice === 'thinking';
  const left = useCountdown(voice === 'listening', limitMs ?? 0);
  const text = voice === 'listening' ? 'Tap to send' : busy ? 'Thinking…' : label ?? 'Tap to talk';
  return (
    <button
      className={`mic mic-${voice} ${compact ? 'mic-compact' : ''}`}
      onClick={onTap}
      aria-label={text}
      aria-busy={busy}
      data-testid="mic"
      autoFocus
    >
      <span className="mic-icon" aria-hidden>
        {voice === 'listening' ? <SendIcon /> : busy ? <Dots /> : <MicIcon />}
      </span>
      <span className="mic-label">{text}</span>
      {voice === 'listening' && <Wave level={level} />}
      {voice === 'listening' && limitMs ? (
        <>
          <span className={`mic-time ${left <= 5 ? 'mic-time-low' : ''}`} aria-label={`${left} seconds left`} data-testid="mic-time">{left}</span>
          <span className="mic-bar" aria-hidden><i style={{ animationDuration: `${limitMs}ms` }} /></span>
        </>
      ) : null}
    </button>
  );
}

// Whole seconds left while recording; the bar under the button drains over the same time.
function useCountdown(active: boolean, ms: number): number {
  const [left, setLeft] = useState(Math.ceil(ms / 1000));
  useEffect(() => {
    if (!active || !ms) return;
    const start = Date.now();
    setLeft(Math.ceil(ms / 1000));
    const id = window.setInterval(() => setLeft(Math.max(0, Math.ceil((ms - (Date.now() - start)) / 1000))), 200);
    return () => window.clearInterval(id);
  }, [active, ms]);
  return left;
}

export function Wave({ level }: { level: number }) {
  const bars = [0.45, 0.75, 1, 0.75, 0.45];
  return (
    <span className="wave" aria-hidden>
      {bars.map((b, i) => <i key={i} style={{ height: `${18 + Math.min(1, level * 1.6 + 0.15) * b * 46}px` }} />)}
    </span>
  );
}

export function MicIcon() {
  return <svg viewBox="0 0 48 48" width="44" height="44"><rect x="16" y="4" width="16" height="26" rx="8" fill="currentColor" /><path d="M10 22 a14 14 0 0 0 28 0" stroke="currentColor" strokeWidth="4.5" fill="none" strokeLinecap="round" /><path d="M24 36 v7 M16 44 h16" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" /></svg>;
}
export function SendIcon() {
  return <svg viewBox="0 0 48 48" width="44" height="44"><path d="M6 22 L42 6 L30 42 L23 27 Z" fill="currentColor" /><path d="M23 27 L42 6" stroke="#0b3fd6" strokeWidth="3" /></svg>;
}
export function Dots() { return <span className="dots"><i /><i /><i /></span>; }
export function SpeakerIcon() {
  return <svg viewBox="0 0 48 48" width="40" height="40"><path d="M6 18 h9 l12 -10 v32 l-12 -10 h-9 z" fill="currentColor" /><path d="M33 16 q6 8 0 16 M38 11 q11 13 0 26" stroke="currentColor" strokeWidth="4" fill="none" strokeLinecap="round" /></svg>;
}

export function HearAgain({ onTap, disabled, compact }: { onTap: () => void; disabled?: boolean; compact?: boolean }) {
  return (
    <button className={`hear ${compact ? 'hear-compact' : ''}`} onClick={onTap} disabled={disabled} aria-label="Hear it again" data-testid="hear-again">
      <SpeakerIcon /><span>Hear it again</span>
    </button>
  );
}

const COLORS: Record<string, string> = { sky: '#7cc8ff', sun: '#ffd43b', grass: '#8fdc7a', berry: '#c79bff', night: '#3b3f8f', sand: '#f3c98b', sea: '#4fc3e8', fire: '#ff8a5c' };

export function ChoiceCards({ choices, onPick, disabled, small, picked }: { choices: PictureChoice[]; onPick: (c: PictureChoice) => void; disabled?: boolean; small?: boolean; picked?: string | null }) {
  return (
    <div className={`choices ${small ? 'choices-small' : ''}`} role="group" aria-label="Picture choices">
      {choices.map((c, i) => (
        <button key={c.id} className={`choice ${picked === c.id ? "choice-picked" : picked ? "choice-dim" : ""}`} onClick={() => onPick(c)} disabled={disabled} aria-label={c.label} data-testid={`choice-${c.id}`}>
          <span className="choice-art" style={{ background: `radial-gradient(circle at 50% 35%, #ffffff55, transparent 60%), ${COLORS[c.color ?? ['sky', 'berry', 'grass'][i % 3]]}` }}>
            <span className="choice-emoji">{c.picture}</span>
          </span>
          <span className="choice-label">{c.label}</span>
        </button>
      ))}
    </div>
  );
}

// Press-and-hold gate for parent settings, so a child does not open it by a casual tap.
export function HoldButton({ onHold, children, label, ms = 1500 }: { onHold: () => void; children: React.ReactNode; label: string; ms?: number }) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<number | null>(null);
  const start = useRef(0);
  const stop = () => { if (timer.current) cancelAnimationFrame(timer.current); timer.current = null; setProgress(0); };
  const tick = () => {
    const p = Math.min(1, (performance.now() - start.current) / ms);
    setProgress(p);
    if (p >= 1) { stop(); onHold(); return; }
    timer.current = requestAnimationFrame(tick);
  };
  useEffect(() => stop, []);
  return (
    <button className="hold" aria-label={label} title={`${label} (press and hold)`}
      onPointerDown={() => { start.current = performance.now(); timer.current = requestAnimationFrame(tick); }}
      onPointerUp={stop} onPointerLeave={stop}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !timer.current) { start.current = performance.now(); timer.current = requestAnimationFrame(tick); } }}
      onKeyUp={stop}
      style={{ ['--hold' as string]: `${progress * 360}deg` }}
    >
      {children}
    </button>
  );
}
