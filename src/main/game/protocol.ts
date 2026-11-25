// Serving generated games from a dedicated origin (gwgame://<key>/...) on isolated sessions.
// No network, no permissions, strict CSP, canonical path checks on every request.
import { protocol, session, type Session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { safeResolve } from '../../shared/fsSafety';

export const GAME_SCHEME = 'gwgame';

export function registerGameScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: GAME_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: false } },
  ]);
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.ktx2': 'image/ktx2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain',
};

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "media-src 'self' data: blob:", "connect-src 'self' data: blob:", "worker-src 'self' blob:", "font-src 'self' data:",
  "base-uri 'none'", "form-action 'none'", "frame-src 'none'", "object-src 'none'",
].join('; ');

// key -> served directory. Keys are random per serving, so a game cannot guess another origin.
const served = new Map<string, { dir: string; missing: string[] }>();

export function serveDir(key: string, dir: string): void { served.set(key.toLowerCase(), { dir, missing: [] }); }
export function unserve(key: string): void { served.delete(key.toLowerCase()); }
export function missingAssets(key: string): string[] { return served.get(key.toLowerCase())?.missing ?? []; }

const configured = new WeakSet<Session>();

export function gameSession(partition: string): Session {
  const ses = session.fromPartition(partition, { cache: false });
  if (configured.has(ses)) return ses;
  configured.add(ses);
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  // Block every network scheme; only gwgame:, data: and blob: remain.
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*', 'file://*/*'] }, (_d, cb) => cb({ cancel: true }));
  ses.on('will-download', (e) => e.preventDefault());
  ses.protocol.handle(GAME_SCHEME, async (req) => {
    try {
      const url = new URL(req.url);
      const entry = served.get(url.hostname.toLowerCase());
      if (!entry) return new Response('not found', { status: 404 });
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      let file: string;
      try {
        file = safeResolve(entry.dir, rel, { mustExist: true });
      } catch {
        if (entry.missing.length < 20) entry.missing.push(rel);
        return new Response('not found', { status: 404 });
      }
      if (!fs.statSync(file).isFile()) return new Response('not found', { status: 404 });
      const body = await fs.promises.readFile(file);
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
          'content-security-policy': CSP,
          'x-content-type-options': 'nosniff',
          'cross-origin-opener-policy': 'same-origin',
          'cache-control': 'no-store',
        },
      });
    } catch {
      return new Response('error', { status: 500 });
    }
  });
  return ses;
}
