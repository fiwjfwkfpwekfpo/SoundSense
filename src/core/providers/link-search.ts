import type { ImportApi, LibraryApi, SearchApi } from '../api';
import type { ImportRegistry, SourceRegistry } from '../registries';
import type { Playlist } from '../types';
import { extractMusicLink } from './links';

/** Search that also takes an address: a track shows up as itself; a playlist, an album or a profile as what it holds. */
export function createLinkSearch(sources: Pick<SourceRegistry, 'search'>, imports: Pick<ImportApi, 'resolveLink' | 'openTrack'>, services: Pick<ImportRegistry, 'inspect'>, library: Pick<LibraryApi, 'getTrack'>): SearchApi['search'] {
  return async (query, filters, signal, partial) => {
    const pasted = extractMusicLink(query);
    if (!pasted) return sources.search(query, filters, signal, partial);
    const link = pasted.kind === 'short' ? await imports.resolveLink(pasted) : pasted; signal?.throwIfAborted();
    if (link.kind === 'track') {
      const track = library.getTrack(await imports.openTrack(link)); signal?.throwIfAborted();
      return { tracks: track ? [track] : [], artists: [], playlists: [] };
    }
    const found = await services.inspect(link.source, link, signal); signal?.throwIfAborted();
    return { tracks: [], artists: [], playlists: found.map((item, index): Playlist => ({ id: `link-${item.id}`, title: item.title, trackIds: [], artwork: { seed: index, variant: 'orbit' }, kind: 'playlist', link: item.link, ...(item.count ? { count: item.count } : {}) })) };
  };
}
