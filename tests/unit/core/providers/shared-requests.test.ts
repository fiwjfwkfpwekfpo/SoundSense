import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSoundCloud } from '../../../../src/core/providers/services/soundcloud';
import { createYouTube } from '../../../../src/core/providers/services/youtube';
import { createYandexLiveCovers } from '../../../../src/core/providers/covers/yandex-live-covers';
import { createArtistProfiles } from '../../../../src/core/library/artists';
import { createLibrary } from '../../../../src/core/library/library';
import { catalogueTrack } from '../../../../src/core/providers/music-service';

const refused = (status = 403) => Object.assign(new Error(`HTTP ${status}`), { status });
afterEach(() => { vi.useRealTimers(); });
describe('SoundCloud key renewal', () => {
  const old = 'A'.repeat(32), fresh = 'B'.repeat(32);
  const record = (url: URL) => JSON.stringify({ id: Number(url.pathname.split('/').at(-1)), title: 'Song', duration: 1000 });
  function setup(answer: (url: URL) => string) {
    const pages = vi.fn(), text = vi.fn(async (input: string) => { const url = new URL(input); if (url.hostname === 'soundcloud.com') { pages(); return `{"clientId":"${fresh}"}`; } return answer(url); });
    return { pages, sc: createSoundCloud({ text }, { getItem: () => old, setItem() {} }) };
  }
  it('looks the key up once for requests refused together', async () => {
    const { sc, pages } = setup(url => { if (url.searchParams.get('client_id') === old) throw refused(401); return record(url); });
    const tracks = await Promise.all([1, 2, 3, 4, 5].map(id => sc.getTrack(String(id))));
    expect(tracks.map(track => track.id)).toEqual(['sc-1', 'sc-2', 'sc-3', 'sc-4', 'sc-5']); expect(pages).toHaveBeenCalledTimes(1);
  });
  it('does not read the site again for a track refused with a fresh key', async () => {
    vi.useFakeTimers();
    const { sc, pages } = setup(url => { if (url.pathname.endsWith('/9')) throw refused(); return record(url); });
    for (let i = 0; i < 4; i++) await expect(sc.getTrack('9')).rejects.toMatchObject({ status: 403 });
    expect(pages).toHaveBeenCalledTimes(1); expect((await sc.getTrack('1')).id).toBe('sc-1');
    vi.advanceTimersByTime(10 * 60_000 + 1); await expect(sc.getTrack('9')).rejects.toMatchObject({ status: 403 }); expect(pages).toHaveBeenCalledTimes(2);
  });
});
it('reads the YouTube home page once for streams resolved together', async () => {
  const requests: string[] = [], bodies: string[] = [];
  const youtube = createYouTube({ async text(url, _signal, options) {
    requests.push(url); await Promise.resolve(); if (url === 'https://www.youtube.com/') return '"VISITOR_DATA":"abc"';
    bodies.push(options!.body!); return JSON.stringify({ streamingData: { adaptiveFormats: [{ url: 'https://r1.googlevideo.com/audio', mimeType: 'audio/mp4', bitrate: 1 }] } });
  } });
  const track = (id: string) => catalogueTrack('ytm', { id, title: id, artist: 'A', duration: 10 });
  const streams = await Promise.all(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].map(id => youtube.music.stream!(track(id))));
  expect(streams.every(stream => stream?.uri === 'https://r1.googlevideo.com/audio')).toBe(true);
  expect(requests.filter(url => url === 'https://www.youtube.com/')).toHaveLength(1); expect(bodies.every(body => body.includes('"visitorData":"abc"'))).toBe(true);
});
it('remembers that a Yandex track has no video, but not a failed request', async () => {
  let fail = true; const request = vi.fn(async () => { if (fail) throw new Error('offline'); return [{}]; });
  const covers = createYandexLiveCovers(request as never), track = catalogueTrack('ya', { id: '1', title: 'Song', artist: 'A', duration: 10 });
  expect(await covers.find(track)).toBeUndefined(); fail = false; expect(await covers.find(track)).toBeUndefined(); expect(request).toHaveBeenCalledTimes(2);
  expect(await covers.find(track)).toBeUndefined(); expect(request).toHaveBeenCalledTimes(2);
});
it('searches for the tracks of an artist page once, retrying only failed searches', async () => {
  const library = createLibrary(), names = ['One', 'Two', 'Three']; let broken = 'Two';
  const searchMusic = vi.fn(async (query: string) => { const title = query.replace('Band ', ''); if (title === broken) throw new Error('timeout'); return title === 'Three' ? [] : [catalogueTrack('ytm', { id: title, title, artist: 'Band', duration: 100 })]; });
  const artists = createArtistProfiles({ library, searchMusic, http: { text: async () => JSON.stringify({ data: names.map(title => ({ title, duration: 100, artist: { name: 'Band' } })) }) } });
  expect((await artists.popular('7')).map(track => track.title)).toEqual(['One']); expect(searchMusic).toHaveBeenCalledTimes(3);
  broken = ''; expect((await artists.popular('7')).map(track => track.title)).toEqual(['One', 'Two']); expect(searchMusic).toHaveBeenCalledTimes(4);
  library.setLiked('ytm-One', true); expect((await artists.popular('7'))[0]?.liked).toBe(true); expect(searchMusic).toHaveBeenCalledTimes(4);
});
