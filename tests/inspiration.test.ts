import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InspirationImages, isMatureGame } from '../src/main/inspiration';

type Page = { title: string; description: string; images?: string[]; thumb?: string };

// A tiny fake of the Wikipedia API and image host.
function fakeWiki(pages: Record<string, Page>, opts: { status?: number } = {}) {
  const calls: string[] = [];
  const res = (body: unknown, type = 'application/json', status = 200) => ({
    ok: status === 200, status, headers: { get: (n: string) => (n === 'content-type' ? type : null) },
    json: async () => body, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
  });
  const fetchImpl = async (url: string) => {
    calls.push(url);
    if (opts.status) return res('slow down', 'text/plain', opts.status);
    const u = new URL(url);
    if (u.hostname === 'upload.wikimedia.org') return res(null, 'image/jpeg');
    if (u.hostname !== 'en.wikipedia.org') throw new Error(`unexpected host ${u.hostname}`);
    const q = u.searchParams;
    if (q.get('list') === 'search') {
      const hit = Object.values(pages).find((p) => /video game/.test(p.description) && q.get('srsearch')!.toLowerCase().startsWith(p.title.split(' (')[0].toLowerCase()));
      return res({ query: { search: hit ? [{ title: hit.title }] : [] } });
    }
    if (q.get('prop') === 'imageinfo') return res({ query: { pages: [{ imageinfo: [{ thumburl: `https://upload.wikimedia.org/thumb/${encodeURIComponent(q.get('titles')!)}.jpg` }] }] } });
    const p = pages[q.get('titles')!];
    if (!p) return res({ query: { pages: [{ missing: true }] } });
    return res({ query: { pages: [{ title: p.title, description: p.description, images: (p.images ?? []).map((t) => ({ title: t })), thumbnail: p.thumb ? { source: p.thumb } : undefined }] } });
  };
  return { fetchImpl, calls };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gw-insp-'));

describe('inspiration pictures (Wikipedia)', () => {
  it('prefers a gameplay screenshot over the cover, and caches the result', async () => {
    const w = fakeWiki({ 'Lane Runner': { title: 'Lane Runner', description: '2012 video game', images: ['File:Lane Runner logo.svg', 'File:Lane Runner cover.jpg', 'File:Lane Runner gameplay screenshot.png'], thumb: 'https://upload.wikimedia.org/cover.jpg' } });
    const ii = new InspirationImages(tmp(), w.fetchImpl as never);
    const r = await ii.image('Lane Runner');
    expect(r?.kind).toBe('screenshot');
    expect(r?.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(w.calls.some((c) => c.includes('gameplay%20screenshot'))).toBe(true);
    const n = w.calls.length;
    await ii.image('lane runner');
    expect(w.calls.length).toBe(n);
  });

  it('finds the game article through search when the title is not a game page', async () => {
    const w = fakeWiki({ Hopper: { title: 'Hopper', description: 'Wikimedia disambiguation page' }, 'Hopper (video game)': { title: 'Hopper (video game)', description: '2014 video game', thumb: 'https://upload.wikimedia.org/h.jpg' } });
    const r = await new InspirationImages(tmp(), w.fetchImpl as never).image('Hopper');
    expect(r?.kind).toBe('cover');
    expect(r?.page).toContain('Hopper_(video_game)');
  });

  it('never looks up mature games', async () => {
    expect(isMatureGame('Grand Theft Auto V')).toBe(true);
    expect(isMatureGame('Five Nights at Freddy\'s')).toBe(true);
    expect(isMatureGame('Crossy Road')).toBe(false);
    const w = fakeWiki({});
    expect(await new InspirationImages(tmp(), w.fetchImpl as never).image('Call of Duty')).toBeNull();
    expect(w.calls.length).toBe(0);
  });

  it('does not remember a rate limit as "no picture"', async () => {
    const dir = tmp();
    expect(await new InspirationImages(dir, fakeWiki({}, { status: 429 }).fetchImpl as never).image('Lane Runner')).toBeNull();
    const ok = fakeWiki({ 'Lane Runner': { title: 'Lane Runner', description: 'video game', thumb: 'https://upload.wikimedia.org/c.jpg' } });
    expect(await new InspirationImages(dir, ok.fetchImpl as never).image('Lane Runner')).not.toBeNull();
  });

  it('never falls back to other files on the page (they can be photos of people)', async () => {
    const w = fakeWiki({ Blocky: { title: 'Blocky', description: '2011 video game', images: ['File:Developer at a convention 2016.jpg', 'File:Blocky crowd photo.jpg'] } });
    expect(await new InspirationImages(tmp(), w.fetchImpl as never).image('Blocky')).toBeNull();
    expect(w.calls.some((c) => c.includes('convention'))).toBe(false);
  });

  it('only downloads pictures from Wikimedia image hosts', async () => {
    const w = fakeWiki({ Sneaky: { title: 'Sneaky', description: 'video game', thumb: 'https://example.com/x.jpg' } });
    expect(await new InspirationImages(tmp(), w.fetchImpl as never).image('Sneaky')).toBeNull();
    expect(w.calls.some((c) => c.includes('example.com'))).toBe(false);
  });
});
