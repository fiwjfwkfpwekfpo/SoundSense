import { parseMusicLink } from '../providers/links';
import { getJson, type HttpClient } from '../system/http';
import { recordingIdentity } from './matching';
import type { MusicService } from '../providers/music-service';
import type { Track, TrackSource } from '../types';

export type ShareLink = { service: string; url: string };
export function sourceLink(source: TrackSource): ShareLink | undefined {
  const bases: Record<string, string> = { ya: 'https://music.yandex.ru/track/', yt: 'https://www.youtube.com/watch?v=', ytm: 'https://music.youtube.com/watch?v=', spotify: 'https://open.spotify.com/track/', apple: 'https://music.apple.com/song/', deezer: 'https://www.deezer.com/track/' };
  const url = source.url ?? (bases[source.kind] ? bases[source.kind] + encodeURIComponent(source.externalId) : '');
  const parsed = parseMusicLink(url);
  if (parsed?.kind === 'track' && parsed.source === source.kind) return { service: parsed.source, url: parsed.url };
}
export function odesliLinks(data: { linksByPlatform?: Record<string, { url?: string }> }) {
  return Object.values(data.linksByPlatform ?? {}).flatMap(item => {
    const parsed = parseMusicLink(item?.url ?? '');
    return parsed?.kind === 'track' ? [{ service: parsed.source, url: parsed.url }] : [];
  });
}
export function matchesShareTrack(a: Track, b: Track) {
  const identity = (t: Track) => recordingIdentity({ title: t.title, artist: t.artist.name });
  const x = identity(a), y = identity(b);
  return !!x.title && !!x.artist && x.title === y.title && x.artist === y.artist && a.duration > 0 && b.duration > 0 && Math.abs(a.duration - b.duration) <= 3;
}
export function createShareLinks(http: HttpClient, services: readonly MusicService[]) {
  const cache = new Map<string, { links: ShareLink[]; until: number }>();
  return async (track: Track, publish: (links: ShareLink[]) => void, signal: AbortSignal) => {
    const memo = cache.get(track.id);
    if (memo && memo.until > Date.now()) { publish(memo.links); return; }
    const links = new Map<string, ShareLink>();
    function add(items: ShareLink[]) {
      signal.throwIfAborted();
      for (const link of items) if (!links.has(link.service)) links.set(link.service, link);
      publish([...links.values()]);
    }
    const own = track.sources.flatMap(source => sourceLink(source) ?? []);
    add(own);
    const legacy = track.sources.find(source => source.kind === 'sc' && !source.url);
    if (legacy && !links.has('sc')) try {
      const current = await services.find(service => service.id === 'sc')?.getTrack(legacy.externalId, AbortSignal.any([signal, AbortSignal.timeout(6000)]));
      if (current) add(current.sources.flatMap(source => sourceLink(source) ?? []));
    } catch { signal.throwIfAborted(); }
    const primary = links.values().next().value;
    if (primary) try {
      const data = await getJson<Parameters<typeof odesliLinks>[0]>(http, 'https://api.song.link/v1-alpha.1/links?' + new URLSearchParams({ url: primary.url }), AbortSignal.any([signal, AbortSignal.timeout(6000)]));
      add(odesliLinks(data));
    } catch { signal.throwIfAborted(); }
    const attempts = await Promise.allSettled(services.filter(service => service.search && !links.has(service.id)).map(async service => {
      const found = await service.search!(track.artist.name + ' ' + track.title, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
      const match = found.tracks.find(item => matchesShareTrack(track, item));
      if (match) add(match.sources.flatMap(source => sourceLink(source) ?? []));
    }));
    if (!signal.aborted) {
      const ttl = attempts.every(item => item.status === 'fulfilled') ? 86400000 : 60000;
      cache.set(track.id, { links: [...links.values()], until: Date.now() + ttl });
      if (cache.size > 160) cache.delete(cache.keys().next().value!);
    }
  };
}
export function exportTags(track: Track) {
  return { title: track.title, artist: track.artist.name, album: track.album?.title, date: track.album?.year?.toString(), track: track.trackNo?.toString() };
}
export interface ExportOptions {
  id: string; uri: string; headers?: Readonly<Record<string, string>>; tags: ReturnType<typeof exportTags>;
  artwork?: string; format: string; send: boolean;
}
