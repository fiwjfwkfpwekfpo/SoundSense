import { sameRecording } from '../../importing/matching';
import type { LiveCoversApi } from './live-covers';
import type { Track } from '../../types';
import { yandexTrack, type YaTrack } from '../services/yandex';

type VideoTrack = YaTrack & { backgroundVideoUri?: string };

/** Look up the signed-in Yandex track video, using a recording match when it has no Yandex ID. */
export function createYandexLiveCovers(request: <T>(path: string, signal?: AbortSignal) => Promise<T>): LiveCoversApi {
  const found = new Map<string, string | null>();
  async function lookup(track: Track, signal?: AbortSignal) {
    const id = track.sources.find(source => source.kind === 'ya')?.externalId?.replace(/^ya-/, '');
    if (id && /^\d+(?::\d+)?$/.test(id)) {
      return (await request<readonly VideoTrack[]>(`/tracks/${encodeURIComponent(id)}`, signal))[0]?.backgroundVideoUri;
    }
    const query = new URLSearchParams({ text: `${track.artist.name} ${track.title}`, type: 'track', page: '0', nocorrect: 'false' });
    const data = await request<{ tracks?: { results?: readonly VideoTrack[] } }>(`/search?${query}`, signal);
    const original = { title: track.title, artist: track.artist.name, duration: track.duration };
    return data.tracks?.results?.slice(0, 10).find(item => {
      const candidate = yandexTrack(item);
      return item.available !== false && !!candidate && sameRecording(original, { title: candidate.title, artist: candidate.artist.name, duration: candidate.duration });
    })?.backgroundVideoUri;
  }
  return {
    async find(track, signal) {
      const cached = found.get(track.id);
      if (cached !== undefined) return cached ?? undefined;
      let video: string | null;
      // A failed request is asked again; "this track has no video" is remembered.
      try { video = await lookup(track, signal) ?? null; } catch { return undefined; }
      if (signal?.aborted) return undefined;
      if (video && !/^https:\/\//.test(video)) video = null;
      found.set(track.id, video);
      if (found.size > 300) found.delete(found.keys().next().value!);
      return video ?? undefined;
    },
  };
}
