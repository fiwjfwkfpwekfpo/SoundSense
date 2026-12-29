import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLibrary, LIBRARY_STORAGE_KEY } from '../../../../src/core/library/library';
import { createOffline, type OfflinePort } from '../../../../src/core/library/offline';
import { createSettings } from '../../../../src/core/settings/settings';
import { catalogueTrack } from '../../../../src/core/providers/music-service';
import { bindCoreEvents, createExtensions } from '../../../../src/core/runtime';
import type { AppApi } from '../../../../src/core/api';

const song = (index: number) => catalogueTrack('sc', { id: String(index), title: `Track ${index}`, artist: 'Artist', duration: 180, artwork: `https://art.test/${index}.jpg` });
function memory() { const values = new Map<string, string>(), writes: string[] = []; return { writes, getItem: (key: string) => values.get(key) ?? null, setItem(key: string, value: string) { writes.push(key); values.set(key, value); } }; }
describe('library work on repeated results', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('neither rewrites nor announces the library when search brings known tracks', async () => {
    const storage = memory(), first = createLibrary(storage); first.addTracks([song(1), song(2)]); first.setLiked('sc-1', true); first.flush();
    // The same comparison must hold for tracks read back from disk.
    const library = createLibrary(storage), changed = vi.fn(); library.subscribe(changed); storage.writes.length = 0;
    const before = library.getSnapshot(); library.addTracks([song(1), song(2)]); library.setDownloaded('sc-1', false); await vi.advanceTimersByTimeAsync(5000);
    expect(library.getSnapshot()).toBe(before); expect(changed).not.toHaveBeenCalled(); expect(storage.writes).toEqual([]);
    library.addTracks([{ ...song(1), title: 'Renamed' }, song(3)]); await vi.advanceTimersByTimeAsync(5000);
    expect(changed).toHaveBeenCalledTimes(1); expect(storage.writes).toContain(LIBRARY_STORAGE_KEY);
    expect(library.getTrack('sc-1')).toMatchObject({ title: 'Renamed', liked: true }); expect(library.getTrack('sc-3')).toBeDefined();
  });
  it('does not walk the tracks when only the history changed', () => {
    const library = createLibrary(), extensions = createExtensions(); library.addTracks([song(1), song(2)]); library.setLiked('sc-1', true);
    const setPreferred = vi.fn(async () => {}), idle = async () => {};
    const port: OfflinePort = { configure: idle, download: idle, remove: idle, clear: idle, setPreferred, getSnapshot: async () => ({ entries: [], bytes: 0, limit: 1 }), subscribe: () => () => {} };
    const offline = createOffline(library, createSettings({}), port, async () => ''), silent = { getSnapshot: () => ({}), subscribe: () => () => {} };
    const unbind = bindCoreEvents({ library, player: silent, settings: silent, imports: { getSnapshot: () => null, subscribe: () => () => {} } } as unknown as AppApi, extensions);
    const tracks = library.getSnapshot().tracks as unknown as unknown[], filter = vi.spyOn(tracks, 'filter'), map = vi.spyOn(tracks, 'map'), history = vi.fn(), liked = vi.fn();
    extensions.events.on('history:change', history); extensions.events.on('library:like', liked);
    library.recordPlay('sc-2'); expect(history).toHaveBeenCalledTimes(1); expect(filter).not.toHaveBeenCalled(); expect(map).not.toHaveBeenCalled();
    library.setLiked('sc-2', true); expect(liked).toHaveBeenCalledTimes(1); expect(setPreferred).toHaveBeenLastCalledWith({ ids: ['sc-1', 'sc-2'] });
    unbind(); offline.dispose();
  });
  it('forgets only tracks that merely passed by', () => {
    const library = createLibrary(), old = Date.now() - 30 * 86_400_000, make = (id: string, extra = {}) => ({ ...catalogueTrack('sc', { id, title: id, artist: 'A', duration: 100 }), addedAt: old, ...extra });
    library.addTracks([make('seen'), make('liked'), make('listed'), make('played'), make('queued'), make('offline', { downloaded: true }), make('recent', { addedAt: Date.now() }), make('swapped')]);
    library.setLiked('sc-liked', true); library.addToPlaylist(library.createPlaylist('P'), 'sc-listed'); library.recordPlay('sc-played'); library.replaceTrack!('sc-swapped', make('other'));
    expect(library.prune!(['sc-queued'])).toBe(1); expect(library.getTrack('sc-seen')).toBeUndefined(); expect(library.getSnapshot().tracks).toHaveLength(7); expect(library.prune!(['sc-queued'])).toBe(0); library.dispose();
  });
});
