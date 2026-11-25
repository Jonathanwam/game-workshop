// In-app play: the game runs in its own sandboxed WebContentsView beside the workshop sidebar.
import { WebContentsView, type BrowserWindow } from 'electron';
import crypto from 'node:crypto';
import path from 'node:path';
import { GameInstance } from './instance';
import { gameSession, serveDir, unserve, GAME_SCHEME } from './protocol';
import { GameState, GameplaySnapshot, SceneObject, type GameEvent, type PlayStats } from '../../shared/contracts';
import { boundEvents, rankObjects } from '../../shared/context';
import type { Store, VersionRow } from '../store';
import { resources } from '../resources';

export interface PlayStatus { playing: boolean; paused: boolean; versionId?: string; versionNumber?: number; levelId?: string; playInstanceId?: string; levels?: { id: string; name: string }[] }

export class PlayController {
  private view: WebContentsView | null = null;
  private inst: GameInstance | null = null;
  private key: string | null = null;
  private version: VersionRow | null = null;
  private paused = false;
  private bounds = { x: 0, y: 0, width: 800, height: 600 };
  private lastLevel: string | undefined;
  private stats: (PlayStats & { started: number }) | null = null;
  onStatus: ((s: PlayStatus) => void) | null = null;
  onGameEvent: ((e: GameEvent) => void) | null = null;
  onPicked: ((id: string | null) => void) | null = null;
  onCrash: ((msg: string) => void) | null = null;

  constructor(private win: BrowserWindow, private store: Store) {}

  status(): PlayStatus {
    return { playing: !!this.inst, paused: this.paused, versionId: this.version?.id, versionNumber: this.version?.number, levelId: this.lastLevel, playInstanceId: this.inst?.id, levels: this.inst?.readyInfo?.levels };
  }

  setBounds(b: { x: number; y: number; width: number; height: number }): void {
    const z = this.win.webContents.getZoomFactor();
    this.bounds = { x: Math.round(b.x * z), y: Math.round(b.y * z), width: Math.max(10, Math.round(b.width * z)), height: Math.max(10, Math.round(b.height * z)) };
    this.view?.setBounds(this.bounds);
  }

  async open(versionId: string, opts: { checkpointId?: string; levelId?: string } = {}): Promise<{ ok: boolean; restored: 'checkpoint' | 'level-start' | 'fresh'; message?: string }> {
    await this.close();
    const v = this.store.version(versionId);
    if (!v) return { ok: false, restored: 'fresh', message: 'That version does not exist' };
    this.version = v;
    this.key = `play-${crypto.randomBytes(6).toString('hex')}`;
    serveDir(this.key, path.join(v.dir, 'dist'));
    const view = new WebContentsView({
      webPreferences: {
        session: gameSession('gw-play'), sandbox: true, contextIsolation: true, nodeIntegration: false, preload: resources.preloadGame,
        spellcheck: false, devTools: !process.env.GW_PACKAGED, backgroundThrottling: true, navigateOnDragDrop: false,
      },
    });
    view.setBackgroundColor('#1b2033');
    this.view = view;
    const inst = new GameInstance(view.webContents, { projectId: v.project_id, versionId: v.id, servedKey: this.key, purpose: 'play' });
    this.inst = inst;
    this.stats = { started: Date.now(), versionNumber: v.number, seconds: 0, levelsPlayed: [], levelsCleared: [], hurt: 0, defeats: 0, pickups: 0, jumpsBlocked: [] };
    inst.onEvent = (e) => { this.track(e); if (e.type === 'level_start' || e.type === 'level_clear') void this.refreshLevel(); this.onGameEvent?.(e); };
    inst.onPicked = (id) => this.onPicked?.(id);
    inst.onFatal = (msg) => this.onCrash?.(msg);
    this.win.contentView.addChildView(view);
    view.setBounds(this.bounds);
    void view.webContents.loadURL(inst.url(`${GAME_SCHEME}://${this.key}/index.html`)).catch(() => undefined);
    try {
      await withTimeout(inst.ready, 20000);
    } catch (e) {
      await this.close();
      return { ok: false, restored: 'fresh', message: (e as Error).message };
    }
    let restored: 'checkpoint' | 'level-start' | 'fresh' = 'fresh';
    if (opts.checkpointId) {
      const cp = this.store.checkpoint(opts.checkpointId);
      const schemaOk = cp && cp.schema === inst.readyInfo!.checkpointSchema;
      if (cp && schemaOk) {
        const ok = await inst.request<boolean>('restoreCheckpoint', { checkpoint: JSON.parse(cp.data) }).catch(() => false);
        restored = ok ? 'checkpoint' : 'fresh';
      }
      const level = opts.levelId ?? cp?.level_id;
      if (restored !== 'checkpoint' && level && inst.readyInfo!.levels.some((l) => l.id === level)) {
        await inst.request('loadLevel', { levelId: level }).catch(() => undefined);
        restored = 'level-start';
      }
    }
    this.paused = false;
    await this.refreshLevel();
    view.webContents.focus();
    this.emit();
    return { ok: true, restored };
  }

  private async refreshLevel(): Promise<void> {
    if (!this.inst) return;
    try { const st = GameState.parse(await this.inst.request('getState', undefined, 2000)); this.lastLevel = st.levelId; } catch { /* ignore */ }
    this.emit();
  }

  private track(e: GameEvent): void {
    const s = this.stats;
    if (!s) return;
    const add = (arr: string[], v: string | undefined) => { if (v && !arr.includes(v) && arr.length < 8) arr.push(v); };
    if (e.type === 'level_start') add(s.levelsPlayed, e.label);
    if (e.type === 'level_clear') add(s.levelsCleared, e.label);
    if (e.type === 'hurt') s.hurt++;
    if (e.type === 'defeat') s.defeats++;
    if (e.type === 'pickup') s.pickups++;
    if (e.type === 'jump_blocked') add(s.jumpsBlocked, e.label);
  }

  // Summary of this play session (for the after-play chat). Excludes paused talk time roughly.
  sessionStats(): PlayStats | null {
    if (!this.stats) return null;
    const { started, ...rest } = this.stats;
    return { ...rest, seconds: Math.round((Date.now() - started) / 1000) };
  }

  private emit(): void { this.onStatus?.(this.status()); }

  focus(): void { this.view?.webContents.focus(); }

  // First tap on Tap to talk during play: pause simulation and input, then capture an immutable
  // snapshot bound to this build, level, and play instance.
  async pauseAndCapture(): Promise<GameplaySnapshot | null> {
    if (!this.inst || !this.version) return null;
    const inst = this.inst;
    await inst.request('pause');
    this.paused = true;
    this.emit();
    const raw = await inst.request<{ state: unknown; objects: unknown[]; events: GameEvent[]; checkpoint: unknown }>('captureContext');
    const state = GameState.parse(raw.state);
    const objects = (Array.isArray(raw.objects) ? raw.objects : []).map((o) => SceneObject.safeParse(o)).filter((r) => r.success).map((r) => r.data!);
    const events = boundEvents(Array.isArray(raw.events) ? raw.events : []);
    const nowT = events.length ? Math.max(...events.map((e) => e.t)) : 0;
    const { ranked, strongMatchId } = rankObjects(objects, { x: state.player.x, z: state.player.z, yaw: state.player.yaw }, events, nowT);
    const checkpointId = this.store.saveCheckpoint(this.version.project_id, this.version.id, state.levelId, inst.readyInfo!.checkpointSchema, raw.checkpoint);
    const snap: GameplaySnapshot = GameplaySnapshot.parse({
      snapshotId: `snap_${crypto.randomUUID().slice(0, 12)}`,
      projectId: this.version.project_id, buildId: this.version.id, versionNumber: this.version.number, playInstanceId: inst.id,
      levelId: state.levelId, checkpointRef: checkpointId,
      player: { position: [r2(state.player.x), r2(state.player.y), r2(state.player.z)], facingDegrees: Math.round((state.player.yaw * 180) / Math.PI) },
      nearby: ranked, events, strongMatchId, capturedAt: Date.now(),
    });
    this.store.saveSnapshot({ id: snap.snapshotId, projectId: snap.projectId, versionId: snap.buildId, playInstanceId: inst.id, data: snap, checkpointId });
    this.lastLevel = state.levelId;
    return snap;
  }

  async highlight(objectId: string | null): Promise<void> {
    if (!this.inst) return;
    await this.inst.request('highlight', { objectId }).catch(() => undefined);
  }

  async setPickMode(on: boolean): Promise<void> {
    if (!this.inst) return;
    await this.inst.request('setPickMode', { on }).catch(() => undefined);
  }

  // Keep playing: resume the frozen instance.
  async resume(): Promise<void> {
    if (!this.inst) return;
    await this.inst.request('setPickMode', { on: false }).catch(() => undefined);
    await this.inst.request('resume').catch(() => undefined);
    this.paused = false;
    this.view?.webContents.focus();
    this.emit();
  }

  // Test/diagnostic access used only by the smoke harness.
  debugRequest<T = unknown>(method: Parameters<GameInstance['request']>[0], params?: unknown): Promise<T> {
    if (!this.inst) return Promise.reject(new Error('not playing'));
    return this.inst.request<T>(method, params);
  }
  debugWebContents(): Electron.WebContents | null { return this.view?.webContents ?? null; }

  isCurrentInstance(playInstanceId: string): boolean { return this.inst?.id === playInstanceId; }

  async close(): Promise<PlayStats | null> {
    const stats = this.sessionStats();
    this.stats = null;
    if (this.inst) { this.store.markSnapshotsStale(this.inst.id); this.inst.dispose(); }
    if (this.view) {
      try { this.win.contentView.removeChildView(this.view); } catch { /* ignore */ }
      try { this.view.webContents.close(); } catch { /* ignore */ }
    }
    if (this.key) unserve(this.key);
    this.view = null; this.inst = null; this.key = null; this.version = null; this.paused = false;
    this.emit();
    return stats;
  }
}

const r2 = (n: number) => Math.round(n * 100) / 100;
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('The game took too long to start')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
