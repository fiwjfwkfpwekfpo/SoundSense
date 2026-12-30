import { expect, it, vi } from 'vitest';
import { createLibrary } from '../../../../src/core/library/library';
import type { Track } from '../../../../src/core/types';

/** The same numbers for the same seed, so that a failure can be repeated: SS_SEED=17 npm test -- library-random */
function numbers(seed: number) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const ids = Array.from({ length: 10 }, (_, i) => `t${i}`), track = (id: string, kind = 'sc'): Track => ({ id, title: id, artist: { id: 'a', name: 'Artist', artwork: { seed: 1, variant: 'haze' } }, duration: 100, sources: [{ kind, externalId: id }], explicit: false, liked: false, downloaded: false, addedAt: 1, artwork: { seed: 1, variant: 'haze' } }) as Track;
function run(seed: number) {
  const random = numbers(seed), pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!, values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } }, done: string[] = [];
  let library = createLibrary(storage), clock = 1_800_000_000_000; const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  const list = () => pick(library.getSnapshot().playlists).id;
  const actions: Record<string, () => unknown> = {
    add: () => library.addTracks(ids.filter(() => random() < .3).map(id => track(id, pick(['sc', 'ya'])))), like: () => library.setLiked(pick(ids), random() < .6), create: () => library.createPlaylist('List'), put: () => library.addToPlaylist(list(), pick(ids), random() < .5 ? Math.floor(random() * 4) : undefined), batch: () => library.addToPlaylistBatch!(list(), [pick(ids), pick(ids), pick(ids)]),
    take: () => library.removeFromPlaylist(list(), pick(ids)), drop: () => { if (random() < .3) library.deletePlaylist(list()); }, play: () => library.recordPlay(pick(ids)), replace: () => library.replaceTrack!(pick(ids), track('other', 'ytm')), downloaded: () => library.setDownloaded(pick(ids), random() < .5), prune: () => library.prune!([], 0), recommend: () => library.setRecommendations!([pick(ids), pick(ids)]),
  };
  for (let step = 0; step < 80; step++) {
    clock += Math.floor(random() * 40) * 3_600_000 * (random() < .1 ? 1 : 0) + 1; const name = pick(Object.keys(actions)); done.push(name); actions[name]!();
    const { tracks, playlists, history } = library.getSnapshot(), known = new Set(tracks.map(item => item.id)), about = `seed ${seed}: ${done.join(', ')}`;
    expect(known.size, about).toBe(tracks.length); expect(playlists[0], about).toMatchObject({ id: 'liked' });
    for (const playlist of playlists) { expect(new Set(playlist.trackIds).size, about).toBe(playlist.trackIds.length); expect(playlist.trackIds.filter(id => !known.has(id)), about).toEqual([]); }
    expect([...playlists[0]!.trackIds].sort(), about).toEqual(tracks.filter(item => item.liked).map(item => item.id).sort()); expect(history.filter(id => !known.has(id)), about).toEqual([]);
    for (const item of tracks) expect(library.getTrack(item.id), about).toBe(item);
    if (step % 8 === 7) { library.flush(); const before = JSON.parse(JSON.stringify(library.getSnapshot())); library.dispose(); library = createLibrary(storage); expect(JSON.parse(JSON.stringify(library.getSnapshot())), about).toEqual(before); }
  }
  library.dispose(); now.mockRestore();
}
const seeds = process.env.SS_SEED ? [Number(process.env.SS_SEED)] : Array.from({ length: Number(process.env.SS_RUNS ?? 40) }, (_, i) => i + 1);
it('stays whole after any changes and comes back from the disk the same', () => { for (const seed of seeds) run(seed); }, 600_000);
