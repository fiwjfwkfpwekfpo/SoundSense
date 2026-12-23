import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerLyrics } from '../../../../src/core/lyrics/lyrics';
import { createExtensions } from '../../../../src/core/runtime';
import type { Track } from '../../../../src/core/types';

const KEY = 'ss_lyrics_cache_v3';
const track = (id: string) => ({ id, title: `Song ${id}`, artist: { id: 'a', name: 'Artist' }, duration: 100, sources: [{ kind: 'spotify', externalId: id }] }) as unknown as Track;
function setup(found: (url: string) => boolean = () => false) {
  const values = new Map<string, string>(), writes = vi.fn(), requests: string[] = [];
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem(key: string, value: string) { if (key === KEY) writes(); values.set(key, value); } };
  const http = { async text(url: string) {
    requests.push(url);
    if (url.startsWith('https://lrclib.net/api/get')) {
      if (!found(url)) throw Object.assign(new Error('none'), { status: 404 });
      return JSON.stringify({ trackName: new URL(url).searchParams.get('track_name'), artistName: 'Artist', duration: 100, syncedLyrics: '[00:01.00]line' });
    }
    return url.startsWith('https://lrclib.net') ? '[]' : '{}';
  } };
  const start = () => { const extensions = createExtensions(); return { extensions, lyrics: registerLyrics(extensions, { getTrack: track }, http, undefined, undefined, storage) }; };
  return { start, writes, requests, saved: () => JSON.parse(values.get(KEY) ?? '{}') as Record<string, { v: unknown }> };
}
describe('lyrics kept across restarts', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('writes the answers of all providers once', async () => {
    const { start, writes, saved } = setup(), { extensions } = start();
    expect(await extensions.lyrics.find('1')).toBeNull(); await vi.advanceTimersByTimeAsync(5000);
    expect(Object.keys(saved()).sort()).toEqual(['deezer:1', 'genius:1', 'lrclib:1', 'ytmusic:1']); expect(writes).toHaveBeenCalledTimes(1);
  });
  it('saves waiting answers on flush and does not ask the same services after a restart', async () => {
    const { start, writes, requests } = setup(), { extensions, lyrics } = start();
    await extensions.lyrics.find('1'); lyrics.flush(); expect(writes).toHaveBeenCalledTimes(1); lyrics.flush(); expect(writes).toHaveBeenCalledTimes(1);
    requests.length = 0; await start().extensions.lyrics.find('1');
    expect(requests.filter(url => !url.includes('musixmatch'))).toEqual([]);
  });
  it('keeps a text when many tracks without lyrics follow', async () => {
    const { start, saved } = setup(url => url.includes('Song+text')), { extensions, lyrics } = start();
    expect((await extensions.lyrics.find('text'))?.synced).toBe(true);
    for (let index = 0; index < 200; index++) await extensions.lyrics.find(String(index));
    lyrics.flush(); expect(saved()['lrclib:text']?.v).toBeTruthy(); expect(Object.values(saved()).filter(entry => !entry.v)).toHaveLength(600);
  });
  it('does not bring cleared lyrics back with a delayed write', async () => {
    const { start, saved } = setup(), { extensions, lyrics } = start();
    await extensions.lyrics.find('1'); lyrics.clear(); await vi.advanceTimersByTimeAsync(5000); expect(saved()).toEqual({});
  });
});
