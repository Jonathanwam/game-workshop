// Parent Settings: PIN-gated. Keys are write-only here (only a hint is ever shown).
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { ParentView } from '../../shared/ipc';
import { KOKORO_VOICES, type ParentSettings as PS } from '../../shared/contracts';
import { speaker } from '../audio/sound';

type Tab = 'provider' | 'tools' | 'speech' | 'instructions' | 'projects' | 'diagnostics';

export function ParentSettings({ projectId, onClose }: { projectId?: string; onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [pinSet, setPinSet] = useState<boolean | null>(null);
  useEffect(() => { void api().parent.status().then((s) => setPinSet(s.pinSet)); }, []);
  useEffect(() => () => { if (token) void api().parent.lock(token); }, [token]);
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Parent settings">
      <div className="modal">
        <div className="modal-head"><h2>Parent Settings</h2><button className="link" onClick={onClose} aria-label="Close">✕ Close</button></div>
        {!token ? (pinSet === null ? null : <PinGate firstRun={!pinSet} onToken={setToken} />) : <SettingsBody token={token} projectId={projectId} />}
      </div>
    </div>
  );
}

function PinGate({ firstRun, onToken }: { firstRun: boolean; onToken: (t: string) => void }) {
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState(firstRun ? 'Create a parent PIN (4 to 8 digits). You will need it to open these settings.' : 'Enter the parent PIN.');
  const submit = async () => {
    const r = await api().parent.unlock(pin);
    if (r.ok && r.token) onToken(r.token);
    else { setPin(''); setMsg(r.retryInSeconds ? `Too many tries. Wait ${r.retryInSeconds} seconds.` : 'That PIN did not match.'); }
  };
  return (
    <form className="pin" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <p>{msg}</p>
      <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} aria-label="Parent PIN" autoFocus />
      <button className="primary" type="submit" disabled={pin.length < 4}>{firstRun ? 'Set PIN' : 'Unlock'}</button>
    </form>
  );
}

function SettingsBody({ token, projectId }: { token: string; projectId?: string }) {
  const [tab, setTab] = useState<Tab>('provider');
  const [v, setV] = useState<ParentView | null>(null);
  const [status, setStatus] = useState('');
  const load = async () => setV(await api().parent.view(token, projectId));
  useEffect(() => { void load(); }, []);
  if (!v) return <p>Loading…</p>;
  const s = v.settings;
  const update = async (patch: Partial<PS>) => { await api().parent.update(token, patch); await load(); setStatus('Saved.'); };
  const tabs: [Tab, string][] = [['provider', 'AI provider & keys'], ['tools', 'Tools & limits'], ['speech', 'Speech'], ['instructions', 'Instructions & skills'], ['projects', 'Projects & versions'], ['diagnostics', 'Diagnostics']];
  return (
    <div className="settings">
      <nav className="tabs">{tabs.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}</nav>
      <div className="tab-body">
        {v.notices.length > 0 && <div className="callout warn">{v.notices.map((n, i) => <p key={i}>{n}</p>)}</div>}
        {tab === 'provider' && <ProviderTab v={v} token={token} update={update} reload={load} setStatus={setStatus} />}
        {tab === 'tools' && <ToolsTab v={v} update={update} />}
        {tab === 'speech' && (
          <section>
            <h3>Speech</h3>
            <label>Speech recognition
              <select value={s.sttEngine} onChange={(e) => void update({ sttEngine: e.target.value as PS['sttEngine'] })}>
                <option value="whisper">Whisper (on this PC){v.speech.whisper ? '' : ' – not installed'}</option>
                <option value="windows">Windows recognizer</option>
              </select>
            </label>
            <label>Whisper model
              <select value={s.whisperModel} onChange={(e) => void update({ whisperModel: e.target.value as PS['whisperModel'] })}>
                {(['base.en', 'small.en'] as const).map((m) => <option key={m} value={m} disabled={!v.speech.models.includes(m)}>{m}{m === 'small.en' ? ' (more accurate, slower)' : ' (faster)'}{v.speech.models.includes(m) ? '' : ' – missing'}</option>)}
              </select>
            </label>
            <p className="hint">Whisper folder: {v.speech.dir}</p>
            <label>Voice engine
              <select value={s.ttsEngine} onChange={(e) => void update({ ttsEngine: e.target.value as PS['ttsEngine'] })}>
                <option value="kokoro">Kokoro natural voice (on this PC){v.speech.kokoro ? '' : ' – not installed'}</option>
                <option value="windows">Windows voice</option>
              </select>
            </label>
            <p className="hint">In use now: {v.speech.ttsInUse === 'kokoro' ? 'Kokoro' : 'Windows voice'}. If Kokoro fails, the Windows voice is used automatically.</p>
            <label>Kokoro voice
              <select value={s.kokoroVoice} onChange={(e) => void update({ kokoroVoice: Number(e.target.value) })}>
                {KOKORO_VOICES.map((n, i) => <option key={n} value={i}>{n}</option>)}
              </select>
            </label>
            <label>Kokoro speed <input type="range" min={0.7} max={1.3} step={0.05} value={s.kokoroSpeed} onChange={(e) => void update({ kokoroSpeed: Number(e.target.value) })} /></label>
            <label>Windows voice
              <select value={s.ttsVoice} onChange={(e) => void update({ ttsVoice: e.target.value })}>
                <option value="">Default</option>
                {v.voices.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label>Windows voice speed <input type="range" min={-5} max={5} value={s.ttsRate} onChange={(e) => void update({ ttsRate: Number(e.target.value) })} /></label>
            <button className="secondary" onClick={async () => { const w = await api().parent.testVoice(token); await speaker.play(w); }}>🔊 Test the voice</button>
            <p className="hint">To test the microphone, close this window and tap Tap to talk. Raw recordings are never saved; they are deleted right after transcription.</p>
          </section>
        )}
        {tab === 'instructions' && <InstructionsTab v={v} token={token} projectId={projectId} update={update} reload={load} />}
        {tab === 'projects' && <ProjectsTab v={v} token={token} reload={load} setStatus={setStatus} />}
        {tab === 'diagnostics' && (
          <section>
            <h3>Diagnostics</h3>
            <p>Protected key storage: {v.secureStorage ? 'working (Windows DPAPI round trip passed)' : 'NOT available'}</p>
            <p>Build supervisor: {v.supervisor.available ? (v.supervisor.running ? `running (pid ${v.supervisor.pid}) – end "GameWorkshopBuildSupervisor.exe" in Task Manager to stop a build` : 'ready') : 'missing'}</p>
            <p>Data folder: {v.dataDir}</p>
            <div className="row">
              <button className="secondary" onClick={() => void api().parent.openDataFolder(token)}>Open data folder</button>
              <button className="secondary" onClick={() => void api().parent.exportDiagnostics(token)}>Save diagnostics…</button>
              <button className="secondary danger" onClick={() => void api().parent.quitApp(token)}>Quit Game Workshop</button>
            </div>
            <div className="log">{v.diagnostics.map((d, i) => <div key={i} className={`log-${d.level}`}>{new Date(d.ts).toLocaleString()} [{d.area}] {d.message}</div>)}</div>
          </section>
        )}
        {status && <p className="status">{status}</p>}
      </div>
    </div>
  );
}

function ProviderTab({ v, token, update, reload, setStatus }: { v: ParentView; token: string; update: (p: Partial<PS>) => Promise<void>; reload: () => Promise<void>; setStatus: (s: string) => void }) {
  const s = v.settings;
  const [anth, setAnth] = useState('');
  const [oai, setOai] = useState('');
  const [test, setTest] = useState<Record<string, string>>({});
  return (
    <section>
      <h3>Helper style</h3>
      <label>How the helper talks with your child
        <select value={s.conversationMode} onChange={(e) => void update({ conversationMode: e.target.value as PS['conversationMode'] })} data-testid="mode">
          <option value="basic">Basic – quick picture questions, builds fast</option>
          <option value="planner">Planner – game-design questions that make your child think and plan</option>
          <option value="designer">Game Designer – voice-only design interview for older kids (about 9–12)</option>
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={s.inspirationImages} onChange={(e) => void update({ inspirationImages: e.target.checked })} data-testid="inspiration-images" /> Game Designer mode: show pictures of real games for inspiration (fetched from Wikipedia; only the game's name is sent)
      </label>
      <p className="hint">Every mode asks one question at a time, read aloud. Planner mode asks about goals, challenges and why, compares ideas, recaps the plan before building, and asks testing questions after play. Game Designer mode has no picture choices: your child describes the game out loud, the helper asks for more detail and offers ideas only when asked, the plan appears on screen in your child's own words, and the build starts only after your child agrees with the plan.</p>
      <h3>AI provider</h3>
      <label>Provider for new turns and builds
        <select value={s.provider} onChange={(e) => void update({ provider: e.target.value as PS['provider'] })} data-testid="provider">
          <option value="fake">Demo (no key, scripted)</option>
          <option value="anthropic">Anthropic – Claude</option>
          <option value="openai" disabled={!s.openaiChildUseApproved}>OpenAI API{!s.openaiChildUseApproved ? ' (approve below first)' : ''}</option>
        </select>
      </label>
      <p className="hint">Switching applies to future turns and builds. Each build keeps the provider it was queued with. Projects and their history stay the same.</p>
      <h4>Anthropic</h4>
      <label>Model <input value={s.anthropicModel} onChange={(e) => void update({ anthropicModel: e.target.value })} /></label>
      <p>API key: {v.keys.anthropic.set ? `saved (${v.keys.anthropic.hint})` : 'not set'}</p>
      <div className="row">
        <input type="password" autoComplete="off" placeholder="Paste a new Anthropic API key" value={anth} onChange={(e) => setAnth(e.target.value)} aria-label="Anthropic API key" />
        <button className="primary" disabled={!anth} onClick={async () => { await api().parent.setKey(token, 'anthropic', anth); setAnth(''); await reload(); setStatus('Anthropic key saved in Windows protected storage.'); }}>Save key</button>
        <button className="secondary" onClick={async () => { const r = await api().parent.testConnection(token, 'anthropic'); setTest({ ...test, anthropic: r.detail }); }}>Test connection</button>
        {v.keys.anthropic.set && <button className="secondary danger" onClick={async () => { await api().parent.setKey(token, 'anthropic', ''); await reload(); }}>Remove</button>}
      </div>
      {test.anthropic && <p className="hint">{test.anthropic}</p>}
      <p className="hint">Use an API key from the Anthropic Console organization you check billing and credits in. Usage below is the app's own estimate; your Console is the source of truth.</p>
      <h4>OpenAI (optional)</h4>
      <label>Model <input value={s.openaiModel} onChange={(e) => void update({ openaiModel: e.target.value })} /></label>
      <p>API key: {v.keys.openai.set ? `saved (${v.keys.openai.hint})` : 'not set'}</p>
      <div className="row">
        <input type="password" autoComplete="off" placeholder="Paste a new OpenAI API key" value={oai} onChange={(e) => setOai(e.target.value)} aria-label="OpenAI API key" />
        <button className="primary" disabled={!oai} onClick={async () => { await api().parent.setKey(token, 'openai', oai); setOai(''); await reload(); }}>Save key</button>
        <button className="secondary" onClick={async () => { const r = await api().parent.testConnection(token, 'openai'); setTest({ ...test, openai: r.detail }); }}>Test connection</button>
        {v.keys.openai.set && <button className="secondary danger" onClick={async () => { await api().parent.setKey(token, 'openai', ''); await reload(); }}>Remove</button>}
      </div>
      {test.openai && <p className="hint">{test.openai}</p>}
      <label className="check"><input type="checkbox" checked={s.openaiChildUseApproved} onChange={(e) => void update({ openaiChildUseApproved: e.target.checked, provider: e.target.checked ? s.provider : s.provider === 'openai' ? 'fake' : s.provider })} />
        I have reviewed OpenAI's under-18 API guidance and configured my organization for it (including zero data retention where required) and approve child-facing use.</label>
      <h4>Usage (estimated)</h4>
      <p>Today: {v.usage.today.requests} requests, ~${v.usage.today.usd.toFixed(2)} · This month: {v.usage.month.requests} requests, ~${v.usage.month.usd.toFixed(2)}</p>
      {v.usage.byProvider.map((u) => <p key={u.provider + u.model} className="hint">{u.provider} / {u.model}: {u.requests} requests, ~${u.usd.toFixed(2)}</p>)}
    </section>
  );
}

function ToolsTab({ v, update }: { v: ParentView; update: (p: Partial<PS>) => Promise<void> }) {
  const s = v.settings;
  const lim = s.limits;
  const num = (k: keyof PS['limits'], label: string, step = 1) => (
    <label>{label} <input type="number" step={step} value={lim[k]} onChange={(e) => void update({ limits: { ...lim, [k]: Number(e.target.value) } })} /></label>
  );
  return (
    <section>
      <h3>Enabled tools</h3>
      <label className="check"><input type="checkbox" checked disabled /> Three.js build recipe (always on)</label>
      <label className="check"><input type="checkbox" checked={s.enabledTools.blender} onChange={(e) => void update({ enabledTools: { ...s.enabledTools, blender: e.target.checked } })} /> Blender recipes (background mode, original props) – {v.blender.detected ? `found: ${v.blender.detected}` : 'not found'}</label>
      <label>Blender path (optional) <input value={s.blenderPath} placeholder={v.blender.detected ?? 'C:\\Program Files\\Blender Foundation\\Blender 5.1\\blender.exe'} onChange={(e) => void update({ blenderPath: e.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={s.typedInputAllowed} onChange={(e) => void update({ typedInputAllowed: e.target.checked })} /> Show a typing box (test mode)</label>
      <label className="check"><input type="checkbox" checked={s.closeToTaskbar} onChange={(e) => void update({ closeToTaskbar: e.target.checked })} /> Closing the window during a build keeps it running in the taskbar</label>
      <h3>Limits</h3>
      {num('buildMinutes', 'Minutes per build')}
      {num('buildTurns', 'Builder steps per build')}
      {num('dailyRequests', 'AI requests per day')}
      {num('monthlySpendUsd', 'Estimated spend per month (USD)')}
      <p className="hint">When a limit is reached the child hears that a grown-up is needed; Play keeps the last verified game.</p>
    </section>
  );
}

function InstructionsTab({ v, token, projectId, update, reload }: { v: ParentView; token: string; projectId?: string; update: (p: Partial<PS>) => Promise<void>; reload: () => Promise<void> }) {
  const [global, setGlobal] = useState(v.settings.globalInstructions);
  const [proj, setProj] = useState(v.projectInstructions);
  return (
    <section>
      <h3>Global instructions</h3>
      <textarea value={global} onChange={(e) => setGlobal(e.target.value)} rows={5} placeholder="For example: Prefer bright colours and gentle challenges." />
      <button className="primary" onClick={() => void update({ globalInstructions: global })}>Save global instructions</button>
      {projectId && <>
        <h3>This project's instructions</h3>
        <textarea value={proj} onChange={(e) => setProj(e.target.value)} rows={4} />
        <button className="primary" onClick={async () => { await api().parent.setProjectInstructions(token, projectId, proj); await reload(); }}>Save project instructions</button>
      </>}
      <h3>Imported skills (guidance only)</h3>
      <p className="hint">Markdown skills are added to the builder's instructions. They never grant tools; tools are enabled under Tools & limits.</p>
      <div className="row">
        <button className="secondary" onClick={async () => { await api().parent.importSkill(token, 'global'); await reload(); }}>Import skill for all projects…</button>
        {projectId && <button className="secondary" onClick={async () => { await api().parent.importSkill(token, 'project', projectId); await reload(); }}>Import skill for this project…</button>}
      </div>
      {v.skills.map((k) => (
        <div key={k.id} className="row">
          <label className="check"><input type="checkbox" checked={k.enabled} onChange={async (e) => { await api().parent.toggleSkill(token, k.id, e.target.checked); await reload(); }} /> {k.name} <span className="hint">({k.fileName}, {k.scope})</span></label>
          <button className="link" onClick={async () => { await api().parent.removeSkill(token, k.id); await reload(); }}>Remove</button>
        </div>
      ))}
      <h3>Effective instructions (in order of precedence)</h3>
      <ol>{v.effectiveInstructions.sources.map((src, i) => <li key={i}>{src.layer}: {src.name} ({src.chars} chars)</li>)}</ol>
      <details><summary>Show full text (hash {v.effectiveInstructions.hash})</summary><pre className="pre">{v.effectiveInstructions.text}</pre></details>
    </section>
  );
}

function ProjectsTab({ v, token, reload, setStatus }: { v: ParentView; token: string; reload: () => Promise<void>; setStatus: (s: string) => void }) {
  return (
    <section>
      <h3>Projects</h3>
      {v.projects.map((p) => (
        <div key={p.id} className="proj">
          <h4>{p.name}</h4>
          <div className="row">
            <button className="secondary" onClick={async () => { const ok = await api().parent.rollback(token, p.id); setStatus(ok ? 'Rolled back to the previous verified version.' : 'No previous version to roll back to.'); await reload(); }}>Roll back to previous version</button>
            <button className="secondary" onClick={async () => { const r = await api().parent.codexHandoff(token, p.id); setStatus(`Handoff folder ready: ${r.dir}. Open it in official Codex, then come back and verify.`); }}>Codex handoff: export</button>
            <button className="secondary" onClick={async () => { const r = await api().parent.codexImport(token, p.id); setStatus(r.ok ? `Imported and verified as version ${r.version}.` : `Not imported: ${r.failures.join('; ')}`); await reload(); }}>Codex handoff: verify and import</button>
            <button className="secondary danger" onClick={async () => { if (confirm(`Hide "${p.name}" from the game list?`)) { await api().parent.deleteProject(token, p.id); await reload(); } }}>Hide project</button>
          </div>
          <table><tbody>
            {p.versions.map((ver) => <tr key={ver.id}><td>v{ver.number}{ver.playable ? ' ▶' : ''}</td><td>{new Date(ver.createdAt).toLocaleString()}</td><td>{ver.summary}</td></tr>)}
          </tbody></table>
          <details><summary>Builds</summary><table><tbody>
            {p.jobs.map((j) => <tr key={j.id}><td>{j.kind}</td><td>{j.status}</td><td>{j.provider}/{j.model}</td><td>{j.error ?? ''}</td><td>{['failed', 'interrupted', 'blocked'].includes(j.status) && <button className="link" onClick={async () => { await api().parent.retryJob(token, j.id); await reload(); }}>Retry</button>}</td></tr>)}
          </tbody></table></details>
        </div>
      ))}
    </section>
  );
}
