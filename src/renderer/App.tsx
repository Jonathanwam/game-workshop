import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { api } from './api';
import { reducer, initialState, canPlay, isBuilding, type UiState } from './state/machine';
import { Recorder, MicError } from './audio/recorder';
import { cues, speaker, audioFlags, splitSentences } from './audio/sound';
import { Robot, type Mood } from './components/Robot';
import { MicButton, HearAgain, ChoiceCards, HoldButton } from './components/Controls';
import { BuildPanel, ReadyPanel, FailurePanel, IdeaPanel, GamePlanPanel, InspirationPanel, Home } from './components/Panels';
import { ParentSettings } from './components/ParentSettings';
import type { PictureChoice, PlayStats } from '../shared/contracts';
import type { BootState, ProjectSummary } from '../shared/ipc';

const SESSION = Math.random().toString(36).slice(2, 8);
const MAX_RECORD_MS = 30000; // one recording, then it sends by itself (the host accepts up to 40 s)
const SMOKE_MODE = new URLSearchParams(location.search).has('smoke');

export function App() {
  const [s, dispatch] = useReducer(reducer, initialState);
  const sRef = useRef<UiState>(s);
  sRef.current = s;
  const [boot, setBoot] = useState<BootState | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [level, setLevel] = useState(0);
  const [parentOpen, setParentOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const recorder = useRef(new Recorder());
  const recTimer = useRef<number | null>(null);
  const pendingChoice = useRef<PictureChoice | null>(null);
  const reqCounter = useRef(0);
  const [pickedChoice, setPickedChoice] = useState<string | null>(null);

  // ---- speaking -----------------------------------------------------------------------------
  const speak = useCallback(async (text: string) => {
    if (!text) return;
    try {
      // Request every sentence at once (the voice engine queues them) and start playing the
      // first as soon as it is ready.
      const parts = splitSentences(text).map((p) => api().speech.speak(p));
      await speaker.playSequence(parts, () => {
        if (sRef.current.voice === 'listening' || sRef.current.voice === 'sending') { speaker.stop(); return; } // never talk over the child
        dispatch({ type: 'SPEAK_START' });
      });
    } catch { /* text stays on screen */ }
    dispatch({ type: 'SPEAK_END' });
  }, []);

  // Replays the current reply. Every sentence is cached by the host, so this is instant.
  const hearAgain = useCallback((text: string) => speak(text), [speak]);

  // ---- boot and host events -------------------------------------------------------------------
  const refreshBoot = useCallback(async () => {
    const b = await api().boot();
    setBoot(b); setProjects(b.projects);
    dispatch({ type: 'BOOT', screen: b.screen, project: b.current });
  }, []);

  useEffect(() => {
    void refreshBoot();
    return api().onEvent((e) => {
      const cur = sRef.current;
      switch (e.kind) {
        case 'job':
          if (e.projectId !== cur.project?.id) return;
          if ((cur.seenSeq[e.event.jobId] ?? -1) >= e.event.seq) return;
          dispatch({ type: 'JOB_EVENT', event: e.event });
          if (e.event.speak) {
            const lines: Record<string, string> = {
              done: cur.screen === 'play' ? 'The new version is ready! Tap Try the change.' : 'Your game is ready! Tap Play!',
              failed: 'Hmm, that one did not work. Your last game is still safe. Want to try again?',
              interrupted: 'The building stopped. Tap Try again and I will start over.',
              blocked: 'I need a grown-up to help me with something.',
            };
            const heads: Record<string, string> = { done: cur.screen === 'play' ? 'New version!' : 'Ready to play!', failed: 'Oops!', interrupted: 'It stopped', blocked: 'Grown-up help' };
            if (e.event.stage === 'done') cues.ready(); else cues.oops();
            const line = lines[e.event.stage] ?? e.event.phrase;
            dispatch({ type: 'LOCAL_REPLY', turnId: `job:${e.event.jobId}:${e.event.seq}`, headline: heads[e.event.stage] ?? e.event.phrase, text: line });
            void speak(line);
          }
          break;
        case 'project':
          if (e.projectId === cur.project?.id) dispatch({ type: 'PROJECT', project: e.view });
          break;
        case 'play':
          dispatch({ type: 'PLAY_STATUS', playing: e.status.playing, paused: e.status.paused, levelId: e.status.levelId, versionNumber: e.status.versionNumber });
          break;
        case 'picked':
          dispatch({ type: 'PICKED', id: e.objectId, label: e.label });
          if (e.label) { cues.tap(); void speak(`The ${e.label}! Got it. Now tell me what to change.`); }
          break;
        case 'playCrash':
          setNotice('The game stopped. Tap Back to workshop.');
          break;
        case 'parentNotice':
          setNotice(e.message);
          break;
        case 'focus':
          // Returning from the taskbar: re-sync with the job's real state.
          if (cur.project) void api().projects.select(cur.project.id).then((v) => dispatch({ type: 'PROJECT', project: v }));
          break;
      }
    });
  }, [refreshBoot, speak]);

  // ---- recording and sending ----------------------------------------------------------------
  const send = useCallback(async (text: string, opts: { source: 'voice' | 'choice' | 'typed' | 'event'; choice?: PictureChoice; uncertain?: boolean; snapshotId?: string; afterPlay?: PlayStats }) => {
    const cur = sRef.current;
    if (!cur.project) return;
    // A fresh id for every Send, taken from a ref so it is never read from a stale render.
    const requestId = `${SESSION}-${++reqCounter.current}`;
    try {
      const r = await api().turn.send({
        projectId: cur.project.id, requestId, text, source: opts.source, afterPlay: opts.afterPlay, choice: opts.choice ? { id: opts.choice.id, label: opts.choice.label } : undefined,
        snapshotId: opts.snapshotId ?? (cur.play.talking ? cur.play.snapshot?.snapshotId : undefined), pickedObjectId: cur.play.picked?.id ?? null, speechUncertain: opts.uncertain,
      });
      dispatch({ type: 'TURN', turnId: r.turnId, turn: r.turn });
      if (r.turn.action === 'resumePlay') { dispatch({ type: 'PLAY_RESUMED' }); void api().play.focus(); }
      void speak(r.turn.spokenText);
    } catch {
      dispatch({ type: 'TURN_FAILED', message: 'Something went wrong' });
      cues.oops();
      void speak('Oops! Something got stuck. Can you try again?');
    }
  }, [speak]);

  useEffect(() => {
    const rec = recorder.current;
    if (s.voice === 'listening' && !rec.active) {
      speaker.stop();
      cues.listen();
      rec.onLevel = (l) => setLevel(l);
      rec.onDeviceLost = () => { rec.cancel(); dispatch({ type: 'MIC_FAILED', message: 'The microphone was unplugged' }); void speak('I lost the microphone. Ask a grown-up to check it.'); };
      rec.start().then(() => {
        recTimer.current = window.setTimeout(() => { if (sRef.current.voice === 'listening') dispatch({ type: 'MIC_TAP' }); }, MAX_RECORD_MS);
      }).catch((e: unknown) => {
        const kind = e instanceof MicError ? e.kind : 'other';
        dispatch({ type: 'MIC_FAILED', message: String((e as Error).message) });
        cues.oops();
        void speak(kind === 'no-mic' ? "I can't find a microphone. Ask a grown-up to plug one in." : kind === 'denied' ? 'I need permission to use the microphone. Ask a grown-up.' : 'The microphone is not working right now. Ask a grown-up to check it.');
      });
    }
    if (s.voice === 'sending' && rec.active) {
      if (recTimer.current) clearTimeout(recTimer.current);
      cues.sent();
      void (async () => {
        const r = await rec.stop();
        setLevel(0);
        if (r.seconds < 0.4 || r.voiced < 0.03 || r.peak < 0.03) {
          dispatch({ type: 'NOTHING_HEARD' });
          void speak("I didn't hear anything. Tap the button and talk to me!");
          return;
        }
        try {
          const t = await api().speech.transcribe(r.wav);
          if (!t.text.trim() || /^\[.*\]$/.test(t.text.trim())) {
            dispatch({ type: 'NOTHING_HEARD' });
            void speak("I didn't catch that. Can you say it again?");
            return;
          }
          dispatch({ type: 'TRANSCRIBED', text: t.text });
          cues.thinking();
          await send(t.text, { source: 'voice', uncertain: t.uncertain });
        } catch {
          dispatch({ type: 'NOTHING_HEARD' });
          void speak("My ears got mixed up. Let's try again!");
        }
      })();
    }
  }, [s.voice, send, speak]);

  const onMic = useCallback(async () => {
    const cur = sRef.current;
    if (cur.voice === 'sending' || cur.voice === 'thinking') return;
    if (cur.screen === 'play' && !cur.play.talking && cur.voice !== 'listening') {
      // First tap during play: pause and capture this exact moment, then listen.
      cues.pause();
      const snap = await api().play.talk().catch(() => null);
      dispatch({ type: 'PLAY_TALK_START', snapshot: snap });
      if (snap?.strongMatch) void api().play.highlight(snap.strongMatch.id);
    }
    dispatch({ type: 'MIC_TAP' });
  }, []);

  const onChoice = useCallback((c: PictureChoice) => {
    if (sRef.current.voice === 'sending' || sRef.current.voice === 'thinking') return;
    speaker.stop();
    cues.tap();
    pendingChoice.current = c;
    setPickedChoice(c.id);
    dispatch({ type: 'SEND_CHOICE' });
    void send(c.label, { source: 'choice', choice: c });
  }, [send]);

  const onTyped = useCallback(() => {
    const text = typed.trim();
    if (!text || sRef.current.voice === 'thinking') return;
    setTyped('');
    dispatch({ type: 'SEND_CHOICE' });
    void send(text, { source: 'typed' });
  }, [typed, send]);

  // ---- navigation --------------------------------------------------------------------------
  const openProject = async (id: string) => { const v = await api().projects.select(id); dispatch({ type: 'PROJECT', project: v, screen: 'workshop' }); if (v.lastHelper) dispatch({ type: 'TURN', turnId: v.lastHelper.turnId, turn: v.lastHelper.turn }); };
  const newProject = async () => {
    const v = await api().projects.create();
    dispatch({ type: 'PROJECT', project: v, screen: 'workshop' });
    if (v.lastHelper) { dispatch({ type: 'TURN', turnId: v.lastHelper.turnId, turn: v.lastHelper.turn }); void speak(v.lastHelper.turn.spokenText); }
  };
  const goHome = async () => { speaker.stop(); const b = await api().projects.goHome(); setProjects(b.projects); dispatch({ type: 'PROJECT', project: null, screen: 'home' }); };

  const startPlay = async (opts: { versionId?: string; checkpointId?: string } = {}) => {
    speaker.stop();
    dispatch({ type: 'PLAY_OPENED' });
    const r = await api().play.open(opts);
    if (!r.ok) { dispatch({ type: 'PLAY_CLOSED' }); setNotice(r.message ?? 'The game could not start'); void speak('The game could not start. Let me check it.'); return; }
    if (opts.checkpointId) {
      void speak(r.restored === 'checkpoint' ? "Here's the new version, right where you were!" : r.restored === 'level-start' ? 'The new version changed how saving works, so you start at the beginning of this level.' : "Here's the new version!");
    }
  };
  const lastCheckpoint = useRef<string | null>(null);
  useEffect(() => { if (s.play.snapshot) lastCheckpoint.current = s.play.snapshot.checkpointId; }, [s.play.snapshot]);
  const tryChange = () => startPlay({ versionId: s.project?.playable?.versionId, checkpointId: lastCheckpoint.current ?? undefined });

  const keepPlaying = async () => { speaker.stop(); await api().play.highlight(null); await api().play.resume(); dispatch({ type: 'PLAY_RESUMED' }); void api().play.focus(); };
  const backToWorkshop = async () => {
    speaker.stop();
    const stats = await api().play.close();
    dispatch({ type: 'PLAY_CLOSED' });
    // After real play, the helper starts a short reflection: what was fun, what to change.
    if (stats && stats.seconds >= 15 && !isBuilding(sRef.current)) {
      dispatch({ type: 'SEND_CHOICE' });
      await send('', { source: 'event', afterPlay: stats });
    }
  };
  const retry = async () => { if (s.job) { await api().jobs.retry(s.job.jobId); void speak('Okay! Starting again.'); } };

  // ---- smoke-test hook (only with ?smoke=1): calls the same handlers a tap would -------------
  if (SMOKE_MODE) {
    audioFlags.muted = true;
    (window as unknown as { __gwSmoke: unknown }).__gwSmoke = {
      state: () => ({ screen: sRef.current.screen, voice: sRef.current.voice, headline: sRef.current.reply?.turn.headline, reply: sRef.current.reply?.turn.spokenText, action: sRef.current.reply?.turn.action, choices: sRef.current.reply?.turn.choices?.map((c) => c.id), job: sRef.current.job && { id: sRef.current.job.jobId, status: sRef.current.job.status, stage: sRef.current.job.stage, phrase: sRef.current.job.phrase }, playable: sRef.current.project?.playable?.number ?? null, play: sRef.current.play }),
      newProject, openProject, goHome,
      say: async (text: string) => { dispatch({ type: 'SEND_CHOICE' }); await send(text, { source: 'typed' }); },
      choose: (id: string) => { const c = sRef.current.reply?.turn.choices?.find((x) => x.id === id); if (c) onChoice(c); return !!c; },
      play: () => startPlay(), tryChange, keepPlaying, back: backToWorkshop, retry,
      talkInPlay: async (text: string) => {
        const snap = await api().play.talk();
        dispatch({ type: 'PLAY_TALK_START', snapshot: snap });
        if (snap?.strongMatch) await api().play.highlight(snap.strongMatch.id);
        dispatch({ type: 'SEND_CHOICE' });
        await send(text, { source: 'typed', snapshotId: snap?.snapshotId });
        return snap;
      },
      micTap: () => dispatch({ type: 'MIC_TAP' }),
      dispatch,
    };
  }

  // ---- render -------------------------------------------------------------------------------
  const turn = s.reply?.turn;
  const building = isBuilding(s);
  const mood: Mood = s.voice === 'listening' ? 'listen' : s.voice === 'thinking' || s.voice === 'sending' ? 'think' : building ? 'work' : s.job?.status === 'failed' ? 'oops' : s.voice === 'speaking' ? 'happy' : 'wave';
  const headline = s.voice === 'listening' ? 'Listening…' : s.voice === 'thinking' || s.voice === 'sending' ? 'Thinking…' : turn?.headline ?? (building ? 'Making your game' : 'Hi!');
  const bodyText = s.voice === 'listening' || s.voice === 'thinking' || s.voice === 'sending' ? '' : turn?.spokenText ?? '';

  return (
    <div className="app">
      <TitleBar onParent={() => setParentOpen(true)} onHome={s.screen !== 'home' && s.screen !== 'play' ? goHome : undefined} demo={boot?.demoMode} />
      {notice && <div className="notice" role="status" onClick={() => setNotice(null)}>{notice}<button className="notice-x" aria-label="Dismiss">✕</button></div>}
      {s.screen === 'home' && <Home projects={projects} onOpen={openProject} onNew={newProject} />}
      {s.screen === 'workshop' && s.project && (
        <main className="workshop">
          <section className="talk-panel" aria-live="polite">
            <div className="talk-head">
              <div className="helper-id">
                <Robot mood={mood} size={170} />
                <span className="ai-tag" data-testid="ai-tag">AI helper</span>
              </div>
              <h1 className="headline" data-testid="headline">{headline}</h1>
            </div>
            {s.heard && s.voice === 'thinking' && <p className="heard">“{s.heard}”</p>}
            <p className="reply" data-testid="reply">{bodyText}</p>
            <div className="talk-actions">
              <HearAgain onTap={() => { if (s.voice === 'speaking') speaker.stop(); else if (turn) void hearAgain(turn.spokenText); }} disabled={!turn || s.voice === 'listening' || s.voice === 'thinking'} />
              <MicButton voice={s.voice} onTap={onMic} level={level} limitMs={MAX_RECORD_MS} label={s.project.playable && !building ? 'Change something' : undefined} />
              {boot?.typedInputAllowed && (
                <form className="typed" onSubmit={(e) => { e.preventDefault(); onTyped(); }}>
                  <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type instead (test mode)" aria-label="Type a message (test mode)" data-testid="typed" />
                  <button type="submit">Send</button>
                </form>
              )}
            </div>
          </section>
          <section className="stage-panel">
            {turn?.choices?.length && !building ? (
              <div className="pick">
                <h2 className="pick-title">Pick one!</h2>
                <ChoiceCards choices={turn.choices} onPick={onChoice} disabled={s.voice === 'listening' || s.voice === 'thinking' || s.voice === 'sending'} picked={s.voice === 'thinking' ? pickedChoice : null} />
              </div>
            ) : building && s.job ? (
              <BuildPanel job={s.job} />
            ) : s.job && s.job.canRetry ? (
              <FailurePanel job={s.job} hasPlayable={!!s.project.playable} onRetry={retry} onPlay={() => startPlay()} />
            ) : turn?.inspiration ? (
              <InspirationPanel inspiration={turn.inspiration} />
            ) : s.project.playable ? (
              <ReadyPanel project={s.project} job={s.job} canPlay={canPlay(s)} onPlay={() => startPlay()} />
            ) : s.project.mode === 'designer' ? (
              <GamePlanPanel plan={s.project.plan} />
            ) : (
              <IdeaPanel />
            )}
            {building && turn?.choices?.length ? <ChoiceCards choices={turn.choices} onPick={onChoice} small /> : null}
          </section>
        </main>
      )}
      {s.screen === 'play' && (
        <PlayScreen s={s} level={level} onMic={onMic} onKeepPlaying={keepPlaying} onBack={backToWorkshop} onChoice={onChoice}
          onHear={() => { if (turn) void hearAgain(turn.spokenText); }} onTryChange={tryChange} onPickMode={(on) => api().play.pickMode(on)} />
      )}
      {parentOpen && <ParentSettings projectId={s.project?.id} onClose={() => { setParentOpen(false); void refreshBoot(); }} />}
    </div>
  );
}

function TitleBar({ onParent, onHome, demo }: { onParent: () => void; onHome?: () => void; demo?: boolean }) {
  return (
    <header className="titlebar">
      <span className="brand"><SunGear /> Game Workshop</span>
      {demo && <span className="demo-badge" title="No AI key is set; using the built-in demo helper">Demo mode</span>}
      <span className="titlebar-spacer" />
      {onHome && <button className="tb-btn" onClick={onHome} aria-label="My games">🏠 My games</button>}
      <HoldButton onHold={onParent} label="Parent settings"><span aria-hidden>⚙️</span></HoldButton>
    </header>
  );
}

function SunGear() {
  return <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden><g fill="#ffc400" stroke="#16213a" strokeWidth="2">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <rect key={a} x="13.5" y="1" width="5" height="8" rx="2" transform={`rotate(${a} 16 16)`} />)}<circle cx="16" cy="16" r="9" /></g><circle cx="16" cy="16" r="3.5" fill="#16213a" /></svg>;
}

function PlayScreen({ s, level, onMic, onKeepPlaying, onBack, onChoice, onHear, onTryChange, onPickMode }: {
  s: UiState; level: number; onMic: () => void; onKeepPlaying: () => void; onBack: () => void; onChoice: (c: PictureChoice) => void; onHear: () => void; onTryChange: () => void; onPickMode: (on: boolean) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const push = () => { const r = el.getBoundingClientRect(); api().play.bounds({ x: r.left, y: r.top, width: r.width, height: r.height }); };
    push();
    const ro = new ResizeObserver(push);
    ro.observe(el);
    window.addEventListener('resize', push);
    return () => { ro.disconnect(); window.removeEventListener('resize', push); };
  }, []);
  const turn = s.reply?.turn;
  const newVersion = s.project?.playable && s.play.versionNumber !== undefined && s.project.playable.number > s.play.versionNumber;
  const building = isBuilding(s);
  const talking = s.play.talking;
  const busy = s.voice === 'thinking' || s.voice === 'sending';
  const levelName = s.play.levelId === 'mars' ? 'Mars Base' : s.play.levelId ? s.play.levelId.replace(/-/g, ' ') : '';
  return (
    <main className="play">
      <div className="game-frame" ref={frame} data-testid="game-frame"><span className="game-loading">Loading your game…</span></div>
      <aside className="play-side">
        <Robot mood={s.voice === 'listening' ? 'listen' : busy ? 'think' : building ? 'work' : 'wave'} size={talking ? 120 : 150} />
        <h1 className="headline small">{s.voice === 'listening' ? 'Listening…' : busy ? 'Thinking…' : talking ? (turn?.headline ?? "Let's talk") : newVersion ? 'New version!' : 'Try your game'}</h1>
        <p className="reply small" data-testid="play-reply">{busy || s.voice === 'listening' ? '' : talking ? turn?.spokenText ?? 'What should change? Tell me!' : newVersion ? 'Your change is ready to try.' : building ? `I'm working on it: ${s.job?.phrase ?? ''}` : levelName ? `Playing ${levelName}. Tap to talk any time.` : 'Tap to talk any time.'}</p>
        {talking && turn?.choices?.length && !busy ? <ChoiceCards choices={turn.choices} onPick={onChoice} small /> : null}
        {talking && s.play.picked && <p className="picked">👉 {s.play.picked.label ?? 'that one'}</p>}
        {newVersion && <button className="primary big" onClick={onTryChange} data-testid="try-change">▶ Try the change</button>}
        <HearAgain onTap={onHear} disabled={!turn || s.voice === 'listening' || busy} compact />
        <MicButton voice={s.voice} onTap={onMic} level={level} limitMs={MAX_RECORD_MS} compact />
        <div className="play-links">
          {talking && <button className="link" onClick={onKeepPlaying} disabled={busy} data-testid="keep-playing">▶ Keep playing</button>}
          {talking && <button className="link" onClick={() => onPickMode(true)} disabled={busy}>👆 Tap the thing</button>}
          <button className="link" onClick={onBack} data-testid="back">← Back to workshop</button>
        </div>
      </aside>
    </main>
  );
}
