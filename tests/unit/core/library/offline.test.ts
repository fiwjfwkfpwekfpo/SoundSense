import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaybackFailure } from '../../../../src/core/audio/audio-engine';
import { createOffline } from '../../../../src/core/library/offline';
import type { OfflineState, OfflinePort } from '../../../../src/core/library/offline';
import { createLibrary } from '../../../../src/core/library/library';
import { createSettings } from '../../../../src/core/settings/settings';
import { defaultSettings } from '../../../../src/ui/settings/schema';
import { localTrack } from '../../../../src/core/library/local';
import { catalogueTrack } from '../../../../src/core/providers/music-service';
describe('verified offline library', () => {
  it('clears a large downloaded collection with one library update and only reconfigures on cache settings', async () => {
    const library = createLibrary(), tracks = Array.from({ length: 1500 }, (_, index) => ({ ...catalogueTrack('sc', { id: String(index), title: `Track ${index}`, artist: 'Artist', duration: 180 }), downloaded: true })); library.addTracks(tracks);
    const settings = createSettings(defaultSettings), changed = vi.fn(); library.subscribe(changed);
    const port: OfflinePort = { configure: vi.fn(async () => {}), download: vi.fn(async () => {}), remove: vi.fn(async () => {}), clear: vi.fn(async () => {}), getSnapshot: async () => ({ entries: [], bytes: 0, limit: 100 }), subscribe() { return () => {}; } };
    const offline = createOffline(library, settings, port, async () => 'https://audio.test/file'); await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(1); expect(library.getSnapshot().tracks.every(track => !track.downloaded)).toBe(true);
    settings.set('language', 'en'); settings.set('crossfade', 5); expect(port.configure).toHaveBeenCalledTimes(1);
    settings.set('autoCache', false); expect(port.configure).toHaveBeenCalledTimes(2); offline.dispose(); library.dispose();
  });
  it('lists complete remote downloads beside local originals and removes evicted remote tracks', async () => {
    const library = createLibrary(), local = localTrack({ uri: 'content://files/one.mp3', name: 'one.mp3', title: 'Local', artist: 'Test', duration: 5 }, 'Unknown')!;
    const remote = { ...local, id: 'sc-1', downloaded: false, sources: [{ kind: 'sc' as const, externalId: '1' }] }; library.addTracks([local, remote]);
    let receive: (state: OfflineState) => void = () => {};
    const port: OfflinePort = { configure: vi.fn(async () => {}), download: vi.fn(async () => {}), remove: vi.fn(async () => {}), clear: vi.fn(async () => {}), getSnapshot: async () => ({ entries: [], bytes: 0, limit: 100 }), subscribe(listener) { receive = listener; return () => {}; } };
    const offline = createOffline(library, createSettings(defaultSettings), port, async () => 'https://audio.test/file'); await Promise.resolve(); await offline.download(remote);
    expect(library.getTrack(remote.id)?.downloaded).toBe(false);
    receive({ entries: [{ id: remote.id, state: 'partial', progress: .7, bytes: 70 }], bytes: 70, limit: 100 }); expect(library.getTrack(remote.id)?.downloaded).toBe(false);
    receive({ entries: [{ id: remote.id, state: 'complete', progress: 1, bytes: 100 }], bytes: 100, limit: 100 }); expect(library.getTrack(remote.id)?.downloaded).toBe(true);
    receive({ entries: [], bytes: 0, limit: 100 }); expect(library.getTrack(remote.id)?.downloaded).toBe(false); expect(library.getTrack(local.id)?.downloaded).toBe(true);
    expect(port.download).toHaveBeenCalledWith({ id: remote.id, uri: 'https://audio.test/file' }); offline.dispose(); library.dispose();
  });
  describe('downloads that were interrupted', () => {
    const sample = () => { const library = createLibrary(), track = catalogueTrack('sc', { id: '1', title: 'One', artist: 'Artist', duration: 180 }); library.addTracks([track]); return { library, track: library.getTrack(track.id)! }; };
    function fixture(options: { resolve?: () => Promise<string>; values?: Map<string, string> } = {}) {
      vi.useFakeTimers(); const { library, track } = sample(), values = options.values ?? new Map<string, string>();
      let receive: (state: OfflineState) => void = () => {}, online = true, notify: (online: boolean) => void = () => {};
      const port: OfflinePort = { configure: vi.fn(async () => {}), download: vi.fn(async () => {}), remove: vi.fn(async () => {}), clear: vi.fn(async () => {}), getSnapshot: async () => ({ entries: [], bytes: 0, limit: 100 }), subscribe(listener) { receive = listener; return () => {}; } };
      const resolve = vi.fn(options.resolve ?? (async () => 'https://audio.test/file'));
      const offline = createOffline(library, createSettings(defaultSettings), port, resolve, undefined, { storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }, online: { get: () => online, subscribe: listener => { notify = listener; return () => {}; } } });
      const state = (entries: OfflineState['entries']) => receive({ entries, bytes: 0, limit: 100 });
      return { offline, port, track, resolve, values, state, connect(value: boolean) { online = value; notify(value); } };
    }
    afterEach(() => { vi.useRealTimers(); });
    it('takes a fresh link after a failure and stops once the track is complete', async () => {
      const { offline, port, track, state, values } = fixture(); await vi.advanceTimersByTimeAsync(0); await offline.download(track);
      state([{ id: track.id, state: 'downloading', progress: .3, bytes: 3 }]); state([]); await vi.advanceTimersByTimeAsync(31_000); expect(port.download).toHaveBeenCalledTimes(2);
      state([{ id: track.id, state: 'partial', progress: .5, bytes: 5, error: 'network' }]); await vi.advanceTimersByTimeAsync(121_000); expect(port.download).toHaveBeenCalledTimes(3);
      state([{ id: track.id, state: 'complete', manual: true, progress: 1, bytes: 9 }]); await vi.advanceTimersByTimeAsync(7_200_000);
      expect(port.download).toHaveBeenCalledTimes(3); expect(values.get('ss_downloads_v1')).toBe('[]'); offline.dispose();
    });
    it('goes on at once when the connection returns, and after a restart', async () => {
      let fails = true; const resolve = async () => { if (fails) throw new Error('Network request failed'); return 'https://audio.test/file'; }, first = fixture({ resolve });
      await first.offline.download(first.track); expect(first.port.download).not.toHaveBeenCalled(); fails = false;
      first.connect(false); await vi.advanceTimersByTimeAsync(3_600_000); expect(first.port.download).not.toHaveBeenCalled();
      first.connect(true); await vi.advanceTimersByTimeAsync(0); expect(first.port.download).toHaveBeenCalledTimes(1); first.offline.dispose();
      const second = fixture({ values: first.values }); await vi.advanceTimersByTimeAsync(11_000); expect(second.port.download).toHaveBeenCalledTimes(1);
      await second.offline.remove(second.track.id); second.state([]); await vi.advanceTimersByTimeAsync(3_600_000); expect(second.port.download).toHaveBeenCalledTimes(1); second.offline.dispose();
    });
    it('notices a download that broke off before its request was answered', async () => {
      const { offline, port, track, state } = fixture(); await vi.advanceTimersByTimeAsync(0);
      vi.mocked(port.download).mockImplementationOnce(async () => { state([{ id: track.id, state: 'partial', progress: 0, bytes: 0, error: 'network' }]); });
      await offline.download(track); await vi.advanceTimersByTimeAsync(41_000); expect(port.download).toHaveBeenCalledTimes(2);
      state([{ id: track.id, state: 'downloading', progress: .5, bytes: 5 }]); await vi.advanceTimersByTimeAsync(3_600_000); expect(port.download).toHaveBeenCalledTimes(2); offline.dispose();
    });
    it('does not insist on a track that cannot be downloaded', async () => {
      const { offline, track, resolve, values } = fixture({ resolve: async () => { throw new PlaybackFailure('protected', 'DRM'); } });
      await expect(offline.download(track)).rejects.toThrow('DRM'); await vi.advanceTimersByTimeAsync(7_200_000); expect(resolve).toHaveBeenCalledTimes(1); expect(values.get('ss_downloads_v1')).toBe('[]'); offline.dispose();
    });
  });
});
