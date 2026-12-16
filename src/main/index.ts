// Game Workshop desktop host (Electron main process).
import './packagedEnv';
import { app, BrowserWindow, ipcMain, dialog, shell, Menu, type IpcMainInvokeEvent, type IpcMainEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Db } from './db';
import { Store } from './store';
import { SecretStore, scrubSecrets } from './secrets';
import { SettingsService, composeInstructions, type InstructionSource } from './settings';
import { registerGameScheme } from './game/protocol';
import { PlayController } from './game/play';
import { JobManager, type JobLaunchConfig } from './jobs/manager';
import { DialogueEngine, type ChildInput } from './dialogue/engine';
import { anthropicDialogue, openaiDialogue, fakeDialogue, testAnthropic, testOpenAI, openaiModerate, type DialogueProvider } from './dialogue/providers';
import { SpeechService } from './speech';
import { resources, dataRoot, ensureDir } from './resources';
import { redactPersonalInfo } from '../shared/safety';
import { DEFAULT_CLAUDE_MODEL, PlayStats, type ConversationTurn, type ParentSettings } from '../shared/contracts';
import type { BootState, HostEvent, JobView, ParentView, ProjectView, SnapshotSummary } from '../shared/ipc';
import { buildGame } from '../build/recipe';
import { verifyArtifact } from './game/verifier';
import { copyTree, makeReadOnly, walkFiles } from '../shared/fsSafety';
import { newId } from './store';
import { InspirationImages } from './inspiration';

registerGameScheme();
app.setAppUserModelId('com.gameworkshop.family');
if (process.env.GW_DATA_DIR) app.setPath('userData', process.env.GW_DATA_DIR);

// Tests always run on throwaway data, never on the family's own projects and settings.
const SMOKE = process.argv.includes('--smoke') && !!process.env.GW_DATA_DIR;
const CAPTURE = process.argv.includes('--capture') && !!process.env.GW_DATA_DIR;
const gotLock = SMOKE || CAPTURE || app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let win: BrowserWindow | null = null;
let store: Store;
let secrets: SecretStore;
let settings: SettingsService;
let jobs: JobManager;
let engine: DialogueEngine;
let speech: SpeechService;
let play: PlayController;
let quitting = false;
const notices: string[] = [];
let currentProjectId: string | null = null;
let lastSnapshot: SnapshotSummary | null = null;
let installId = '';
let inspiration: InspirationImages;

const APP_RULES = `Application controls (fixed): The audience is a seven-year-old child. Never produce sexual or romantic content, gore, realistic weapons detail, hateful content, or anything that asks for personal information. Make only original content (no existing games, characters, brands, or logos). Keep the game runnable offline with no network access. Use only the provided tools.`;

function send(e: HostEvent): void { if (win && !win.isDestroyed()) win.webContents.send('ws:event', e); }

// ---- provider configuration -----------------------------------------------------------------
function currentSettings(): ParentSettings { return settings.get(); }

function dialogueProvider(): { provider: DialogueProvider | null; problem?: string } {
  const s = currentSettings();
  if (s.provider === 'fake') return { provider: fakeDialogue(Number(process.env.GW_FAKE_TALK_MS ?? 350)) };
  if (s.provider === 'anthropic') {
    const key = secrets.get('anthropic');
    if (!key) return { provider: null, problem: 'Add an Anthropic API key in Parent Settings.' };
    return { provider: anthropicDialogue(key, s.anthropicModel || DEFAULT_CLAUDE_MODEL) };
  }
  const key = secrets.get('openai');
  if (!key) return { provider: null, problem: 'Add an OpenAI API key in Parent Settings.' };
  if (!s.openaiChildUseApproved) return { provider: null, problem: 'OpenAI is not yet approved for child-facing use. Confirm the data-handling requirements in Parent Settings.' };
  return { provider: openaiDialogue(key, s.openaiModel, installId) };
}

function monthSpentUsd(): number {
  const day = new Date();
  return store.usageSince(new Date(day.getFullYear(), day.getMonth(), 1).getTime()).usd;
}

function limitsOk(): { ok: boolean; reason?: string } {
  const s = currentSettings();
  if (s.provider === 'fake') return { ok: true };
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const month = new Date(day.getFullYear(), day.getMonth(), 1);
  const today = store.usageSince(day.getTime());
  const m = store.usageSince(month.getTime());
  if (today.requests >= s.limits.dailyRequests) return { ok: false, reason: `Daily request limit reached (${s.limits.dailyRequests}). Raise it in Parent Settings or wait until tomorrow.` };
  if (m.usd >= s.limits.monthlySpendUsd) return { ok: false, reason: `Monthly spend limit reached (estimated $${m.usd.toFixed(2)} of $${s.limits.monthlySpendUsd}).` };
  return { ok: true };
}

function effectiveInstructions(projectId?: string | null) {
  const s = currentSettings();
  const sources: InstructionSource[] = [{ layer: 'app', name: 'Game Workshop', text: APP_RULES }];
  if (s.globalInstructions.trim()) sources.push({ layer: 'global', name: 'Global instructions', text: s.globalInstructions });
  for (const sk of store.skills()) {
    if (!sk.enabled) continue;
    if (sk.scope === 'global' || (projectId && sk.project_id === projectId)) sources.push({ layer: 'skill', name: `${sk.name} (${sk.file_name})`, text: sk.text });
  }
  if (projectId) {
    const p = store.project(projectId);
    if (p?.instructions.trim()) sources.push({ layer: 'project', name: 'Project instructions', text: p.instructions });
    const facts = store.facts(projectId);
    if (facts.length) sources.push({ layer: 'child', name: 'Design choices', text: facts.map((f) => `- ${f.key}: ${f.value}`).join('\n') });
  }
  return composeInstructions(sources);
}

function blenderPath(): string | null {
  const s = currentSettings();
  if (!s.enabledTools.blender) return null;
  return detectBlender(s.blenderPath);
}

function detectBlender(configured: string): string | null {
  if (configured && fs.existsSync(configured)) return configured;
  const root = 'C:\\Program Files\\Blender Foundation';
  if (!fs.existsSync(root)) return null;
  const dirs = fs.readdirSync(root).filter((d) => /^Blender/i.test(d)).sort().reverse();
  for (const d of dirs) { const exe = path.join(root, d, 'blender.exe'); if (fs.existsSync(exe)) return exe; }
  return null;
}

function launchConfig(projectId: string): JobLaunchConfig {
  const s = currentSettings();
  const ins = effectiveInstructions(projectId);
  const provider = s.provider;
  let problem: string | undefined;
  const secret = provider === 'fake' ? null : secrets.get(provider);
  if (provider !== 'fake' && !secret) problem = `Add a ${provider === 'anthropic' ? 'Anthropic' : 'OpenAI'} API key in Parent Settings to build games.`;
  if (provider === 'openai' && !s.openaiChildUseApproved) problem = 'OpenAI is not yet approved for child-facing use in Parent Settings.';
  const lim = limitsOk();
  if (!lim.ok) problem = lim.reason;
  if (provider === 'anthropic' && !resources.claudeExecutable) problem = 'The Claude Agent SDK runtime is missing from this install.';
  if (s.enabledTools.blender && !blenderPath()) store.diag('warn', 'tools', 'Blender is enabled but was not found; building without it.');
  return {
    provider, model: provider === 'anthropic' ? s.anthropicModel : provider === 'openai' ? s.openaiModel : 'scripted', secret,
    instructions: ins.text, instructionsHash: ins.hash, limits: { minutes: s.limits.buildMinutes, turns: s.limits.buildTurns, budgetUsd: Math.max(0.25, s.limits.monthlySpendUsd - monthSpentUsd()) }, blenderPath: blenderPath(), problem,
  };
}

// ---- views ------------------------------------------------------------------------------------
function jobView(projectId: string): JobView | null {
  const active = store.activeJob(projectId);
  const latest = active ?? store.latestJob(projectId);
  if (!latest) return null;
  const seenKey = `jobSeen:${projectId}`;
  if (!active && store.getUi<string>(seenKey) === latest.id) return null;
  const events = store.jobEvents(latest.id);
  const withPreview = [...events].reverse().find((e) => e.previewRef);
  const last = events.at(-1);
  return {
    jobId: latest.id, status: latest.status, stage: latest.stage, phrase: last?.phrase ?? '', events: events.slice(-30).map(({ detail: _d, ...e }) => e),
    previewRef: withPreview?.previewRef ?? null, previewLabel: withPreview?.previewLabel ?? null,
    error: latest.status === 'failed' || latest.status === 'interrupted' || latest.status === 'blocked' ? (latest.status === 'blocked' ? 'Waiting for a grown-up' : 'stopped') : null,
    kind: latest.kind, canRetry: ['failed', 'interrupted', 'blocked'].includes(latest.status),
  };
}

function projectView(projectId: string): ProjectView | null {
  const p = store.project(projectId);
  if (!p) return null;
  const v = store.playableVersion(projectId);
  const prev = p.previous_version_id ? store.version(p.previous_version_id) : undefined;
  const lastHelperRow = store.recentTurns(projectId, 12).reverse().find((t) => t.role === 'helper');
  return {
    id: p.id, name: p.name, thumbnailRef: p.thumbnail,
    playable: v ? { versionId: v.id, number: v.number, levels: JSON.parse(v.levels), summary: v.summary, checkpointSchema: v.checkpoint_schema } : null,
    previousVersion: prev ? { versionId: prev.id, number: prev.number } : null,
    job: jobView(projectId),
    lastHelper: lastHelperRow?.payload ? { turnId: lastHelperRow.id, turn: JSON.parse(lastHelperRow.payload) as ConversationTurn } : null,
    mode: currentSettings().conversationMode,
    plan: store.facts(projectId).map((f) => ({ key: f.key, value: f.value })),
  };
}

function bootState(): BootState {
  const s = currentSettings();
  const screen = store.getUi<'home' | 'workshop' | 'play'>('screen') ?? 'home';
  const pid = store.getUi<string>('currentProject');
  currentProjectId = pid && store.project(pid) ? pid : null;
  const sp = speech.status();
  return {
    projects: store.projects().map((p) => ({ id: p.id, name: p.name, thumbnailRef: p.thumbnail, updatedAt: p.updated_at, hasPlayable: !!p.playable_version_id })),
    current: currentProjectId ? projectView(currentProjectId) : null,
    screen: currentProjectId ? (screen === 'play' ? 'workshop' : screen) : 'home',
    provider: s.provider, typedInputAllowed: s.typedInputAllowed || s.provider === 'fake', demoMode: s.provider === 'fake',
    speech: { whisper: sp.whisper && s.sttEngine === 'whisper', engine: s.sttEngine === 'whisper' && sp.whisper ? `whisper ${s.whisperModel}` : 'windows' },
    pinSet: settings.hasPin(), appVersion: app.getVersion(),
  };
}

// ---- IPC ---------------------------------------------------------------------------------------
function trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  if (!win || e.sender !== win.webContents) return false;
  const url = e.senderFrame?.url ?? '';
  return url.startsWith('file://') || (!app.isPackaged && url.startsWith('http://localhost:5173'));
}

function handle(channel: string, fn: (...args: any[]) => unknown): void {
  ipcMain.handle(`ws:${channel}`, async (e, ...args) => {
    if (!trusted(e)) throw new Error('Untrusted sender');
    return fn(...args);
  });
}

function parent<T extends unknown[]>(channel: string, fn: (...args: T) => unknown): void {
  handle(channel, (token: string, ...args: T) => { settings.require(token); return fn(...args); });
}

function registerIpc(): void {
  handle('boot', () => bootState());
  handle('projects.create', () => {
    const p = store.createProject(`New game ${store.projects().length + 1}`);
    currentProjectId = p.id;
    store.setUi('currentProject', p.id); store.setUi('screen', 'workshop');
    engine.greeting(p.id);
    return projectView(p.id);
  });
  handle('projects.select', (id: string) => {
    if (!store.project(id)) throw new Error('No such project');
    currentProjectId = id;
    store.setUi('currentProject', id); store.setUi('screen', 'workshop');
    return projectView(id);
  });
  handle('projects.home', async () => { await play.close(); store.setUi('screen', 'home'); currentProjectId = null; return bootState(); });

  handle('speech.transcribe', async (buf: ArrayBuffer) => {
    const wav = Buffer.from(buf);
    const t = await speech.transcribe(wav);
    store.diag('info', 'speech', `Transcribed with ${t.engine} in ${t.ms} ms (${t.text.length} chars${t.uncertain ? ', uncertain' : ''})`);
    return t;
  });
  handle('speech.speak', async (text: string) => {
    const buf = await speech.speak(String(text).slice(0, 400));
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  });

  handle('turn.send', async (input: ChildInput) => {
    if (!input || typeof input.projectId !== 'string' || !store.project(input.projectId)) throw new Error('Bad turn');
    const clean: ChildInput = {
      projectId: input.projectId, requestId: String(input.requestId).slice(0, 64), text: String(input.text ?? '').slice(0, 600),
      source: input.source === 'choice' ? 'choice' : input.source === 'typed' ? 'typed' : input.source === 'event' ? 'event' : 'voice',
      afterPlay: input.source === 'event' && input.afterPlay ? PlayStats.parse(input.afterPlay) : undefined,
      choice: input.choice ? { id: String(input.choice.id).slice(0, 32), label: String(input.choice.label).slice(0, 24) } : undefined,
      snapshotId: input.snapshotId ? String(input.snapshotId) : undefined, pickedObjectId: input.pickedObjectId ? String(input.pickedObjectId).slice(0, 64) : null,
      speechUncertain: !!input.speechUncertain,
    };
    const out = await engine.handle(clean);
    if (out.parentNotice) addNotice(out.parentNotice);
    if (out.turn.designFacts?.length) broadcastProject(clean.projectId); // refresh "Our game plan"
    if (out.highlightObjectId) await play.highlight(out.highlightObjectId);
    if (out.turn.action === 'resumePlay') await play.resume();
    return { turnId: out.turnId, turn: out.turn, jobId: out.jobId, highlightObjectId: out.highlightObjectId, local: out.local };
  });

  handle('jobs.retry', (jobId: string) => jobs.retry(jobId));

  handle('play.open', async (opts: { versionId?: string; useLastSnapshot?: boolean; checkpointId?: string }) => {
    const pid = currentProjectId;
    if (!pid) throw new Error('No project');
    const v = opts?.versionId ? store.version(opts.versionId) : store.playableVersion(pid);
    if (!v || v.project_id !== pid) return { ok: false, restored: 'fresh', message: 'Nothing to play yet' };
    // Play is only for verified, promoted versions.
    if (store.project(pid)!.playable_version_id !== v.id && store.project(pid)!.previous_version_id !== v.id) return { ok: false, restored: 'fresh', message: 'That version is not playable' };
    store.setUi('screen', 'play');
    store.setUi(`jobSeen:${pid}`, store.latestJob(pid)?.id ?? null);
    return play.open(v.id, { checkpointId: opts?.checkpointId });
  });
  ipcMain.on('ws:play.bounds', (e, rect) => {
    if (!trusted(e) || !rect) return;
    play.setBounds({ x: +rect.x || 0, y: +rect.y || 0, width: +rect.width || 10, height: +rect.height || 10 });
  });
  handle('play.talk', async (): Promise<SnapshotSummary | null> => {
    const snap = await play.pauseAndCapture();
    if (!snap) return null;
    const strong = snap.strongMatchId ? snap.nearby.find((o) => o.id === snap.strongMatchId) : undefined;
    lastSnapshot = { snapshotId: snap.snapshotId, checkpointId: snap.checkpointRef, levelId: snap.levelId, strongMatch: strong ? { id: strong.id, label: strong.label } : null, candidates: snap.nearby.slice(0, 4).map((o) => ({ id: o.id, label: o.label })) };
    return lastSnapshot;
  });
  handle('play.resume', () => play.resume());
  handle('play.close', async () => { const stats = await play.close(); store.setUi('screen', 'workshop'); return stats; });
  handle('play.highlight', (id: string | null) => play.highlight(id));
  handle('play.pickMode', (on: boolean) => play.setPickMode(!!on));
  handle('play.focus', () => play.focus());

  // Inspiration card pictures (Game Designer mode), from Wikipedia. Off in tests and when the
  // parent turns them off; the request carries only the game title.
  handle('inspire.image', async (game: string) => {
    if (typeof game !== 'string' || !game.trim() || game.length > 60) return null;
    if (process.env.GW_FORCE_FAKE === '1' || !currentSettings().inspirationImages) return null;
    return inspiration.image(game);
  });

  handle('preview', (ref: string) => {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(ref)) return null;
    for (const ext of ['jpg', 'png']) {
      const f = path.join(jobs.previewsDir(), `${ref}.${ext}`);
      if (fs.existsSync(f)) return `data:image/${ext === 'jpg' ? 'jpeg' : 'png'};base64,${fs.readFileSync(f).toString('base64')}`;
    }
    return null;
  });

  // ---- parent-only ----------------------------------------------------------------------------
  handle('parent.status', () => ({ pinSet: settings.hasPin() }));
  handle('parent.unlock', (pin: string) => settings.unlock(String(pin)));
  handle('parent.lock', (token: string) => settings.lock(token));
  parent('parent.view', (projectId?: string) => parentView(projectId));
  parent('parent.update', (patch: Partial<ParentSettings>) => {
    const before = currentSettings();
    const next = settings.update(patch);
    if (before.provider !== next.provider) store.diag('info', 'settings', `Provider switched from ${before.provider} to ${next.provider}; applies to future turns and builds.`);
    speech.warm();
    send({ kind: 'focus' });
    return next;
  });
  parent('parent.setKey', (provider: 'anthropic' | 'openai', key: string) => {
    if (provider !== 'anthropic' && provider !== 'openai') throw new Error('Unknown provider');
    secrets.set(provider, String(key));
    store.diag('info', 'settings', `${provider} key ${key ? 'updated' : 'removed'}`);
    return secrets.describe(provider);
  });
  parent('parent.test', async (provider: 'anthropic' | 'openai') => {
    const key = secrets.get(provider);
    if (!key) return { ok: false, detail: 'No key saved yet.' };
    const s = currentSettings();
    return provider === 'anthropic' ? testAnthropic(key, s.anthropicModel) : testOpenAI(key, s.openaiModel);
  });
  handle('parent.setPin', (token: string, pin: string) => { settings.setPin(String(pin), token); return true; });
  parent('parent.projectInstructions', (projectId: string, text: string) => { store.setProjectInstructions(projectId, String(text).slice(0, 8000)); return true; });
  parent('parent.importSkill', async (scope: 'global' | 'project', projectId?: string) => {
    const r = await dialog.showOpenDialog(win!, { title: 'Import a Markdown skill', filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    const st = fs.statSync(file);
    if (st.size > 40000) throw new Error('Skill files must be under 40 KB');
    const text = fs.readFileSync(file, 'utf8');
    const name = (text.match(/^name:\s*(.+)$/m)?.[1] ?? text.match(/^#\s+(.+)$/m)?.[1] ?? path.basename(file, path.extname(file))).trim().slice(0, 80);
    return store.addSkill({ name, fileName: path.basename(file), text, scope: scope === 'project' ? 'project' : 'global', projectId: scope === 'project' ? projectId : undefined });
  });
  parent('parent.toggleSkill', (id: string, enabled: boolean) => store.setSkillEnabled(id, !!enabled));
  parent('parent.removeSkill', (id: string) => store.removeSkill(id));
  parent('parent.rollback', (projectId: string) => { const ok = store.rollback(projectId); broadcastProject(projectId); return ok; });
  parent('parent.retryJob', (jobId: string) => jobs.retry(jobId));
  parent('parent.codexHandoff', (projectId: string) => codexHandoff(projectId));
  parent('parent.codexImport', (projectId: string) => codexImport(projectId));
  parent('parent.testVoice', async () => { const b = await speech.speak('Hi! This is how I sound. Let\'s make a game!'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
  parent('parent.openData', () => shell.openPath(dataRoot()));
  parent('parent.exportDiagnostics', async () => {
    const r = await dialog.showSaveDialog(win!, { title: 'Save diagnostics', defaultPath: `game-workshop-diagnostics-${Date.now()}.txt` });
    if (r.canceled || !r.filePath) return false;
    const keys = [secrets.get('anthropic'), secrets.get('openai')];
    const lines = store.diagnostics(1000).map((d) => `${new Date(d.ts).toISOString()} [${d.level}] ${d.area}: ${d.message}`);
    fs.writeFileSync(r.filePath, scrubSecrets(lines.join('\n'), keys));
    return true;
  });
  parent('parent.deleteProject', (projectId: string) => { store.archiveProject(projectId); if (currentProjectId === projectId) currentProjectId = null; return true; });
  parent('parent.quit', () => { quitting = true; app.quit(); });
}

function addNotice(msg: string): void {
  if (!notices.includes(msg)) notices.unshift(msg);
  notices.splice(10);
  store.diag('warn', 'parent', msg);
  send({ kind: 'parentNotice', message: msg });
}

function broadcastProject(projectId: string): void {
  const view = projectView(projectId);
  if (view) send({ kind: 'project', projectId, view });
}

async function parentView(projectId?: string): Promise<ParentView> {
  const s = currentSettings();
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const month = new Date(day.getFullYear(), day.getMonth(), 1);
  const ins = effectiveInstructions(projectId ?? currentProjectId);
  return {
    settings: s,
    keys: { anthropic: secrets.describe('anthropic'), openai: secrets.describe('openai') },
    secureStorage: secrets.selfTest(),
    voices: await speech.voices(),
    speech: { ...speech.status(), kokoro: speech.kokoroAvailable(), ttsInUse: speech.ttsEngineInUse() },
    blender: { detected: detectBlender(s.blenderPath) },
    usage: { today: pick(store.usageSince(day.getTime())), month: pick(store.usageSince(month.getTime())), byProvider: store.usageByProvider(month.getTime()) },
    effectiveInstructions: ins,
    skills: store.skills().map((k) => ({ id: k.id, name: k.name, fileName: k.file_name, enabled: !!k.enabled, scope: k.scope, projectId: k.project_id })),
    projectInstructions: (projectId ?? currentProjectId) ? store.project((projectId ?? currentProjectId)!)?.instructions ?? '' : '',
    projects: store.projects().map((p) => ({
      id: p.id, name: p.name,
      versions: store.versions(p.id).map((v) => ({ id: v.id, number: v.number, summary: v.summary, createdAt: v.created_at, playable: v.id === p.playable_version_id })),
      jobs: store.jobs(p.id, 12).map((j) => ({ id: j.id, status: j.status, kind: j.kind, provider: j.provider, model: j.model, error: j.error, createdAt: j.created_at })),
    })),
    diagnostics: store.diagnostics(120).map((d) => ({ ts: d.ts, level: d.level, area: d.area, message: scrubSecrets(d.message, [secrets.get('anthropic'), secrets.get('openai')]) })),
    notices: [...notices],
    supervisor: { available: jobs.supervisor.available(), running: jobs.supervisor.running(), pid: jobs.supervisor.pid },
    dataDir: dataRoot(),
  };
}
const pick = (u: { requests: number; usd: number }) => ({ requests: u.requests, usd: Math.round(u.usd * 10000) / 10000 });

// ---- adult Codex handoff --------------------------------------------------------------------
function handoffDir(projectId: string): string { return path.join(dataRoot(), 'handoff', projectId); }

function codexHandoff(projectId: string): { dir: string; brief: string } {
  const p = store.project(projectId);
  const v = store.playableVersion(projectId);
  if (!p || !v) throw new Error('This project has no playable version to hand off yet.');
  const dir = handoffDir(projectId);
  fs.rmSync(dir, { recursive: true, force: true });
  copyTree(path.join(v.dir, 'source'), dir);
  for (const f of ['gw-adapter.js', 'gw-kit.js', 'gw-art.js', 'GAME-KIT.md']) fs.copyFileSync(path.join(resources.kitDir, f), path.join(dir, f === 'GAME-KIT.md' ? f : `src/${f}`));
  for (const f of walkFiles(dir)) { try { fs.chmodSync(f.abs, 0o666); } catch { /* ignore */ } }
  const brief = store.brief(projectId);
  const facts = store.facts(projectId).map((f) => `- ${f.key}: ${redactPersonalInfo(f.value).text}`).join('\n');
  const md = `# ${p.name}: Codex handoff\n\nThis folder is a copy of version ${v.number} of a Game Workshop game, prepared for a parent to edit with official Codex.\n\n## Rules\n- Original content for a seven-year-old: no sexual content, gore, or personal information.\n- Keep the game adapter contract in GAME-KIT.md (src/gw-adapter.js, src/gw-kit.js and src/gw-art.js are reference copies; the app always uses its own trusted copies).\n- Entry point: src/main.js. Imports allowed: "three", "three/addons/...", ./gw-adapter.js, ./gw-kit.js, ./gw-art.js, and files under src/. No npm packages or network.\n- When done, return to Game Workshop > Parent Settings > Codex handoff > Verify and import. The app rebuilds and tests the folder before it becomes playable.\n\n## Brief\n${brief ? `${brief.title}: ${redactPersonalInfo(brief.pitch).text}` : '(none)'}\n\n## Design choices\n${facts || '(none)'}\n\n## Current version\n${v.summary}\n`;
  fs.writeFileSync(path.join(dir, 'HANDOFF.md'), md);
  void shell.openPath(dir);
  return { dir, brief: md };
}

async function codexImport(projectId: string): Promise<{ ok: boolean; failures: string[]; version?: number }> {
  const dir = handoffDir(projectId);
  if (!fs.existsSync(path.join(dir, 'src', 'main.js'))) return { ok: false, failures: ['No handoff folder with src/main.js was found.'] };
  const work = ensureDir(path.join(dataRoot(), 'projects', projectId, 'imports', String(Date.now())));
  const ws = path.join(work, 'workspace');
  copyTree(dir, ws, (rel) => (rel === 'index.html' || rel.startsWith('src/') || rel.startsWith('assets/')) && !/^src\/(gw-adapter|gw-kit|gw-art)\.js$/.test(rel));
  const dist = path.join(work, 'dist');
  const b = await buildGame(ws, dist, { threeDir: resources.threeDir, kitDir: resources.kitDir });
  if (!b.ok) return { ok: false, failures: b.errors };
  const previewRef = `import-${Date.now()}`;
  const r = await verifyArtifact({ artifactDir: dist, sourceDir: path.join(ws, 'src'), previewFile: path.join(jobs.previewsDir(), `${previewRef}.jpg`) });
  if (!r.ok || !r.ready) return { ok: false, failures: r.failures };
  const { job } = store.submitJob({ projectId, kind: 'import', idempotencyKey: `import:${work}`, baseVersionId: store.project(projectId)!.playable_version_id, request: { source: 'codex-handoff' }, provider: 'codex-handoff', model: 'parent', instructionsHash: '-', effectiveInstructions: '' });
  store.setJobStatus(job.id, 'verifying', 'checking');
  const versionId = newId('ver');
  const number = store.nextVersionNumber(projectId);
  const vdir = path.join(dataRoot(), 'projects', projectId, 'versions', versionId);
  copyTree(ws, path.join(vdir, 'source'));
  copyTree(dist, path.join(vdir, 'dist'));
  fs.writeFileSync(path.join(vdir, 'metadata.json'), JSON.stringify({ versionId, number, source: 'codex-handoff', smoke: r.evidence, manifest: b.manifest }, null, 2));
  makeReadOnly(vdir);
  store.promoteVersion({ id: versionId, project_id: projectId, number, job_id: job.id, dir: vdir, manifest: JSON.stringify(b.manifest), smoke: JSON.stringify(r.evidence), checkpoint_schema: r.ready.checkpointSchema, levels: JSON.stringify(r.ready.levels.map((l) => l.id)), summary: 'Changes imported from the parent\'s Codex handoff.', rationale: 'Edited by the parent in official Codex; verified by the host.', provider: 'codex-handoff', model: 'parent' }, job.id);
  store.setThumbnail(projectId, previewRef);
  broadcastProject(projectId);
  return { ok: true, failures: [], version: number };
}

// ---- window -------------------------------------------------------------------------------------
function createWindow(): void {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 680, show: false, backgroundColor: '#fbf7ec', title: 'Game Workshop',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#93e3c0', symbolColor: '#16213a', height: 52 },
    icon: path.join(resources.kitDir, '..', 'icon.png'),
    webPreferences: { preload: resources.preloadWorkshop, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged, backgroundThrottling: false, offscreen: SMOKE && !process.env.GW_SHOW },
  });
  Menu.setApplicationMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://') && !url.startsWith('http://localhost:5173')) e.preventDefault(); });
  win.webContents.session.setPermissionRequestHandler((wc, perm, cb) => cb(wc === win?.webContents && (perm === 'media' || perm === 'speaker-selection')));
  win.webContents.session.setPermissionCheckHandler((wc, perm) => wc === win?.webContents && (perm === 'media' || perm === 'speaker-selection'));
  play = new PlayController(win, store);
  play.onStatus = (status) => send({ kind: 'play', status });
  play.onGameEvent = (e) => send({ kind: 'gameEvent', type: e.type, label: e.label });
  play.onPicked = (id) => {
    const label = id ? lastSnapshotLabel(id) : undefined;
    void play.highlight(id);
    send({ kind: 'picked', objectId: id, label });
  };
  play.onCrash = (message) => { store.diag('error', 'play', message); send({ kind: 'playCrash', message: 'The game stopped' }); };
  if (process.env.GW_RENDERER_URL && !app.isPackaged) void win.loadURL(process.env.GW_RENDERER_URL);
  else void win.loadFile(resources.rendererIndex, SMOKE ? { query: { smoke: '1' } } : undefined);
  win.once('ready-to-show', () => { if (!SMOKE || process.env.GW_SHOW) win?.show(); });
  win.on('close', (e) => {
    if (quitting) return;
    // Closing during a build keeps the job alive: the window goes to the taskbar.
    if (currentSettings().closeToTaskbar && jobs.isRunning()) { e.preventDefault(); win?.minimize(); }
  });
  win.on('restore', () => send({ kind: 'focus' }));
  win.on('focus', () => send({ kind: 'focus' }));
}

function lastSnapshotLabel(id: string): string | undefined {
  if (!lastSnapshot) return undefined;
  const row = store.snapshot(lastSnapshot.snapshotId);
  if (!row) return undefined;
  const snap = JSON.parse(row.data) as { nearby: { id: string; label: string }[] };
  return snap.nearby.find((o) => o.id === id)?.label;
}

// ---- lifecycle ------------------------------------------------------------------------------------
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

app.whenReady().then(async () => {
  if (CAPTURE) { const { runCapture } = await import('./capture'); await runCapture(); return; }
  const root = ensureDir(dataRoot());
  store = new Store(new Db(path.join(root, 'workshop.db')));
  installId = store.getSetting<string>('installId') ?? (() => { const id = crypto.randomBytes(16).toString('hex'); store.setSetting('installId', id); return id; })();
  secrets = new SecretStore(path.join(root, 'secrets.json'));
  settings = new SettingsService(store);
  inspiration = new InspirationImages(path.join(root, 'inspiration'));
  if (process.env.GW_FORCE_FAKE === '1') settings.update({ provider: 'fake' });
  fs.rmSync(path.join(root, 'tmp-audio'), { recursive: true, force: true });
  const interrupted = store.markInterruptedOnStartup();
  if (interrupted.length) store.diag('warn', 'jobs', `${interrupted.length} build(s) were interrupted by a restart; the last verified versions are unchanged.`);
  speech = new SpeechService(() => { const s = currentSettings(); return { sttEngine: s.sttEngine, whisperModel: s.whisperModel, whisperDir: s.whisperDir, ttsVoice: s.ttsVoice, ttsRate: s.ttsRate, ttsEngine: s.ttsEngine, kokoroVoice: s.kokoroVoice, kokoroSpeed: s.kokoroSpeed }; });
  jobs = new JobManager(store, launchConfig);
  jobs.secretFor = (p) => (p === 'fake' ? null : secrets.get(p));
  jobs.onEvent = (projectId, event) => send({ kind: 'job', projectId, event });
  jobs.onChanged = (projectId) => broadcastProject(projectId);
  jobs.onParentNotice = (msg) => addNotice(msg);
  engine = new DialogueEngine({
    store, provider: dialogueProvider, limits: limitsOk,
    moderate: (text) => { const s = currentSettings(); const k = secrets.get('openai'); return s.provider === 'openai' && k ? openaiModerate(k, text) : Promise.resolve(true); },
    submitBuild: (a) => jobs.submit(a), activeJob: (pid) => { const j = store.activeJob(pid); return j ? { stage: j.stage, phrase: store.jobEvents(j.id).at(-1)?.phrase ?? '' } : null; },
    isCurrentPlay: (id) => play.isCurrentInstance(id),
    mode: () => currentSettings().conversationMode,
  });
  registerIpc();
  createWindow();
  speech.warm();
  jobs.resumeQueue();
  if (SMOKE) { const { runSmoke } = await import('./smoke'); void runSmoke({ store, secrets, jobs, engine, play: () => play, win: () => win!, settings, speech, projectView, setCurrent: (id) => { currentProjectId = id; store.setUi('currentProject', id); } }); }
});

app.on('before-quit', () => { quitting = true; jobs?.shutdown(); speech?.stop(); });
app.on('window-all-closed', () => app.quit());
