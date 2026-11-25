// A running game (play view or verification window) and its typed request channel.
import { ipcMain, type WebContents } from 'electron';
import crypto from 'node:crypto';
import { GameToHost, GAME_PROTOCOL_VERSION, type GameEvent, type HostRequestMethod } from '../../shared/contracts';

export interface ReadyInfo { levels: { id: string; name: string }[]; checkpointSchema: number; probes: string[]; readyMs: number }

const instancesByWc = new Map<number, GameInstance>();
let routed = false;

function ensureRouting(): void {
  if (routed) return;
  routed = true;
  ipcMain.on('gw:from-game', (e, raw) => {
    const inst = instancesByWc.get(e.sender.id);
    if (!inst || e.senderFrame !== e.sender.mainFrame) return; // only the registered game's top frame
    const parsed = GameToHost.safeParse(raw);
    if (!parsed.success) { inst.protocolErrors++; return; }
    if (parsed.data.instanceToken !== inst.token) { inst.protocolErrors++; return; }
    inst.handle(parsed.data);
  });
}

export class GameInstance {
  readonly id = `play_${crypto.randomUUID().slice(0, 12)}`;
  readonly token = crypto.randomBytes(12).toString('hex');
  readonly startedAt = Date.now();
  ready: Promise<ReadyInfo>;
  readyInfo: ReadyInfo | null = null;
  fatal: string[] = [];
  consoleErrors: string[] = [];
  events: GameEvent[] = [];
  protocolErrors = 0;
  closed = false;
  onEvent: ((e: GameEvent) => void) | null = null;
  onPicked: ((id: string | null) => void) | null = null;
  onFatal: ((msg: string) => void) | null = null;
  private reqSeq = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private resolveReady!: (r: ReadyInfo) => void;
  private rejectReady!: (e: Error) => void;

  constructor(readonly wc: WebContents, readonly meta: { projectId: string; versionId: string; servedKey: string; purpose: 'play' | 'verify' }) {
    ensureRouting();
    instancesByWc.set(wc.id, this);
    this.ready = new Promise((res, rej) => { this.resolveReady = res; this.rejectReady = rej; });
    this.ready.catch(() => undefined);
    wc.on('console-message', (...args: unknown[]) => {
      // Electron 45: (event) with details; older: (event, level, message).
      const first = args[0] as { level?: string | number; message?: string };
      const level = typeof args[1] === 'number' ? args[1] : first?.level;
      const message = typeof args[2] === 'string' ? args[2] : first?.message;
      if ((level === 3 || level === 'error') && message && this.consoleErrors.length < 20) this.consoleErrors.push(String(message).slice(0, 300));
    });
    wc.on('render-process-gone', (_e, details) => this.fail(`Game process ended (${details.reason})`));
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain) this.fail(`Game failed to load: ${desc} (${code}) ${url}`); });
    // Navigation and pop-ups are never allowed from a game.
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-redirect', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', (e) => e.preventDefault());
  }

  url(base: string): string { return `${base}?i=${this.token}`; }

  private fail(msg: string): void {
    if (this.fatal.length < 10) this.fatal.push(msg);
    this.rejectReady(new Error(msg));
    this.onFatal?.(msg);
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(msg)); }
    this.pending.clear();
  }

  handle(msg: GameToHost): void {
    switch (msg.kind) {
      case 'hello':
        if (msg.protocol !== GAME_PROTOCOL_VERSION) this.fail(`Unsupported game protocol ${msg.protocol}`);
        break;
      case 'ready':
        if (msg.protocol !== GAME_PROTOCOL_VERSION) { this.fail(`Unsupported game protocol ${msg.protocol}`); break; }
        this.readyInfo = { levels: msg.levels, checkpointSchema: msg.checkpointSchema, probes: msg.probes, readyMs: Date.now() - this.startedAt };
        this.resolveReady(this.readyInfo);
        break;
      case 'event':
        this.events.push(msg.event);
        if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
        this.onEvent?.(msg.event);
        break;
      case 'fatal':
        this.fail(`Game error: ${msg.message}`);
        break;
      case 'response': {
        const p = this.pending.get(msg.reqId);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.reqId);
        if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error || 'request failed'));
        break;
      }
      case 'picked':
        this.onPicked?.(msg.objectId);
        break;
    }
  }

  request<T = unknown>(method: HostRequestMethod | 'snapshot', params?: unknown, timeoutMs = 5000): Promise<T> {
    if (this.closed || this.wc.isDestroyed()) return Promise.reject(new Error('Game is closed'));
    const reqId = this.reqSeq++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(reqId); reject(new Error(`Game did not answer ${method} in time`)); }, timeoutMs);
      this.pending.set(reqId, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.wc.send('gw:to-game', { kind: 'request', reqId, method, params });
    });
  }

  dispose(): void {
    this.closed = true;
    instancesByWc.delete(this.wc.id);
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('Game closed')); }
    this.pending.clear();
  }
}
