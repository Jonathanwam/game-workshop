import { useEffect, useState } from 'react';
import { api } from '../api';
import { Robot } from './Robot';
import type { JobView, ProjectSummary, ProjectView } from '../../shared/ipc';
import type { Inspiration, InspirationCard } from '../../shared/contracts';

function usePreview(ref: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!ref) { setUrl(null); return; }
    void api().preview(ref).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [ref]);
  return url;
}

const STEPS: { stage: string[]; label: string; icon: string }[] = [
  { stage: ['designing', 'queued'], label: 'Plan', icon: '📝' },
  { stage: ['making_assets', 'writing_code'], label: 'Make', icon: '🔧' },
  { stage: ['building'], label: 'Build', icon: '🧱' },
  { stage: ['checking', 'promoting'], label: 'Test', icon: '✅' },
];

// Truthful progress: the phrase and stage come from real job events. The bar is indeterminate
// because the total amount of work is unknown.
export function BuildPanel({ job }: { job: JobView }) {
  const preview = usePreview(job.previewRef);
  const reached = new Set(job.events.map((e) => e.stage));
  const current = STEPS.findIndex((st) => st.stage.includes(job.stage));
  return (
    <div className="build" data-testid="build-panel">
      <div className="preview-frame">
        {preview ? (
          <>
            <img src={preview} alt="Picture from your game while it is being made" />
            <span className="preview-label">{job.previewLabel ?? 'In-game preview'}</span>
          </>
        ) : (
          <div className="preview-empty"><Robot mood="work" size={200} /></div>
        )}
      </div>
      <div className="progress indeterminate" role="progressbar" aria-label="Building" aria-valuetext={job.phrase}><i /></div>
      <p className="build-phrase" data-testid="build-phrase">{job.phrase || 'Getting ready'}</p>
      <ol className="steps" aria-label="Building steps">
        {STEPS.map((st, i) => (
          <li key={st.label} className={i === current ? 'now' : st.stage.some((x) => reached.has(x as never)) || i < current ? 'done' : ''}>
            <span aria-hidden>{st.icon}</span>{st.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ReadyPanel({ project, job, canPlay, onPlay }: { project: ProjectView; job: JobView | null; canPlay: boolean; onPlay: () => void }) {
  const preview = usePreview(job?.previewRef ?? project.thumbnailRef);
  return (
    <div className="ready" data-testid="ready-panel">
      <div className="preview-frame">
        {preview ? <><img src={preview} alt="Picture of your game" /><span className="preview-label">In-game preview</span></> : <div className="preview-empty"><Robot mood="happy" size={200} /></div>}
      </div>
      <button className="play-btn" onClick={onPlay} disabled={!canPlay} data-testid="play" aria-label="Play">
        <svg viewBox="0 0 40 40" width="56" height="56" aria-hidden><path d="M10 6 L34 20 L10 34 Z" fill="currentColor" /></svg>Play
      </button>
      <p className="version-note">Version {project.playable?.number}{project.playable?.levels.length ? ` · ${project.playable.levels.length} level${project.playable.levels.length > 1 ? 's' : ''}` : ''}</p>
    </div>
  );
}

export function FailurePanel({ job, hasPlayable, onRetry, onPlay }: { job: JobView; hasPlayable: boolean; onRetry: () => void; onPlay: () => void }) {
  const blocked = job.status === 'blocked';
  return (
    <div className="failure" data-testid="failure-panel">
      <Robot mood="oops" size={200} />
      <h2>{blocked ? 'Waiting for a grown-up' : job.status === 'interrupted' ? 'The building stopped' : 'That one did not work'}</h2>
      <p>{blocked ? 'A grown-up needs to check the settings.' : hasPlayable ? 'Your last game is still safe.' : 'We can try again.'}</p>
      <div className="row">
        {!blocked && <button className="primary big" onClick={onRetry} data-testid="retry">↻ Try again</button>}
        {hasPlayable && <button className="secondary big" onClick={onPlay} data-testid="play-previous">▶ Play</button>}
      </div>
    </div>
  );
}

export function IdeaPanel() {
  return (
    <div className="idea">
      <div className="idea-art" aria-hidden>
        <span>🏙️</span><span>🧟</span><span>🚀</span><span>🦖</span><span>🏰</span><span>🐙</span>
      </div>
      <p className="idea-text">Tell me your game idea!</p>
    </div>
  );
}

// Game Designer mode: real games to compare, each with a picture from Wikipedia.
export function InspirationPanel({ inspiration }: { inspiration: Inspiration }) {
  return (
    <div className="inspire" data-testid="inspiration">
      <h2 className="inspire-title">{inspiration.title}</h2>
      <div className="inspire-cards">
        {inspiration.cards.map((c) => <InspirationCardView key={c.game} card={c} />)}
      </div>
      <p className="inspire-note">Designers borrow ideas from other games, then make them their own. Pictures: Wikipedia.</p>
    </div>
  );
}

function InspirationCardView({ card }: { card: InspirationCard }) {
  const [img, setImg] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setImg(undefined);
    void api().inspireImage(card.game).then((r) => { if (live) setImg(r?.dataUrl ?? null); }).catch(() => { if (live) setImg(null); });
    return () => { live = false; };
  }, [card.game]);
  return (
    <figure className="inspire-card">
      <div className="inspire-pic">{img ? <img src={img} alt={card.game} /> : <span aria-hidden>{img === undefined ? '…' : '🎮'}</span>}</div>
      <figcaption>
        {card.style && <span className="inspire-style">{card.style}</span>}
        <strong>{card.game}</strong>
        <span>{card.caption}</span>
      </figcaption>
    </figure>
  );
}

// Game Designer mode: the plan so far, in the child's own words, grows as they talk.
const PLAN_LABELS: Record<string, string> = {
  idea: 'The idea', player: 'You control', setting: 'Where', goal: 'The goal', end: 'The end', challenge: 'The challenge',
  fail: 'If you get hit', controls: 'Controls', difficulty: 'Getting harder', rewards: 'Rewards', look: 'The look', sound: 'Sounds', extra: 'Extra',
};
function planLabel(key: string): string {
  const base = key.split('.')[0];
  const nice = PLAN_LABELS[base] ?? base.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  return key.includes('.') ? `${nice} (${key.split('.').slice(1).join(' ')})` : nice;
}
export function GamePlanPanel({ plan }: { plan: { key: string; value: string }[] }) {
  if (!plan.length) {
    return (
      <div className="idea">
        <p className="idea-text">You're the game designer!</p>
        <p className="plan-hint">Tap the microphone and describe your game. Your plan will appear here.</p>
      </div>
    );
  }
  return (
    <div className="plan" data-testid="game-plan">
      <h2 className="plan-title">Our game plan</h2>
      <ol className="plan-list">
        {plan.map((f) => <li key={f.key}><span className="plan-key">{planLabel(f.key)}</span><span className="plan-value">{f.value}</span></li>)}
      </ol>
    </div>
  );
}

export function Home({ projects, onOpen, onNew }: { projects: ProjectSummary[]; onOpen: (id: string) => void; onNew: () => void }) {
  return (
    <main className="home">
      <div className="home-head">
        <Robot mood="wave" size={170} />
        <h1 className="headline">Let's make a game!</h1>
      </div>
      <div className="home-grid">
        <button className="home-card new" onClick={onNew} data-testid="new-game" aria-label="Make a new game">
          <span className="plus">＋</span><span className="home-name">New game</span>
        </button>
        {projects.map((p) => <ProjectCard key={p.id} p={p} onOpen={onOpen} />)}
      </div>
    </main>
  );
}

function ProjectCard({ p, onOpen }: { p: ProjectSummary; onOpen: (id: string) => void }) {
  const preview = usePreview(p.thumbnailRef);
  return (
    <button className="home-card" onClick={() => onOpen(p.id)} aria-label={`Open ${p.name}`} data-testid={`project-${p.id}`}>
      {preview ? <img src={preview} alt="" /> : <span className="home-emoji">🎮</span>}
      <span className="home-name">{p.name}</span>
    </button>
  );
}
