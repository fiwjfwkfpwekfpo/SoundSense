import type { ImportChoice, ImportCollection } from '../importing/imports';
import { parseMusicLink } from './links';
import type { MusicLink } from './links';
import type { Artwork, Playlist, SearchResults, Track, TrackSource } from '../types';
import type { Operation } from '../diagnostics/operation';
import type { AudioStream } from '../audio/audio-engine';
import { localId } from '../library/local';

/** Built-ins and future plugins enter through the same registries. Platform
 * adapters inject HTTP and credentials; service code never imports a UI. */
export interface MusicService {
  id: string;
  search?(query: string, signal?: AbortSignal): Promise<SearchResults>;
  searchPlaylists?(query: string, signal?: AbortSignal): Promise<readonly Playlist[]>;
  getTrack(id: string, signal?: AbortSignal): Promise<Track>;
  inspect(link?: MusicLink, signal?: AbortSignal): Promise<readonly ImportChoice[]>;
  collection(link: MusicLink, signal?: AbortSignal): Promise<ImportCollection>;
  canSearchForPlayback?(): Promise<boolean>;
  stream?(track: Track, signal?: AbortSignal, load?: Operation): Promise<(AudioStream & { source: TrackSource }) | null>;
}

function catalogueArtwork(key: string, input?: string): Artwork {
  const seed = [...key].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 0);
  let url: string | undefined;
  try { if (input && new URL(input).protocol === 'https:') url = input; } catch { /* Deterministic artwork remains usable. */ }
  return { seed, variant: 'orbit', ...(url ? { url } : {}) };
}

export function catalogueTrack(source: string, value: { id: string; title: string; artist: string; duration: number; artwork?: string; explicit?: boolean; album?: string }): Track {
  const artwork = catalogueArtwork(`${source}:${value.id}`, value.artwork);
  const id = /^[A-Za-z\d_-]{1,130}$/.test(value.id) ? value.id : localId(`${source}:${value.id}`).replace(/^local-/, 'record-');
  return { id: `${source}-${id}`, title: value.title.slice(0, 500), artist: { id: `${source}-artist-${value.artist}`, name: value.artist.slice(0, 500), artwork }, duration: Math.max(0, value.duration || 0), sources: [{ kind: source, externalId: value.id }], artwork, explicit: !!value.explicit, liked: false, downloaded: false, addedAt: Date.now(), ...(value.album ? { albumId: `${source}-album-${value.album}` } : {}) };
}

/** A playlist found by search. Only one whose address the service can load is kept. */
export function cataloguePlaylist(value: { url?: string; title?: string; author?: string; count?: number; artwork?: string }): Playlist | null {
  const link = value.url ? parseMusicLink(value.url) : null;
  if (!link || !value.title) return null;
  const key = `${link.source}-list-${link.id}`;
  return { id: key, title: value.title.slice(0, 500), trackIds: [], artwork: catalogueArtwork(key, value.artwork), kind: 'playlist', link, ...(value.author ? { author: value.author.slice(0, 500) } : {}), ...(value.count ? { count: value.count } : {}) };
}

export const asImportTrack = (track: Track) => ({ id: track.id, title: track.title, artist: track.artist.name, duration: track.duration || undefined, track });
