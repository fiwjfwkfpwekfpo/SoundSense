import type { HttpClient } from '../system/http';
import { getJson } from '../system/http';
import type { LibraryApi } from '../api';
import type { Track } from '../types';
import { sameArtist, sameTitleExactly } from '../lyrics/lyrics';

export interface ArtistRelease { id: string; title: string; kind: 'album' | 'single' | 'ep'; date: string; cover?: string }
export interface ArtistProfile { id: string; name: string; picture?: string; releases: readonly ArtistRelease[] }
export interface ReleaseTracks { title: string; artist: string; year?: number; cover?: string; tracks: readonly Track[] }
export interface ArtistsApi {
  /** Deezer's page of the artist; null when there is no confident match. */
  profile(name: string, signal?: AbortSignal): Promise<ArtistProfile | null>;
  popular(artistId: string, signal?: AbortSignal): Promise<readonly Track[]>;
  release(releaseId: string, signal?: AbortSignal): Promise<ReleaseTracks>;
}

const GUESTS = /\s*(?:,|\sfeat\.?\s|\sft\.?\s)\s*/i;
export const primaryArtist = (name: string) => name.split(GUESTS)[0]!.trim() || name;

/** Library tracks of one artist, whatever service they came from. */
export function artistTracks(tracks: readonly Track[], name: string): Track[] {
  const own = (value: string | undefined) => !!value && (sameTitleExactly(value, name) || value.split(GUESTS).some(part => sameTitleExactly(part, name)));
  return tracks.filter(track => own(track.artist.name) || own(track.album?.artist));
}

type DeezerArtist = { id?: number; name?: string; nb_fan?: number; picture_big?: string };
type DeezerTrack = { title?: string; duration?: number; artist?: { name?: string } };
type DeezerAlbum = { id?: number; title?: string; release_date?: string; record_type?: string; cover_medium?: string };

export function createArtistProfiles(options: {
  http: HttpClient; library: LibraryApi; searchMusic(query: string, signal?: AbortSignal): Promise<readonly Track[]>;
}): ArtistsApi {
  const cache = new Map<string, Promise<unknown>>();
  function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
    let value = cache.get(key) as Promise<T> | undefined;
    if (!value) { value = load(); cache.set(key, value); value.catch(() => cache.delete(key)); }
    return value;
  }
  async function deezer<T>(path: string): Promise<T> {
    const data = await getJson(options.http, `https://api.deezer.com/${path}`, AbortSignal.timeout(15_000)) as T & { error?: unknown };
    if (data.error) throw new Error('Deezer request failed');
    return data;
  }
  const top = (id: string | number) => remember(`top:${id}`, async () => (await deezer<{ data?: DeezerTrack[] }>(`artist/${id}/top?limit=50`)).data ?? []);

  async function match(name: string): Promise<DeezerArtist | null> {
    const found = (await deezer<{ data?: DeezerArtist[] }>(`search/artist?q=${encodeURIComponent(name)}&limit=10`)).data ?? [];
    const exact = found.filter(item => item.id && item.name && sameTitleExactly(item.name, name)).sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0)).slice(0, 3);
    if (!exact.length) return null;
    const known = artistTracks(options.library.getSnapshot().tracks.filter(track => track.liked), name);
    if (!known.length) return exact[0]!;
    // Namesakes are common: prefer the one whose popular tracks the user actually has.
    const scored = await Promise.all(exact.map(async item => {
      const titles = await top(item.id!);
      return { item, hits: known.filter(track => titles.some(other => sameTitleExactly(track.title, other.title ?? ''))).length };
    }));
    const best = scored.sort((a, b) => b.hits - a.hits)[0]!;
    return best.hits || known.length < 5 ? best.item : null;
  }

  /** Searches already answered in this session; a failed one is asked again. */
  const matches = new Map<string, Track | null>();
  async function find(item: DeezerTrack, artist: string, signal?: AbortSignal): Promise<Track | undefined> {
    const by = item.artist?.name || artist, title = item.title ?? '', key = JSON.stringify([by, title, item.duration]);
    const known = matches.get(key); if (known !== undefined) return known ?? undefined;
    const found = await options.searchMusic(`${by} ${title}`, signal);
    const match = found.slice(0, 6).find(track => sameTitleExactly(track.title, title) && sameArtist(by, track.artist.name) && (!item.duration || !track.duration || Math.abs(item.duration - track.duration) <= 5));
    matches.set(key, match ?? null); if (matches.size > 500) matches.delete(matches.keys().next().value!);
    return match;
  }
  /** Deezer gives names only: find the same recording on YouTube Music to make it playable. */
  async function playable(items: readonly DeezerTrack[], artist: string, signal?: AbortSignal): Promise<Track[]> {
    const results: (Track | undefined)[] = []; let next = 0, failure: unknown;
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        signal?.throwIfAborted();
        results[index] = await find(items[index]!, artist, signal).catch(error => { failure = error; return undefined; });
      }
    }));
    signal?.throwIfAborted();
    const tracks = [...new Map(results.filter((track): track is Track => !!track).map(track => [track.id, options.library.getTrack(track.id) ?? track])).values()];
    // Without a connection every search fails: that is not an album without tracks.
    if (!tracks.length && failure) throw failure;
    options.library.addTracks(tracks);
    return tracks;
  }

  return {
    async profile(name, signal) {
      const result = await remember(`artist:${name.toLowerCase()}`, async () => {
        const artist = await match(name) ?? (primaryArtist(name) !== name ? await match(primaryArtist(name)) : null);
        if (!artist?.id) return null;
        const albums = (await deezer<{ data?: DeezerAlbum[] }>(`artist/${artist.id}/albums?limit=100`)).data ?? [];
        const releases = albums.filter(item => item.id && item.title).map(item => ({ id: String(item.id), title: item.title!, date: item.release_date ?? '', kind: item.record_type === 'single' ? 'single' as const : item.record_type === 'ep' ? 'ep' as const : 'album' as const, ...(item.cover_medium ? { cover: item.cover_medium } : {}) })).sort((a, b) => b.date.localeCompare(a.date));
        return { id: String(artist.id), name: artist.name!, ...(artist.picture_big ? { picture: artist.picture_big } : {}), releases: [...new Map(releases.map(item => [`${item.kind}:${item.title.toLowerCase()}`, item])).values()] } satisfies ArtistProfile;
      });
      signal?.throwIfAborted();
      return result;
    },
    async popular(artistId, signal) {
      const items = await top(artistId);
      signal?.throwIfAborted();
      return playable(items.slice(0, 10), items[0]?.artist?.name ?? '', signal);
    },
    async release(releaseId, signal) {
      const data = await remember(`release:${releaseId}`, () => deezer<{ title?: string; release_date?: string; cover_big?: string; artist?: { name?: string }; tracks?: { data?: DeezerTrack[] } }>(`album/${encodeURIComponent(releaseId)}`));
      signal?.throwIfAborted();
      const artist = data.artist?.name ?? '', year = Number(data.release_date?.slice(0, 4)) || undefined;
      return { title: data.title ?? '', artist, ...(year ? { year } : {}), ...(data.cover_big ? { cover: data.cover_big } : {}), tracks: await playable(data.tracks?.data ?? [], artist, signal) };
    },
  };
}
