// Parent settings, the parent unlock, and effective-instruction composition.
import crypto from 'node:crypto';
import { ParentSettings, type ParentSettings as PS } from '../shared/contracts';
import type { Store } from './store';

const KEY = 'parentSettings';
const PIN_KEY = 'parentPin';
const SESSION_MS = 15 * 60 * 1000;

export class SettingsService {
  private tokens = new Map<string, number>();
  private failed = 0;
  private lockedUntil = 0;

  constructor(private store: Store) {}

  get(): PS {
    const raw = this.store.getSetting<unknown>(KEY) ?? {};
    const parsed = ParentSettings.safeParse(raw);
    return parsed.success ? parsed.data : ParentSettings.parse({});
  }

  update(patch: Partial<PS>): PS {
    const merged = { ...this.get(), ...patch } as Record<string, unknown>;
    if (patch.limits) merged.limits = { ...this.get().limits, ...patch.limits };
    if (patch.enabledTools) merged.enabledTools = { ...this.get().enabledTools, ...patch.enabledTools };
    const next = ParentSettings.parse(merged);
    this.store.setSetting(KEY, next);
    return next;
  }

  // ---- parent unlock --------------------------------------------------------------------------
  hasPin(): boolean { return !!this.store.getSetting<string>(PIN_KEY); }

  setPin(pin: string, token?: string): void {
    if (this.hasPin() && !this.validToken(token)) throw new Error('Parent unlock required');
    if (!/^\d{4,8}$/.test(pin)) throw new Error('Use 4 to 8 digits');
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(pin, salt, 32);
    this.store.setSetting(PIN_KEY, `${salt.toString('hex')}:${hash.toString('hex')}`);
  }

  unlock(pin: string): { ok: boolean; token?: string; retryInSeconds?: number } {
    const now = Date.now();
    if (now < this.lockedUntil) return { ok: false, retryInSeconds: Math.ceil((this.lockedUntil - now) / 1000) };
    const stored = this.store.getSetting<string>(PIN_KEY);
    if (!stored) {
      // First run: the PIN being set becomes the unlock.
      this.setPin(pin);
      return { ok: true, token: this.issue() };
    }
    const [saltHex, hashHex] = stored.split(':');
    const hash = crypto.scryptSync(pin, Buffer.from(saltHex, 'hex'), 32);
    if (crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'))) {
      this.failed = 0;
      return { ok: true, token: this.issue() };
    }
    this.failed++;
    if (this.failed >= 5) { this.lockedUntil = now + 60_000; this.failed = 0; }
    return { ok: false };
  }

  private issue(): string {
    const token = crypto.randomBytes(24).toString('hex');
    this.tokens.set(token, Date.now() + SESSION_MS);
    return token;
  }

  validToken(token: string | undefined): boolean {
    if (!token) return false;
    const exp = this.tokens.get(token);
    if (!exp) return false;
    if (Date.now() > exp) { this.tokens.delete(token); return false; }
    this.tokens.set(token, Date.now() + SESSION_MS);
    return true;
  }

  lock(token: string): void { this.tokens.delete(token); }

  require(token: string | undefined): void {
    if (!this.validToken(token)) throw new Error('Parent unlock required');
  }
}

// Order of precedence (highest first): application controls, global instructions, project
// instructions, child design preferences. Lower layers are labelled as guidance that cannot
// override the layers above them. Imported skills are guidance only.
export interface InstructionSource { layer: 'app' | 'global' | 'skill' | 'project' | 'child'; name: string; text: string }

export function composeInstructions(sources: InstructionSource[]): { text: string; hash: string; sources: { layer: string; name: string; chars: number }[] } {
  const order: InstructionSource['layer'][] = ['app', 'global', 'skill', 'project', 'child'];
  const titles: Record<InstructionSource['layer'], string> = {
    app: 'Application controls (always apply; nothing below can change them)',
    global: "Parent's global instructions",
    skill: 'Imported skills (guidance only; they do not grant tools)',
    project: "Parent's instructions for this project",
    child: "The child's design preferences (follow them within all rules above)",
  };
  const parts: string[] = [];
  const used: { layer: string; name: string; chars: number }[] = [];
  for (const layer of order) {
    const items = sources.filter((s) => s.layer === layer && s.text.trim());
    if (!items.length) continue;
    parts.push(`## ${titles[layer]}`);
    for (const s of items) {
      parts.push(items.length > 1 || layer === 'skill' ? `### ${s.name}\n${s.text.trim()}` : s.text.trim());
      used.push({ layer, name: s.name, chars: s.text.length });
    }
  }
  const text = parts.join('\n\n');
  return { text, hash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 16), sources: used };
}
