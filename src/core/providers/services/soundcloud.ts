import type { HttpClient } from '../../system/http';
import { getJson } from '../../system/http';
import type { Playlist, Track } from '../../types';
import { cataloguePlaylist } from '../music-service';
import type { MusicLink } from '../links';
import { parseMusicLink } from '../links';
import type { ImportChoice, ImportCollection, ImportTrack } from '../../importing/imports';
import { ImportFailure } from '../../importing/imports';
import publicClient from './soundcloud-public-client.json';
import { PlaybackFailure } from '../../audio/audio-engine';
import type { DiagnosticsApi } from '../../diagnostics/diagnostics';
import type { Operation } from '../../diagnostics/operation';
import { errorDetails } from '../../diagnostics/diagnostics';
import { samePlaybackRecording } from '../../importing/matching';

interface Transcoding { url: string; preset: string; snipped?: boolean; duration?: number; format?: { protocol?: string; mime_type?: string } }
const RENEW_MS = 10 * 60_000;
const nominalBitrate = (format: Transcoding) => Number(/(?:^|_)(\d{2,3})k(?:_|$)/i.exec(format.preset)?.[1] ?? 0);
interface SoundCloudTrack { id: number; kind?: string; title?: string; duration?: number; full_duration?: number; permalink_url?: string; artwork_url?: string; waveform_url?: string;
  user?: { id?: number; username?: string; avatar_url?: string }; publisher_metadata?: { artist?: string; explicit?: boolean }; policy?: string; track_authorization?: string; media?: { transcodings?: readonly Transcoding[] } }
interface SoundCloudSet { id: number; kind: string; title?: string; username?: string; artwork_url?: string; user?: SoundCloudTrack['user']; likes_count?: number; public_favorites_count?: number; track_count?: number; permalink_url?: string; tracks?: readonly SoundCloudTrack[] }
interface Page { collection: readonly (SoundCloudTrack | { track?: SoundCloudTrack })[]; next_href?: string }
export function soundCloudTrack(data: SoundCloudTrack): Track | null {
  const duration = (data.full_duration || data.duration || 0) / 1000;
  if (!data.id || !data.title || !Number.isFinite(duration) || duration <= 0) return null;
  const name = data.publisher_metadata?.artist?.trim() || data.user?.username || 'SoundCloud';
  const artwork = data.artwork_url || data.user?.avatar_url;
  return { id: `sc-${data.id}`, title: data.title, duration, artist: { id: `sc-user-${data.user?.id ?? data.id}`, name, artwork: { seed: data.user?.id ?? data.id, variant: 'orbit' } },
    artwork: { seed: data.id, variant: 'terrain', ...(artwork ? { url: artwork.replace(/-large\./, '-t500x500.') } : {}) }, sources: [{ kind: 'sc', externalId: String(data.id), ...(data.permalink_url ? { url: data.permalink_url } : {}) }], explicit: !!data.publisher_metadata?.explicit, liked: false, downloaded: false, addedAt: Date.now(),
    ...(data.policy === 'SNIP' ? { playbackHint: 'preview' as const } : data.policy === 'BLOCK' ? { playbackHint: 'unavailable' as const } : data.media?.transcodings?.length && data.media.transcodings.every(item => /encrypted/.test(item.format?.protocol ?? '')) ? { playbackHint: 'protected' as const } : {}) };
}
export function createSoundCloud(http: HttpClient, storage?: Pick<Storage, 'getItem' | 'setItem'>, diagnostics?: DiagnosticsApi) {
  const records = new Map<string, SoundCloudTrack>();
  const waveformCache = new Map<string, { samples: readonly number[]; compressed: boolean }>(), waveformRequests = new Map<string, Promise<{ samples: readonly number[]; compressed: boolean } | null>>();
  let client: Promise<string> | undefined;
  // SoundCloud serves a desktop page (key inside a-v2.sndcdn.com bundles) or a mobile Next.js page (key inside the page JSON, bundles on m.sndcdn.com).
  const keyPattern = /(?:client_id\s*:\s*|"clientId"\s*:\s*)"([a-zA-Z0-9]{32})"/;
  async function discover(): Promise<string> {
    const started = Date.now();
    try {
      const html = await http.text('https://soundcloud.com/', undefined, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' } });
      let key = keyPattern.exec(html)?.[1];
      const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(match => match[1]!).filter(url => /^https:\/\/(?:a-v2|m)\.sndcdn\.com\//.test(url));
      for (const script of key ? [] : scripts.reverse().slice(0, 24)) { key = keyPattern.exec(await http.text(script).catch(() => ''))?.[1]; if (key) break; }
      if (!key) throw new Error('SoundCloud public client is unavailable');
      try { storage?.setItem('ss_sc_public_client', key); } catch { /* Public client discovery also works without storage. */ }
      diagnostics?.record('soundcloud', 'client.discovered', { scripts: scripts.length, ms: Date.now() - started });
      return key;
    } catch (error) { diagnostics?.record('soundcloud', 'client.failed', { ms: Date.now() - started, ...errorDetails(error) }, 'warn'); throw error; }
  }
  // A failed lookup must never stay cached: the next request tries again.
  function keepClient(promise: Promise<string>): Promise<string> { client = promise; promise.catch(() => { if (client === promise) client = undefined; }); return promise; }
  function clientId(): Promise<string> { if (!client) { let cached = publicClient.clientId; try { cached = storage?.getItem('ss_sc_public_client') || cached; } catch {} keepClient(/^[a-zA-Z0-9]{32}$/.test(cached) ? Promise.resolve(cached) : discover()); } return client!; }
  /*
   * A refused key is looked up again, once for all the requests it failed. A track that stays
   * refused with a key just found is refused for its own reasons: the site is not read for it again.
   */
  let renewing: Promise<string> | undefined, renewedAt = 0;
  async function renewed(used: string): Promise<boolean> {
    const current = client && await client.catch(() => undefined);
    if (renewing || current && current !== used) { diagnostics?.record('soundcloud', 'client.shared'); return true; }
    if (Date.now() - renewedAt < RENEW_MS) { diagnostics?.record('soundcloud', 'client.kept', {}, 'warn'); return false; }
    const task = renewing = discover(); keepClient(task);
    task.then(() => { renewedAt = Date.now(); }, () => {}).finally(() => { renewing = undefined; });
    return true;
  }
  async function api<T>(path: string, parameters: Record<string, string> = {}, signal?: AbortSignal, retry = true): Promise<T> {
    const url = new URL(path.startsWith('https:') ? path : `https://api-v2.soundcloud.com/${path}`);
    if (url.hostname !== 'api-v2.soundcloud.com') throw new ImportFailure('invalid_link');
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
    const used = await clientId(); url.searchParams.set('client_id', used); signal?.throwIfAborted();
    try { return await getJson<T>(http, url.href, signal); }
    catch (error) { if (retry && [401, 403].includes(Number((error as { status?: number }).status)) && await renewed(used)) return api<T>(path, parameters, signal, false); throw error; }
  }
  function remember(data: SoundCloudTrack): Track | null { const track = soundCloudTrack(data); if (track) { records.set(track.id, data); if (records.size > 200) records.delete(records.keys().next().value!); } return track; }
  async function getTrack(id: string, signal?: AbortSignal): Promise<Track> { const data = await api<SoundCloudTrack>(`tracks/${encodeURIComponent(id.replace(/^sc-/, ''))}`, {}, signal); const track = remember(data); if (!track) throw new ImportFailure('not_found'); return track; }
  async function resolve(url: string, signal?: AbortSignal): Promise<SoundCloudTrack & SoundCloudSet> { return api('resolve', { url }, signal); }
  async function search(query: string, signal?: AbortSignal): Promise<readonly Track[]> { const data = await api<{ collection: readonly SoundCloudTrack[] }>('search/tracks', { q: query, limit: '30', linked_partitioning: '1' }, signal); return data.collection.flatMap(data => { const track = remember(data); return track ? [track] : []; }); }
  /** What SoundCloud itself plays after a track. */
  async function related(id: string, signal?: AbortSignal): Promise<readonly Track[]> { const data = await api<{ collection: readonly SoundCloudTrack[] }>(`tracks/${encodeURIComponent(id.replace(/^sc-/, ''))}/related`, { limit: '30' }, signal); return data.collection.flatMap(item => remember(item) ?? []); }
  async function searchPlaylists(query: string, signal?: AbortSignal): Promise<readonly Playlist[]> {
    const data = await api<{ collection: readonly SoundCloudSet[] }>('search/playlists_without_albums', { q: query, limit: '30', linked_partitioning: '1' }, signal);
    return data.collection.flatMap(set => cataloguePlaylist({ url: set.permalink_url, title: set.title, author: set.user?.username, count: set.track_count, artwork: (set.artwork_url || set.tracks?.find(track => track.artwork_url)?.artwork_url)?.replace(/-large\./, '-t500x500.') }) ?? []);
  }
  async function directStream(track: Track, signal?: AbortSignal, load?: Operation): Promise<string | null> {
    const source = track.sources.find(source => source.kind === 'sc'); if (!source) return null;
    // Search transcodings expire. Fetch fresh full metadata before resolving a stream.
    await getTrack(source.externalId, signal); const data = records.get(`sc-${source.externalId}`);
    if (!data) throw new PlaybackFailure('unavailable', 'SoundCloud metadata is unavailable');
    if (data.policy === 'SNIP') throw new PlaybackFailure('preview', 'SoundCloud only offers a preview');
    if (data.policy === 'BLOCK') throw new PlaybackFailure('region', 'SoundCloud playback is restricted');
    const transcodings = data.media?.transcodings ?? [];
    // Compared with the current length: the author may have replaced the file since the track was saved.
    const length = (data.full_duration || data.duration || 0) / 1000 || track.duration;
    const formats = transcodings.filter(format => !format.snipped && !format.preset.startsWith('abr') && ['hls', 'progressive'].includes(format.format?.protocol ?? '') && (!format.duration || Math.abs(format.duration / 1000 - length) < 4))
      .sort((a, b) => nominalBitrate(b) - nominalBitrate(a));
    load?.record('variants', { source: 'sc', variants: transcodings.map(item => `${item.preset}:${item.format?.protocol}:${item.snipped ? 'preview' : 'full'}`).join(', '), usable: formats.length });
    if (!formats.length && transcodings.some(format => /encrypted/.test(format.format?.protocol ?? ''))) throw new PlaybackFailure('protected', 'SoundCloud provides only licensed DRM streams');
    let last: unknown;
    for (const format of formats) {
      try {
        const result = await api<{ url?: string }>(format.url, data.track_authorization ? { track_authorization: data.track_authorization } : {}, signal);
        if (result.url && /^https:\/\//.test(result.url)) { if (load) load.format = { codec: format.preset.split('_')[0], bitrate: nominalBitrate(format) * 1000 || undefined }; return result.url; }
      } catch (error) { signal?.throwIfAborted(); last = error; load?.record('variant.failed', { source: 'sc', preset: format.preset, ...errorDetails(error) }, 'warn'); }
    }
    if (last) throw last;
    throw new PlaybackFailure('unavailable', 'No full SoundCloud stream is available');
  }
  async function stream(track: Track, signal?: AbortSignal, load?: Operation): Promise<string | null> {
    try { return await directStream(track, signal, load); }
    catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof PlaybackFailure) || !['protected', 'region', 'preview', 'unavailable'].includes(error.reason)) throw error;
      // Never replace a recording based only on a similar title. Both artists, version and full duration must agree.
      const candidates = await search(`${track.artist.name} ${track.title}`, signal).catch(() => []);
      const exact = candidates.filter(candidate => candidate.id !== track.id && !candidate.playbackHint && samePlaybackRecording({ title: track.title, artist: track.artist.name, duration: track.duration }, { title: candidate.title, artist: candidate.artist.name, duration: candidate.duration }));
      for (const candidate of exact.slice(0, 2)) {
        try { const uri = await directStream(candidate, signal, load); if (uri) { load?.record('alternative', { source: 'sc', track: candidate.id, title: candidate.title, artist: candidate.artist.name, duration: candidate.duration }); return uri; } }
        catch { signal?.throwIfAborted(); }
      }
      throw error;
    }
  }
  const imported = (data: SoundCloudTrack): ImportTrack => {
    const track = remember(data); return { id: `sc-${data.id}`, title: data.title || '', artist: track?.artist.name || data.user?.username || '', duration: track?.duration,
      ...(track ? { track } : {}), ...(!track ? { unavailable: 'deleted' as const } : data.policy === 'SNIP' ? { unavailable: 'preview' as const } : data.policy === 'BLOCK' ? { unavailable: 'private' as const } : {}) };
  };
  async function collection(link: MusicLink, signal?: AbortSignal): Promise<ImportCollection> {
    if (link.kind === 'likes') {
      const user = await resolve(`https://soundcloud.com/${encodeURIComponent(link.user ?? link.id)}`, signal);
      let page: string | undefined = `users/${user.id}/likes?limit=200&linked_partitioning=1`; const tracks: ImportTrack[] = [];
      while (page && tracks.length < 10000) { const data: Page = await api(page, {}, signal); for (const item of data.collection) if ('track' in item && item.track) tracks.push(imported(item.track)); page = data.next_href; }
      if (page) throw new ImportFailure('incomplete');
      return { id: `sc-likes-${user.id}`, title: user.username || link.user || 'SoundCloud', liked: true, tracks };
    }
    const set = await resolve(link.url, signal);
    if (set.kind !== 'playlist' || !Array.isArray(set.tracks)) throw new ImportFailure('not_found');
    if (set.tracks.length > 10000) throw new ImportFailure('incomplete');
    const tracks: ImportTrack[] = [], entries = set.tracks.slice(0, 10000);
    for (let index = 0; index < entries.length; index += 50) {
      const batch = entries.slice(index, index + 50), missing = batch.filter(track => !track.title);
      const fetched = missing.length ? await api<SoundCloudTrack[]>('tracks', { ids: missing.map(track => track.id).join(',') }, signal) : [];
      const byId = new Map(fetched.map(track => [track.id, track])); tracks.push(...batch.map(track => imported(track.title ? track : byId.get(track.id) ?? track)));
    }
    return { id: `sc-set-${set.id}`, title: set.title || 'SoundCloud', tracks };
  }
  async function inspect(link?: MusicLink, signal?: AbortSignal): Promise<readonly ImportChoice[]> {
    if (!link) throw new ImportFailure('invalid_link');
    if (link.kind === 'short') { const item = await resolve(link.url, signal); const parsed = item.permalink_url && parseMusicLink(item.permalink_url); if (!parsed) throw new ImportFailure('invalid_link'); return inspect(parsed, signal); }
    if (link.kind !== 'profile') { const data = await resolve(link.kind === 'likes' ? `https://soundcloud.com/${encodeURIComponent(link.user ?? link.id)}` : link.url, signal); return [{ id: `sc-${link.kind}-${data.id}`, title: data.title || data.username || 'SoundCloud', count: link.kind === 'likes' ? data.likes_count ?? data.public_favorites_count : data.track_count ?? data.tracks?.length, liked: link.kind === 'likes', link }]; }
    const user = await resolve(link.url, signal); if (user.kind !== 'user') throw new ImportFailure('invalid_link');
    const result: ImportChoice[] = [{ id: `sc-likes-${user.id}`, title: 'Мне нравится', count: user.likes_count ?? user.public_favorites_count, liked: true, link: { ...link, kind: 'likes', url: link.url.replace(/\/+$/, '') + '/likes' } }];
    let page: string | undefined = `users/${user.id}/playlists_without_albums?limit=200&linked_partitioning=1`;
    while (page) { signal?.throwIfAborted(); const data: { collection: readonly SoundCloudSet[]; next_href?: string } = await api(page, {}, signal); for (const set of data.collection) { if (!set.permalink_url) continue; const parsed = parseMusicLink(set.permalink_url); if (parsed) result.push({ id: `sc-set-${set.id}`, title: set.title || 'SoundCloud', count: set.track_count ?? set.tracks?.length, link: parsed }); } page = data.next_href; }
    return result;
  }
  return { search, related, searchPlaylists, getTrack, stream, resolve, collection, inspect, remember, clientId,
    async fromLink(link: MusicLink, signal?: AbortSignal) { const track = remember(await resolve(link.url, signal)); if (!track) throw new ImportFailure('not_found'); return track; },
    async waveform(id: string, signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (waveformCache.has(id)) return waveformCache.get(id)!;
      if (!waveformRequests.has(id)) waveformRequests.set(id, (async () => {
        let data = records.get(id); if (!data) { await getTrack(id); data = records.get(id); }
        if (!data?.waveform_url || !/^https:\/\/wave\.sndcdn\.com\//.test(data.waveform_url)) return null;
        const wave = await getJson<{ samples: number[] }>(http, data.waveform_url), max = Math.max(1, ...wave.samples), result = { samples: wave.samples.map(sample => sample / max), compressed: true };
        waveformCache.set(id, result); if (waveformCache.size > 32) waveformCache.delete(waveformCache.keys().next().value!); return result;
      })().finally(() => waveformRequests.delete(id)));
      const result = await waveformRequests.get(id)!; signal?.throwIfAborted(); return result;
    },
  };
}
