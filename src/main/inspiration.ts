// Pictures of real games for Game Designer mode's inspiration cards, fetched from English
// Wikipedia (keyless, editorial, stable). The model only names the games; this module finds the
// article, prefers a gameplay screenshot over the cover, and returns a small cached data URL.
// Only en.wikipedia.org and Wikimedia's image hosts are contacted, and no child data is ever sent:
// a request contains only the game title the helper chose.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface InspirationImage { dataUrl: string; page: string; kind: 'screenshot' | 'cover' }

type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; headers: { get(n: string): string | null }; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

const API = 'https://en.wikipedia.org/w/api.php';
const UA = 'GameWorkshop/1.1 (Windows desktop app; shows game pictures for design inspiration)';
const MAX_BYTES = 1_500_000;
const IMAGE_HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
const MISS_TTL_MS = 24 * 3600_000;

// Games that are not for children, even when a model names them: never fetched or shown.
const MATURE = /\b(grand theft auto|gta\b|call of duty|mortal kombat|resident evil|doom\b|five nights at freddy|dead space|the last of us|silent hill|outlast|gears of war|bloodborne|manhunt|postal\b|hitman|far cry|battlefield|left 4 dead|dead by daylight|poppy playtime|amnesia|god of war|red dead|cyberpunk|the witcher|dying light|state of decay|until dawn|layers of fear|mad max|saints row|bully\b|counter-strike|valorant|apex legends|rainbow six|halo\b|elden ring|dark souls|diablo|doki doki)\b/i;

export function isMatureGame(title: string): boolean { return MATURE.test(title); }

const SKIP_FILE = /(logo|icon|cover|box ?art|boxart|wordmark|commons-logo|wikidata|wiki_letter|question_book|edit-clear|ambox|portal|symbol|flag_of|crystal|padlock|text_document|folder_hexagonal|disambig|\.svg$|\.gif$)/i;
const SHOT_FILE = /(screenshot|screen ?shot|gameplay|in-game|ingame|_screen|screen\b)/i;

export class InspirationImages {
  constructor(private cacheDir: string, private fetchImpl: Fetch = fetch as unknown as Fetch) {}

  async image(game: string): Promise<InspirationImage | null> {
    const title = game.trim().slice(0, 80);
    if (!title || isMatureGame(title)) return null;
    const file = path.join(this.cacheDir, `${crypto.createHash('sha1').update(title.toLowerCase()).digest('hex')}.json`);
    try {
      const c = JSON.parse(fs.readFileSync(file, 'utf8')) as { img: InspirationImage | null; ts: number };
      if (c.img || Date.now() - c.ts < MISS_TTL_MS) return c.img;
    } catch { /* not cached */ }
    // One lookup at a time, so a turn with three cards never bursts requests at Wikipedia.
    const run = this.queue.then(() => this.lookup(title));
    this.queue = run.then(() => undefined, () => undefined);
    let img: InspirationImage | null;
    try { img = await run; } catch { return null; } // network trouble or rate limit: try again next time
    try { fs.mkdirSync(this.cacheDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ img, ts: Date.now() })); } catch { /* cache is optional */ }
    return img;
  }

  private queue: Promise<void> = Promise.resolve();

  private async api(params: Record<string, string>): Promise<Record<string, any>> {
    const q = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
    const r = await this.fetchImpl(`${API}?${q}`, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`wikipedia ${r.status}`);
    return (await r.json()) as Record<string, any>;
  }

  private async page(title: string): Promise<Record<string, any> | null> {
    const d = await this.api({ action: 'query', redirects: '1', titles: title, prop: 'description|pageimages|images', piprop: 'thumbnail', pithumbsize: '640', pilicense: 'any', imlimit: '80' });
    const p = d.query?.pages?.[0];
    return p && !p.missing && !p.invalid ? p : null;
  }

  private async lookup(title: string): Promise<InspirationImage | null> {
    const isGame = (p: Record<string, any> | null) => !!p && /\bgame\b|video game|games\b/i.test(String(p.description ?? ''));
    let p = await this.page(title);
    if (!isGame(p)) {
      const s = await this.api({ action: 'query', list: 'search', srsearch: `${title} video game`, srlimit: '1', srnamespace: '0' });
      const hit = s.query?.search?.[0]?.title;
      p = hit ? await this.page(hit) : null;
      if (!isGame(p)) return null;
    }
    if (!p || isMatureGame(String(p.title))) return null;
    const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(p.title).replace(/ /g, '_'))}`;
    const files: string[] = (p.images ?? []).map((i: { title: string }) => i.title).filter((t: string) => /\.(png|jpe?g|webp)$/i.test(t) && !SKIP_FILE.test(t));
    const shot = files.find((t) => SHOT_FILE.test(t));
    if (shot) {
      const d = await this.api({ action: 'query', titles: shot, prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: '640' });
      const url = d.query?.pages?.[0]?.imageinfo?.[0]?.thumburl;
      const got = url ? await this.download(url) : null;
      if (got) return { dataUrl: got, page: pageUrl, kind: 'screenshot' };
    }
    const thumb = p.thumbnail?.source;
    const got = thumb ? await this.download(thumb) : null;
    if (got) return { dataUrl: got, page: pageUrl, kind: 'cover' };
    // Nothing else: other files on a game's page are often photos of people or events.
    return null;
  }

  private async download(url: string): Promise<string | null> {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || !IMAGE_HOSTS.has(u.hostname)) return null;
    const r = await this.fetchImpl(u.toString(), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    const type = (r.headers.get('content-type') ?? '').split(';')[0].trim();
    if (r.status === 429 || r.status >= 500) throw new Error(`wikimedia ${r.status}`);
    if (!r.ok || !/^image\/(png|jpeg|webp)$/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  }
}
