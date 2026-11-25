// Provider credentials, encrypted with Electron safeStorage (Windows DPAPI, bound to this
// Windows user). Keys never leave the main process except as an in-memory value handed to the
// provider client in the main process or the build worker. They are never written to project
// workspaces, logs, exports, the renderer, the game, or tool subprocess environments.
import { safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

export type SecretName = 'anthropic' | 'openai';

export class SecretStore {
  constructor(private file: string) {}

  available(): boolean { return safeStorage.isEncryptionAvailable(); }

  private readAll(): Record<string, string> {
    if (!fs.existsSync(this.file)) return {};
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return {}; }
  }

  private writeAll(data: Record<string, string>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, this.file);
  }

  set(name: SecretName, value: string): void {
    if (!this.available()) throw new Error('Windows protected storage is not available for this user.');
    const trimmed = value.trim();
    if (!trimmed) { this.clear(name); return; }
    const data = this.readAll();
    data[name] = safeStorage.encryptString(trimmed).toString('base64');
    this.writeAll(data);
  }

  get(name: SecretName): string | null {
    const data = this.readAll();
    if (!data[name]) return null;
    try { return safeStorage.decryptString(Buffer.from(data[name], 'base64')); } catch { return null; }
  }

  has(name: SecretName): boolean { return !!this.readAll()[name]; }

  // A safe description for parent UI: never the key itself.
  describe(name: SecretName): { set: boolean; hint: string } {
    const v = this.get(name);
    if (!v) return { set: false, hint: '' };
    return { set: true, hint: `…${v.slice(-4)}` };
  }

  clear(name: SecretName): void {
    const data = this.readAll();
    delete data[name];
    this.writeAll(data);
  }

  // Round-trip self test for Parent Settings diagnostics.
  selfTest(): boolean {
    if (!this.available()) return false;
    const probe = `gw-${Date.now()}`;
    try { return safeStorage.decryptString(safeStorage.encryptString(probe)) === probe; } catch { return false; }
  }
}

// Strip anything that looks like a credential from text bound for logs or exports.
export function scrubSecrets(text: string, known: (string | null)[] = []): string {
  let out = text;
  for (const k of known) if (k && k.length > 8) out = out.split(k).join('[redacted-key]');
  return out
    .replace(/sk-ant-[A-Za-z0-9_\-]{10,}/g, '[redacted-key]')
    .replace(/sk-(proj-)?[A-Za-z0-9_\-]{16,}/g, '[redacted-key]')
    .replace(/(x-api-key|authorization)\s*[:=]\s*\S+/gi, '$1: [redacted]');
}
