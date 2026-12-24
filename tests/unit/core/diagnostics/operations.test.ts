import { describe, expect, it, vi } from 'vitest';
import { traceHttp } from '../../../../src/core/diagnostics/http-trace';
import { createLibrary } from '../../../../src/core/library/library';
import { registerLyrics } from '../../../../src/core/lyrics/lyrics';
import { createPlayer } from '../../../../src/core/playback/player';
import { createStreamLinks } from '../../../../src/core/playback/stream-links';
import { catalogueTrack } from '../../../../src/core/providers/music-service';
import type { SourceProvider } from '../../../../src/core/registries';
import { createExtensions } from '../../../../src/core/runtime';
import { HttpFailure } from '../../../../src/core/system/http';
import { PlaybackFailure, type AudioEngine } from '../../../../src/core/audio/audio-engine';
import type { SettingsApi } from '../../../../src/core/api';
import type { SearchResults } from '../../../../src/core/types';
import { createDiagnostics } from '../../../../src/debug/diagnostics';

const song = catalogueTrack('sc', { id: '1', title: 'Song', artist: 'Artist', duration: 100 });
const none: SearchResults = { tracks: [], artists: [], playlists: [] };
const provider = (id: string, extra: Partial<SourceProvider> = {}): SourceProvider => ({ id, titleKey: id, search: async () => none, getTrack: async () => undefined, resolveStream: async () => null, parseLink: () => null, ...extra });
function journal() {
  const diagnostics = createDiagnostics({ version: '1', platform: 'test' });
  const events = (scope: string) => diagnostics.getSnapshot().filter(entry => entry.scope === scope);
  return { diagnostics, events, names: (scope: string) => events(scope).map(entry => `${entry.event}${entry.data.source && entry.event !== 'start' ? `:${entry.data.source}` : ''}`), runs: (scope: string) => new Set(events(scope).map(entry => entry.data.run)).size };
}

describe('search events', () => {
  it('shows what every service answered, including the one that failed', async () => {
    const { diagnostics, events, names, runs } = journal(), { sources } = createExtensions(diagnostics);
    sources.register(provider('sc', { search: async () => ({ ...none, tracks: [song] }) }));
    sources.register(provider('ya', { search: async () => { throw new HttpFailure(502, 'secret body'); } }));
    await sources.search('song', { type: 'tracks', source: 'all' });
    expect(names('search')).toEqual(['start', 'service:sc', 'service.failed:ya', 'done']); expect(runs('search')).toBe(1);
    const [start, found, failed, done] = events('search');
    expect(start!.data).toMatchObject({ query: 'song', type: 'tracks', source: 'all' });
    expect(found!.data).toMatchObject({ tracks: 1, artists: 0, playlists: 0, first: 'Song — Artist' });
    expect(failed).toMatchObject({ level: 'warn', data: { status: 502, message: 'HTTP 502' } }); expect(done!.data.total).toBe(1);
    expect(await diagnostics.export()).not.toContain('secret body');
  });
  it('ends an abandoned search once and says nothing about a finished one', async () => {
    const { diagnostics, names } = journal(), { sources } = createExtensions(diagnostics), finished = new AbortController(), left = new AbortController();
    const dispose = sources.register(provider('sc'));
    await sources.search('a', { type: 'tracks', source: 'all' }, finished.signal); finished.abort();
    expect(names('search')).toEqual(['start', 'service:sc', 'done']); dispose();
    sources.register(provider('sc', { search: (_query, _filters, signal) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('stopped')))) }));
    const pending = sources.search('b', { type: 'tracks', source: 'all' }, left.signal); left.abort(); await expect(pending).rejects.toThrow('Aborted');
    expect(names('search').slice(3)).toEqual(['start', 'cancelled']);
  });
});

function playback(sc: SourceProvider['resolveStream'], stored?: string) {
  const log = journal(), { diagnostics } = log, extensions = createExtensions(diagnostics), library = createLibrary(); library.addTracks([song]);
  extensions.sources.register(provider('sc', { resolveStream: sc }));
  extensions.sources.register(provider('ya', { async resolveStream(_track, _signal, load) { if (load) load.format = { codec: 'mp3', bitrate: 320_000 }; return { uri: 'https://audio.test/get-mp3/0123456789abcdef0123456789abcdef/1.mp3?sign=private', source: { kind: 'ya', externalId: '2' } }; } }));
  const links = createStreamLinks({ stored: async () => stored, online: () => true, diagnostics, async resolve(track, signal, load) {
    const result = await extensions.sources.resolve(track, signal, load);
    if (!result.uri) throw new PlaybackFailure(result.reason ?? 'unavailable', result.message ?? 'No stream');
    return { uri: result.uri, provider: result.source?.kind };
  } });
  const open = vi.fn(async () => {});
  const audio = { async prepare(_slot: string, track: typeof song, _intent: string, load: never) { await links.take(track, undefined, load); await open(); }, start() {}, pause() {}, stop() {}, seek() {}, gain() {}, fadeOut() {}, dispose() {} } as unknown as AudioEngine;
  const settings = { getSnapshot: () => ({ crossfade: 0, normalize: false, waveform: false }), subscribe: () => () => {} } as unknown as SettingsApi;
  const player = createPlayer(library, settings, audio, undefined, diagnostics);
  return { ...log, player, open, dispose() { player.dispose(); library.dispose(); } };
}
describe('load events', () => {
  it('follows a track to the service that could play it', async () => {
    const { player, events, names, runs, diagnostics, dispose } = playback(async () => { throw new PlaybackFailure('protected', 'Only DRM'); });
    player.play([song.id]); await vi.waitFor(() => expect(names('load')).toContain('ready:ya'));
    expect(names('load')).toEqual(['start', 'try:sc', 'failed:sc', 'try:ya', 'ok:ya', 'ready:ya']); expect(runs('load')).toBe(1);
    expect(events('load')[0]!.data).toMatchObject({ track: song.id, title: 'Song', reason: 'play' });
    expect(events('load')[2]).toMatchObject({ level: 'warn', data: { message: 'Only DRM', reason: 'protected' } });
    expect(events('load')[4]!.data).toMatchObject({ from: 'network', codec: 'mp3', bitrate: 320_000 });
    expect(await diagnostics.export()).not.toMatch(/private|get-mp3/); dispose();
  });
  it('names the copy on this device', async () => {
    const { player, events, names, dispose } = playback(async () => null, 'soundsense-cache://sc-1');
    player.play([song.id]); await vi.waitFor(() => expect(names('load')).toContain('ready:cache'));
    expect(names('load')).toEqual(['start', 'ok:cache', 'ready:cache']); expect(events('load')[1]!.data.from).toBe('cache'); dispose();
  });
  it('keeps a retry in the same run and gives up when nothing can play the track', async () => {
    const first = playback(async () => ({ uri: 'https://audio.test/1.mp3', source: song.sources[0]! }));
    first.open.mockRejectedValueOnce(new Error('Audio load timeout'));
    first.player.play([song.id]); await vi.waitFor(() => expect(first.names('load')).toContain('ready:sc'), { timeout: 3000 });
    expect(first.names('load')).toEqual(['start', 'try:sc', 'ok:sc', 'failed:sc', 'retry', 'start', 'try:sc', 'ok:sc', 'ready:sc']); expect(first.runs('load')).toBe(1);
    expect(first.events('load')[5]!.data.reason).toBe('retry'); first.dispose();
    const second = playback(async () => ({ uri: 'https://audio.test/1.mp3', source: song.sources[0]! }));
    second.open.mockRejectedValue(new PlaybackFailure('unsupported', 'Unknown codec'));
    second.player.play([song.id]); await vi.waitFor(() => expect(second.names('load')).toContain('gave-up'));
    expect(second.events('load').at(-1)).toMatchObject({ level: 'error', data: { message: 'Unknown codec' } }); second.dispose();
  });
});

describe('lyrics events', () => {
  it('shows the first look, answers from memory and a wider retry', async () => {
    const { diagnostics, events, names, runs } = journal(), extensions = createExtensions(diagnostics);
    let lrclib = false;
    registerLyrics(extensions, { getTrack: () => song }, { async text(url) {
      if (url.startsWith('https://genius.com')) throw new HttpFailure(503, '');
      if (!url.startsWith('https://lrclib.net')) return '{}';
      const item = { trackName: 'Song', artistName: 'Artist', duration: 101, syncedLyrics: '[00:01.00]First line\n[00:05.00]Second line' };
      if (url.includes('/api/get')) throw new HttpFailure(404, '');
      return JSON.stringify(lrclib ? [item] : []);
    } });
    await extensions.lyrics.find(song.id).catch(() => null);
    expect(events('lyrics')[0]).toMatchObject({ event: 'start', data: { track: song.id, title: 'Song', reason: 'open' } });
    expect(names('lyrics')).toEqual(expect.arrayContaining(['provider:lrclib', 'provider:deezer', 'provider.failed:genius'])); expect(names('lyrics').at(-1)).toBe('none');
    lrclib = true; diagnostics.clear();
    expect((await extensions.lyrics.find(song.id, undefined, { deeper: true }))?.synced).toBe(true);
    await vi.waitFor(() => expect(names('lyrics')).toContain('provider.failed:genius'));
    expect(events('lyrics')[0]!.data.reason).toBe('retry'); expect(runs('lyrics')).toBe(1);
    expect(events('lyrics').find(entry => entry.data.source === 'lrclib')!.data).toMatchObject({ result: 'line', lines: 2, first: 'First line' });
    expect(events('lyrics').find(entry => entry.event === 'chosen')!.data).toMatchObject({ source: 'lrclib', result: 'line' });
    diagnostics.clear(); await extensions.lyrics.find(song.id, undefined, { preload: true });
    expect(events('lyrics')[0]!.data.reason).toBe('preload');
    expect(events('lyrics').find(entry => entry.data.source === 'lrclib')!.data).toMatchObject({ result: 'cached', lines: 2 });
  });
});

describe('request events', () => {
  it('keeps keys, signatures and bodies out of the journal', async () => {
    const { diagnostics, events } = journal(), text = vi.fn(async (url: string) => { if (url.includes('fail')) throw new HttpFailure(403, 'secret-body'); return 'привет'; });
    const http = traceHttp({ text }, diagnostics), options = { method: 'POST' as const, body: 'secret-body', headers: { Authorization: 'OAuth secret-token' } };
    await http.text('https://api.test/bot123456:AAEhBOweik6ad9rQXMENQjcrGbqCr4Kbc/send?sign=secret-query', undefined, options);
    await expect(http.text('https://api.test/fail?client_id=secret-query')).rejects.toThrow('HTTP 403');
    expect(text).toHaveBeenCalledTimes(2); expect(text.mock.calls[0]).toEqual(['https://api.test/bot123456:AAEhBOweik6ad9rQXMENQjcrGbqCr4Kbc/send?sign=secret-query', undefined, options]);
    expect(events('net')[0]!.data).toMatchObject({ method: 'POST', host: 'api.test', path: '/…/send', status: 200, bytes: 12 });
    expect(events('net')[1]).toMatchObject({ level: 'warn', data: { path: '/fail', status: 403, message: 'HTTP 403' } });
    expect(await diagnostics.export()).not.toMatch(/secret|AAEh/);
  });
  it('removes credentials quoted in a service error and signed paths', () => {
    const { diagnostics } = journal();
    diagnostics.record('load', 'failed', { message: 'Bad answer {"access_token":"private"} from https://cdn.test/get-mp3/0123456789abcdef0123456789abcdef/a.mp3?Policy=private', cookie: 'private' });
    expect(JSON.stringify(diagnostics.getSnapshot())).not.toMatch(/private|0123456789abcdef/); diagnostics.clear();
  });
  it('never lets requests push out other events', () => {
    const { diagnostics, events } = journal(); diagnostics.record('load', 'start', { run: '1' });
    for (let index = 0; index < 1000; index++) diagnostics.record('net', 'request', { index });
    expect(events('load')).toHaveLength(1); expect(events('net')).toHaveLength(120); expect(events('net').at(-1)!.data.index).toBe(999); diagnostics.clear();
  });
});
