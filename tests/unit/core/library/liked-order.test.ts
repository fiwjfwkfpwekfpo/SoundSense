import { describe, expect, it, vi } from 'vitest';
import { createLibrary, LIBRARY_META_KEY, LIBRARY_STORAGE_KEY } from '../../../../src/core/library/library';
import type { Track } from '../../../../src/core/types';

const track = (id: string, addedAt: number, extra: Partial<Track> = {}): Track => ({ id, title: id, artist: { id: `a-${id}`, name: 'Artist', artwork: { seed: 1, variant: 'terrain' } }, duration: 100, sources: [{ kind: 'sc', externalId: id }], explicit: false, liked: false, downloaded: false, addedAt, artwork: { seed: 1, variant: 'terrain' }, ...extra } as Track);
const memory = (values: Record<string, unknown> = {}) => { const data = new Map(Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)])); return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, data }; };
const liked = (library: ReturnType<typeof createLibrary>) => library.getSnapshot().playlists.find(playlist => playlist.id === 'liked')!.trackIds;

describe('Liked order', () => {
  it('replacing a track keeps its id, like place, playlists and history', () => {
    const library = createLibrary(memory());
    library.addTracks([track('a', 1), track('b', 2)]);
    library.setLiked('a', true); library.setLiked('b', true);
    const playlist = library.createPlaylist('Mix'); library.addToPlaylist(playlist, 'a'); library.recordPlay('a');
    const likedAt = library.getTrack('a')!.likedAt;
    library.replaceTrack!('a', track('yt-a', 99, { title: 'Other', sources: [{ kind: 'yt', externalId: 'x' }], downloaded: true }));
    const replaced = library.getTrack('a')!;
    expect(replaced).toMatchObject({ id: 'a', title: 'Other', liked: true, likedAt, addedAt: 1, downloaded: false, sources: [{ kind: 'yt', externalId: 'x' }] });
    expect(liked(library)).toEqual(['b', 'a']);
    expect(library.getSnapshot().playlists.find(item => item.id === playlist)!.trackIds).toEqual(['a']);
    expect(library.getSnapshot().history).toEqual(['a']);
    expect(library.getTrack('yt-a')).toBeUndefined();
  });

  it('puts the latest like first and keeps it there after a restart', () => {
    vi.useFakeTimers(); vi.setSystemTime(1000);
    const storage = memory(), library = createLibrary(storage);
    library.addTracks([track('old', 1), track('mid', 2), track('new', 3)]);
    library.setLiked('new', true); vi.setSystemTime(2000); library.setLiked('old', true); vi.setSystemTime(3000); library.setLiked('mid', true);
    expect(liked(library)).toEqual(['mid', 'old', 'new']);
    library.flush();
    expect(liked(createLibrary(storage))).toEqual(['mid', 'old', 'new']);
    vi.useRealTimers();
  });

  it('orders likes saved without a like time by sync time, else by when they were added', () => {
    // Older versions rebuilt "Liked" in storage order, which put recent likes at the end.
    const storage = memory({
      [LIBRARY_STORAGE_KEY]: { tracks: [track('a', 10, { liked: true }), track('b', 20, { liked: true }), track('c', 30, { liked: true })], playlists: [{ id: 'liked', trackIds: ['a', 'b', 'c'] }] },
      ss_sync_v1: { meta: { likes: { a: [500, 'x'], b: [1, 'x'], c: [40, 'x'] } } },
    });
    expect(liked(createLibrary(storage))).toEqual(['a', 'c', 'b']);
  });

  it('records only removals made by hand', () => {
    const storage = memory(), library = createLibrary(storage);
    library.addTracks([track('x', 1), track('y', 2)]);
    library.setLiked('x', true); library.setLiked('y', true);
    library.applyRemote?.({ liked: { add: [], remove: ['y'] } });
    library.setLiked('x', false);
    expect(Object.keys(library.userUnlikes?.() ?? {})).toEqual(['x']);
    library.setLiked('x', true);
    expect(library.userUnlikes?.()).toEqual({});
    library.flush();
    expect(JSON.parse(storage.getItem(LIBRARY_META_KEY)!).unliked).toEqual({});
  });

  it('puts a like back in its place when it is given back within a day, also after a restart or a removal on another device', () => {
    vi.useFakeTimers(); vi.setSystemTime(1_000_000);
    const storage = memory(), library = createLibrary(storage); library.addTracks(['a', 'b', 'c', 'd'].map(id => track(id, 1)));
    for (const id of ['a', 'b', 'c', 'd']) { library.setLiked(id, true); vi.advanceTimersByTime(1000); }
    library.setLiked('b', false); vi.advanceTimersByTime(5000); library.setLiked('b', true); expect(liked(library)).toEqual(['d', 'c', 'b', 'a']);
    library.applyRemote?.({ liked: { add: [], remove: ['a'] } }); library.setLiked('c', false); library.flush();
    const restored = createLibrary(storage); restored.setLiked('c', true); restored.setLiked('a', true); expect(liked(restored)).toEqual(['d', 'c', 'b', 'a']);
    restored.setLiked('a', false); vi.advanceTimersByTime(2 * 86_400_000); restored.setLiked('a', true); expect(liked(restored)).toEqual(['a', 'd', 'c', 'b']);
    vi.useRealTimers();
  });
});
