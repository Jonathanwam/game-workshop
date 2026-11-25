// Canonical path checks used before any read, write, or artifact serving. Windows junctions and
// symlinks are resolved with realpath and rejected when they leave the allowed root.
import fs from 'node:fs';
import path from 'node:path';

export class PathError extends Error {}

function norm(p: string): string {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

export function isInside(root: string, candidate: string): boolean {
  const r = norm(root);
  const c = norm(candidate);
  return c === r || c.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

// Validate a workspace-relative path supplied by an untrusted party (model tools, game requests).
export function cleanRelative(rel: string): string {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 240) throw new PathError('Path is empty or too long');
  if (/[\0<>"|?*]/.test(rel)) throw new PathError('Path has invalid characters');
  const unified = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified) || unified.startsWith('//')) throw new PathError('Absolute paths are not allowed');
  const parts = unified.split('/');
  for (const part of parts) {
    if (part === '..' || part === '') throw new PathError('Path must stay inside the project');
    if (part.includes(':')) throw new PathError('Alternate data streams are not allowed');
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(part)) throw new PathError('Reserved device name');
    if (/[. ]$/.test(part)) throw new PathError('Path parts cannot end with a dot or space');
  }
  return parts.join('/');
}

// Resolve rel under root and make sure the real, canonical location (following junctions and
// symlinks of any existing ancestor) is still inside root.
export function safeResolve(root: string, rel: string, { mustExist = false } = {}): string {
  const clean = cleanRelative(rel);
  const realRoot = fs.realpathSync.native(root);
  const target = path.join(realRoot, ...clean.split('/'));
  // Walk up to the deepest existing ancestor and check its real path.
  let probe = target;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (mustExist && probe !== target) throw new PathError('File does not exist');
  const lst = fs.lstatSync(probe);
  if (lst.isSymbolicLink()) throw new PathError('Links are not allowed in the project');
  const realProbe = fs.realpathSync.native(probe);
  if (!isInside(realRoot, realProbe)) throw new PathError('Path escapes the project');
  return target;
}

export interface WalkEntry { rel: string; abs: string; size: number }

// List regular files under dir (no links), relative paths with forward slashes.
export function walkFiles(dir: string, { maxFiles = 2000 } = {}): WalkEntry[] {
  const out: WalkEntry[] = [];
  if (!fs.existsSync(dir)) return out;
  const realRoot = fs.realpathSync.native(dir);
  const stack: string[] = [''];
  while (stack.length) {
    const rel = stack.pop()!;
    const abs = rel ? path.join(realRoot, rel) : realRoot;
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      const childAbs = path.join(abs, ent.name);
      if (ent.isSymbolicLink()) throw new PathError(`Link found at ${childRel}`);
      if (ent.isDirectory()) { stack.push(childRel); continue; }
      if (!ent.isFile()) continue;
      out.push({ rel: childRel.replace(/\\/g, '/'), abs: childAbs, size: fs.statSync(childAbs).size });
      if (out.length > maxFiles) throw new PathError('Too many files');
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

// Copies regular files; copies are always writable (sources may be read-only versions).
export function copyTree(src: string, dest: string, filter: (rel: string) => boolean = () => true): number {
  let n = 0;
  for (const f of walkFiles(src)) {
    if (!filter(f.rel)) continue;
    const to = path.join(dest, ...f.rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (fs.existsSync(to)) fs.chmodSync(to, 0o666);
    fs.copyFileSync(f.abs, to);
    fs.chmodSync(to, 0o666);
    n++;
  }
  return n;
}

// Make a finished version immutable on disk (read-only attribute on Windows).
export function makeReadOnly(dir: string): void {
  for (const f of walkFiles(dir)) {
    try { fs.chmodSync(f.abs, 0o444); } catch { /* best effort */ }
  }
}
