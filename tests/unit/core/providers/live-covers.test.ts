import { expect, it, vi } from 'vitest';
import { createLiveCovers } from '../../../../src/core/providers/covers/live-covers';
import type { Track } from '../../../../src/core/types';

const track = { id: 'sc-1', title: 'Song', artist: { id: 'a', name: 'Artist' }, duration: 200, artwork: { seed: 1 } } as unknown as Track;
const jwt = (days: number) => `eyJhbGciOiJFUzI1NiJ9.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + days * 86_400, pad: 'x'.repeat(20) })).replace(/=/g, '')}.${'s'.repeat(30)}`;
const refused = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
function setup(options: { token?: string; accepts?: (token: string) => boolean; items?: object[] } = {}) {
  const saved = new Map<string, string>(options.token ? [['ss_apple_web_token_v1', options.token]] : []), fresh = jwt(90); let online = true;
  const text = vi.fn(async (url: string, signal?: AbortSignal, init?: { headers?: Record<string, string> }) => {
    signal?.throwIfAborted(); if (!online) throw new Error('network');
    if (url.startsWith('https://itunes.apple.com/')) return JSON.stringify({ results: options.items ?? [{ trackName: 'Song', artistName: 'Artist', collectionId: 7, trackTimeMillis: 201_000 }] });
    if (url === 'https://music.apple.com/us/new') return '<script type="module" src="/assets/index-1.js"></script>';
    if (url.endsWith('/assets/index-1.js')) return `const token="${fresh}"`;
    if (options.accepts && !options.accepts(init!.headers!.Authorization!.slice(7))) throw refused(401);
    return JSON.stringify({ data: [{ attributes: { editorialVideo: { motionDetailSquare: { video: 'https://video/1.m3u8' } } } }] });
  });
  const covers = createLiveCovers({ text }, { storage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value); } } });
  return { covers, text, saved, fresh, asked: (part: string) => text.mock.calls.filter(([url]) => url.includes(part)).length, connect: (value: boolean) => { online = value; } };
}
it('finds the video of the album and remembers it', async () => {
  const { covers, asked } = setup();
  expect(await covers.find(track)).toBe('https://video/1.m3u8'); expect(await covers.find(track)).toBe('https://video/1.m3u8'); expect(asked('itunes')).toBe(1);
});
it('does not take a namesake of another length, and does not look for it twice', async () => {
  const { covers, asked } = setup({ items: [{ trackName: 'Song', artistName: 'Artist', collectionId: 7, trackTimeMillis: 260_000 }] });
  expect(await covers.find(track)).toBeUndefined(); await covers.find(track); expect(asked('itunes')).toBe(1);
});
it('looks again after a lost connection', async () => {
  const { covers, connect } = setup(); connect(false); expect(await covers.find(track)).toBeUndefined();
  connect(true); expect(await covers.find(track)).toBe('https://video/1.m3u8');
});
it('looks again when the first request was given up', async () => {
  const { covers } = setup(), controller = new AbortController(), first = covers.find(track, controller.signal); controller.abort();
  expect(await first).toBeUndefined(); expect(await covers.find(track)).toBe('https://video/1.m3u8');
});
it('keeps a token while it is good and replaces one that is refused or about to expire', async () => {
  const good = jwt(30), kept = setup({ token: good }); await kept.covers.find(track); expect(kept.asked('/us/new')).toBe(0);
  const old = setup({ token: jwt(.5) }); await old.covers.find(track); expect(old.saved.get('ss_apple_web_token_v1')).toBe(old.fresh);
  const revoked = setup({ token: good, accepts: token => token !== good }); expect(await revoked.covers.find(track)).toBe('https://video/1.m3u8'); expect(revoked.saved.get('ss_apple_web_token_v1')).toBe(revoked.fresh);
});
it('leaves covers of local files alone', async () => {
  const { covers, text } = setup(); expect(await covers.find({ ...track, artwork: { url: 'blob:1' } } as Track)).toBeUndefined(); expect(text).not.toHaveBeenCalled();
});
