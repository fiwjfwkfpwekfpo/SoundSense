import { expect, it, vi } from 'vitest';
import { createLinkSearch } from '../../../../src/core/providers/link-search';
import type { MusicLink } from '../../../../src/core/providers/links';
import type { Track } from '../../../../src/core/types';

const empty = { tracks: [], artists: [], playlists: [] }, filters = { source: 'all', type: 'tracks' } as const, track = { id: 'sc-1', title: 'Song' } as Track;
function setup() {
  const search = vi.fn(async () => empty), inspect = vi.fn(async (_source: string, link?: MusicLink) => [{ id: 'one', title: 'Mix', count: 3, link: link! }]);
  const openTrack = vi.fn(async () => 'sc-1'), resolveLink = vi.fn(async (link: MusicLink): Promise<MusicLink> => ({ ...link, kind: 'track' }));
  return { search, inspect, openTrack, resolveLink, run: createLinkSearch({ search }, { resolveLink, openTrack }, { inspect }, { getTrack: id => id === track.id ? track : undefined }) };
}
it('searches words as before', async () => {
  const { run, search, openTrack } = setup(); await run('soundcloud mix', filters);
  expect(search).toHaveBeenCalledOnce(); expect(openTrack).not.toHaveBeenCalled();
});
it('finds the track behind an address, a short one too', async () => {
  const { run, search, resolveLink } = setup();
  expect((await run('Listen: https://soundcloud.com/artist/song?si=1', filters)).tracks).toEqual([track]); expect(resolveLink).not.toHaveBeenCalled();
  expect((await run('https://on.soundcloud.com/abc', filters)).tracks).toEqual([track]); expect(resolveLink).toHaveBeenCalledOnce(); expect(search).not.toHaveBeenCalled();
});
it('offers the playlist behind an address', async () => {
  const { run } = setup(), found = await run('https://soundcloud.com/artist/sets/mix', filters);
  expect(found.playlists).toMatchObject([{ title: 'Mix', count: 3, link: { kind: 'playlist', source: 'sc' } }]);
});
it('stops when another query was typed', async () => {
  const { run } = setup(), controller = new AbortController(), wait = run('https://soundcloud.com/artist/song', filters, controller.signal); controller.abort();
  await expect(wait).rejects.toThrow();
});
