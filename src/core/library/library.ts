import type { LibraryApi, SearchApi } from '../api';
import type { LibrarySnapshot, Track, TrackSort, Waveform } from '../types';

export const LIBRARY_STORAGE_KEY = 'ss_library_v2', LIBRARY_META_KEY = 'ss_library_meta_v1';
const idle = (callback: () => void): void => { const request = (globalThis as { requestIdleCallback?: (fn: () => void, options: { timeout: number }) => number }).requestIdleCallback; if (request) request(callback, { timeout: 2000 }); else callback(); };
/** "Liked" newest first by like time. Likes from versions without a like time count from when the track was added. */
const likedTime = (track: Track) => track.likedAt ?? track.addedAt ?? 0;
const likedOrder = (tracks: readonly Track[]) => tracks.filter(track => track.liked).sort((a, b) => likedTime(b) - likedTime(a)).map(track => track.id);
const GIVE_BACK = 86_400_000, SEEN = 7 * 86_400_000;
/** Sync stamps (see core/sync) hold the real like time of likes made since devices were linked. */
function syncedLikeTimes(storage?: Pick<Storage, 'getItem'>): Record<string, number> {
  try { const likes = JSON.parse(storage?.getItem('ss_sync_v1') ?? 'null')?.meta?.likes ?? {}; return Object.fromEntries(Object.entries(likes).flatMap(([id, stamp]) => Array.isArray(stamp) && typeof stamp[0] === 'number' && stamp[0] > 1 && stamp[2] !== 1 ? [[id, stamp[0]]] : [])); }
  catch { return {}; }
}
/** Same content, whatever the key order; a missing key equals undefined, as after a save and load. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  return Object.keys(left).every(key => same(left[key], right[key])) && Object.keys(right).every(key => right[key] === undefined || left[key] !== undefined);
}
const fingerprintSeed = (id: string) => { let hash = 0; for (let index = 0; index < id.length; index++) hash = (hash * 31 + id.charCodeAt(index)) | 0; return Math.abs(hash) % 1000; };
export function createLibrary(storage?: Pick<Storage, 'getItem' | 'setItem'> & { flush?(keys: readonly string[]): Promise<void> }): LibraryApi & SearchApi & { flush(): void; dispose(): void } {
  let snapshot: LibrarySnapshot = { tracks: [], playlists: [{ id: 'liked', title: '', titleKey: 'nav.liked', trackIds: [], artwork: { seed: 0, variant: 'ribbon' }, kind: 'liked' }], recommendations: [], history: [] };
  let recent: string[] = [], plays: Record<string, number> = {};
  /** Likes the user removed by hand (track id → time). Sync spreads only these removals. */
  let unliked: Record<string, number> = {};
  /** Where a removed like stood (track id → like time, removal time): given back within a day, it returns to its place. */
  let former: Record<string, readonly [likedAt: number, removedAt: number]> = {};
  try {
    const saved = JSON.parse(storage?.getItem(LIBRARY_STORAGE_KEY) ?? 'null');
    if (saved && Array.isArray(saved.tracks) && Array.isArray(saved.playlists)) {
      const loaded: Track[] = saved.tracks.filter((track: Track) => track && typeof track.id === 'string' && typeof track.title === 'string' && typeof track.artist?.name === 'string' && Number.isFinite(track.duration) && track.duration >= 0 && Array.isArray(track.sources) && track.sources.length && (track.duration > 0 || !track.sources.some(source => source.kind === 'local')) && track.artwork);
      // One-time move to like times: from sync where known, else when the track was added.
      const times = loaded.some(track => track.liked && track.likedAt === undefined) ? syncedLikeTimes(storage) : {};
      const tracks = loaded.map(track => !track.liked ? (track.likedAt === undefined ? track : { ...track, likedAt: undefined }) : track.likedAt !== undefined ? track : { ...track, likedAt: Math.max(track.addedAt ?? 0, times[track.id] ?? 0) });
      const ids = new Set(tracks.map(track => track.id));
      const playlists = saved.playlists.filter((playlist: { id?: string; trackIds?: unknown }) => playlist && typeof playlist.id === 'string' && Array.isArray(playlist.trackIds));
      snapshot = { tracks, playlists: [snapshot.playlists[0]!, ...playlists.filter((playlist: { id: string }) => playlist.id !== 'liked')].map(playlist => ({ ...playlist, trackIds: playlist.id === 'liked' ? likedOrder(tracks) : playlist.trackIds.filter((id: string) => ids.has(id)) })), recommendations: [], history: Array.isArray(saved.history) ? saved.history.filter((id: string) => ids.has(id)) : [] };
      recent = Array.isArray(saved.recent) ? saved.recent.filter((q: unknown) => typeof q === 'string').slice(0, 6) : [];
      // History and recent searches change on every track; they live in a small key.
      const meta = JSON.parse(storage?.getItem(LIBRARY_META_KEY) ?? 'null');
      if (meta && Array.isArray(meta.history)) snapshot = { ...snapshot, history: meta.history.filter((id: unknown) => typeof id === 'string' && ids.has(id)) };
      if (meta && Array.isArray(meta.recent)) recent = meta.recent.filter((q: unknown) => typeof q === 'string').slice(0, 6);
      if (meta && meta.plays && typeof meta.plays === 'object') for (const [id, count] of Object.entries(meta.plays)) if (ids.has(id) && Number.isInteger(count) && (count as number) > 0) plays[id] = count as number;
      if (meta && meta.unliked && typeof meta.unliked === 'object') for (const [id, at] of Object.entries(meta.unliked)) if (typeof at === 'number' && Number.isFinite(at)) unliked[id] = at;
      if (meta && meta.former && typeof meta.former === 'object') for (const [id, value] of Object.entries(meta.former)) if (Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)) former[id] = value as unknown as readonly [number, number];
      if (meta && Array.isArray(meta.recommendations)) snapshot = { ...snapshot, recommendations: meta.recommendations.filter((id: unknown) => typeof id === 'string' && ids.has(id)).slice(0, 100) };
    }
  } catch { /* A damaged snapshot must not inject demo data or prevent startup. */ }
  let byId = new Map(snapshot.tracks.map(track => [track.id, track]));
  // Like times never repeat, so two likes in the same millisecond keep their order.
  let lastLike = Math.max(0, ...snapshot.tracks.map(track => track.likedAt ?? 0));
  const likeTime = () => (lastLike = Math.max(Date.now(), lastLike + 1));
  function dropLike(track: Track): Track { former[track.id] = [likedTime(track), Date.now()]; return { ...track, liked: false, likedAt: undefined }; }
  function formerTime(id: string): number | undefined {
    for (const [key, [, removedAt]] of Object.entries(former)) if (Date.now() - removedAt > GIVE_BACK) delete former[key];
    const time = former[id]?.[0]; delete former[id]; return time;
  }
  let sequence = Date.now(), saveTimer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<(value: LibrarySnapshot) => void>();
  const waves = new Map<string, Waveform>();
  let dirtyMain = false, dirtyMeta = false;
  function flush() {
    clearTimeout(saveTimer); saveTimer = undefined;
    const main = dirtyMain;
    if (dirtyMain) { storage?.setItem(LIBRARY_STORAGE_KEY, JSON.stringify({ ...snapshot, history: [], recent: [], recommendations: [] })); dirtyMain = false; }
    if (dirtyMeta || main) { storage?.setItem(LIBRARY_META_KEY, JSON.stringify({ history: snapshot.history, recent, plays, recommendations: snapshot.recommendations, unliked, former })); dirtyMeta = false; }
  }
  function save(main = true) {
    if (main) dirtyMain = true; else dirtyMeta = true;
    if (!storage || saveTimer) return;
    // The full library is large: coalesce bursts and serialize when the UI is idle.
    saveTimer = setTimeout(() => idle(() => { saveTimer = undefined; try { flush(); } catch { /* Retry at the next mutation or explicit flush. */ } }), main ? 1200 : 2500);
  }
  function emit(reindex = true, main = true) { if (reindex) byId = new Map(snapshot.tracks.map(track => [track.id, track])); save(main); for (const listener of listeners) listener(snapshot); }
  /** Records (or clears) removals the user made; old entries go once sync no longer keeps their tombstones. */
  function markUnliked(ids: readonly string[], liked: boolean) {
    const time = Date.now();
    for (const id of ids) { if (liked) delete unliked[id]; else unliked[id] = time; }
    const keep = time - 180 * 86_400_000;
    for (const [id, at] of Object.entries(unliked)) if (at < keep) delete unliked[id];
    dirtyMeta = true;
  }
  function commitLikes() {
    // The WebView can be suspended before either the library or bridge debounce fires.
    try {
      flush();
      void storage?.flush?.([LIBRARY_STORAGE_KEY, LIBRARY_META_KEY]).catch(() => save());
    } catch { save(); }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getTrack: id => byId.get(id),
    getPlaylistTracks(id, query = '', sort: TrackSort = 'added') {
      const needle = query.trim().toLocaleLowerCase();
      const tracks = (snapshot.playlists.find(playlist => playlist.id === id)?.trackIds ?? []).flatMap(id => { const track = byId.get(id); return track && (!needle || `${track.title} ${track.artist.name}`.toLocaleLowerCase().includes(needle)) ? [track] : []; });
      if (id === 'liked' && sort === 'added') return tracks;
      return tracks.sort((a, b) => sort === 'added' ? b.addedAt - a.addedAt : sort === 'duration' ? a.duration - b.duration : sort === 'title' ? a.title.localeCompare(b.title) : a.artist.name.localeCompare(b.artist.name));
    },
    setLiked(id, liked) {
      const existing = byId.get(id);
      if (!existing || existing.liked === liked) return;
      markUnliked([id], liked);
      const tracks = snapshot.tracks.map(track => track.id !== id ? track : liked ? { ...track, liked, likedAt: formerTime(id) ?? likeTime() } : dropLike(track));
      snapshot = { ...snapshot, tracks, playlists: snapshot.playlists.map(playlist => playlist.id === 'liked' ? { ...playlist, trackIds: likedOrder(tracks) } : playlist) }; emit();
      commitLikes();
    },
    addToPlaylist(playlistId, trackId, at) {
      if (!byId.has(trackId)) return;
      if (playlistId === 'liked') { this.setLiked(trackId, true); return; }
      snapshot = { ...snapshot, playlists: snapshot.playlists.map(playlist => playlist.id === playlistId ? { ...playlist, trackIds: playlist.trackIds.includes(trackId) ? playlist.trackIds : [...playlist.trackIds.slice(0, at), trackId, ...(at === undefined ? [] : playlist.trackIds.slice(at))] } : playlist) }; emit(false);
    },
    addToPlaylistBatch(playlistId, trackIds) {
      const ids = [...new Set(trackIds.filter(id => byId.has(id)))];
      const previousLikes = new Set(playlistId === 'liked' ? snapshot.playlists.find(playlist => playlist.id === playlistId)?.trackIds : []);
      if (playlistId === 'liked') {
        // The first of the batch ends up on top, as if liked last.
        markUnliked(ids, true); const fresh = ids.filter(id => !previousLikes.has(id)), times = fresh.map(() => likeTime()).reverse(), at = new Map(fresh.map((id, index) => [id, formerTime(id) ?? times[index]!]));
        const tracks = snapshot.tracks.map(track => at.has(track.id) ? { ...track, liked: true, likedAt: at.get(track.id) } : track);
        snapshot = { ...snapshot, tracks, playlists: snapshot.playlists.map(playlist => playlist.id === 'liked' ? { ...playlist, trackIds: likedOrder(tracks) } : playlist) };
      } else snapshot = { ...snapshot, playlists: snapshot.playlists.map(playlist => playlist.id === playlistId ? { ...playlist, trackIds: [...new Set([...playlist.trackIds, ...ids])] } : playlist) };
      emit(playlistId === 'liked');
      if (playlistId === 'liked') commitLikes();
    },
    createPlaylist(title) {
      const id = `playlist-${++sequence}`;
      snapshot = { ...snapshot, playlists: [...snapshot.playlists, { id, title: title.trim().slice(0, 160), trackIds: [], artwork: { seed: sequence % 1000, variant: 'ribbon' }, kind: 'playlist' }] }; emit(false); return id;
    },
    removeFromPlaylist(playlistId, trackId) {
      if (playlistId === 'liked') { this.setLiked(trackId, false); return; }
      snapshot = { ...snapshot, playlists: snapshot.playlists.map(playlist => playlist.id === playlistId ? { ...playlist, trackIds: playlist.trackIds.filter(id => id !== trackId) } : playlist) }; emit(false);
    },
    deletePlaylist(id) { if (id === 'liked') return; snapshot = { ...snapshot, playlists: snapshot.playlists.filter(playlist => playlist.id !== id) }; emit(false); },
    addTracks(tracks) {
      const merged = new Map(byId); let changed = false;
      for (const track of tracks) { const old = merged.get(track.id); if (old?.replacedAt && old.replacedAt !== track.replacedAt) continue; const next = old ? { ...track, duration: track.duration || old.duration, sources: [...new Map([...old.sources, ...track.sources].map(source => [`${source.kind}:${source.externalId}`, source])).values()], liked: old.liked, likedAt: old.likedAt, downloaded: old.downloaded, addedAt: old.addedAt } : track; if (old && same(old, next)) continue; merged.set(track.id, next); changed = true; }
      // Search, charts and artist pages mostly bring tracks the library already holds.
      if (!changed) return;
      snapshot = { ...snapshot, tracks: [...merged.values()] }; emit();
    },
    replaceTrack(id, replacement, at) {
      const old = byId.get(id); if (!old || !replacement.sources.length) return;
      const next: Track = { ...replacement, id, liked: old.liked, likedAt: old.likedAt, addedAt: old.addedAt, downloaded: false, replacedAt: at ?? Math.max(Date.now(), (old.replacedAt ?? 0) + 1) };
      snapshot = { ...snapshot, tracks: snapshot.tracks.map(track => track.id === id ? next : track) }; emit();
      commitLikes();
    },
    prune(used, maxAge = SEEN) {
      const before = Date.now() - maxAge, kept = new Set([...used, ...snapshot.history, ...snapshot.recommendations, ...Object.keys(plays), ...Object.keys(former), ...snapshot.playlists.flatMap(playlist => playlist.trackIds)]);
      const tracks = snapshot.tracks.filter(track => track.liked || track.downloaded || track.replacedAt || !(track.addedAt < before) || kept.has(track.id) || track.sources.some(source => source.kind === 'local'));
      const count = snapshot.tracks.length - tracks.length;
      if (count) { snapshot = { ...snapshot, tracks }; emit(); }
      return count;
    },
    recordPlay(id) {
      if (!byId.has(id) || snapshot.history[0] === id) return;
      plays[id] = (plays[id] ?? 0) + 1;
      const keys = Object.keys(plays); if (keys.length > 2000) for (const key of keys.slice(0, keys.length - 2000)) delete plays[key];
      snapshot = { ...snapshot, history: [id, ...snapshot.history.filter(item => item !== id)].slice(0, 100) }; emit(false, false);
    },
    getPlayCounts: () => plays,
    userUnlikes: () => unliked,
    setRecommendations(ids) { snapshot = { ...snapshot, recommendations: [...new Set(ids.filter(id => byId.has(id)))].slice(0, 100) }; emit(false, false); },
    setDownloaded(id, downloaded) { const old = byId.get(id); if (!old || old.downloaded === downloaded) return; snapshot = { ...snapshot, tracks: snapshot.tracks.map(track => track.id === id ? { ...track, downloaded } : track) }; emit(); },
    setDownloadedBatch(updates) {
      const states = new Map(updates.map(update => [update.id, update.downloaded]));
      if (!snapshot.tracks.some(track => states.has(track.id) && states.get(track.id) !== track.downloaded)) return;
      snapshot = { ...snapshot, tracks: snapshot.tracks.map(track => states.has(track.id) && states.get(track.id) !== track.downloaded ? { ...track, downloaded: states.get(track.id)! } : track) }; emit();
    },
    applyRemote(changes) {
      let tracks = snapshot.tracks, playlists = snapshot.playlists, history = snapshot.history;
      if (changes.tracks?.length) {
        // New tracks arrive as not downloaded; known tracks keep their local state and sources.
        const merged = new Map(tracks.map(track => [track.id, track]));
        for (const track of changes.tracks) { const old = merged.get(track.id); if (old && (old.replacedAt || track.replacedAt)) continue; merged.set(track.id, old ? { ...old, title: track.title, artist: track.artist, duration: old.duration || track.duration, artwork: track.artwork, sources: [...new Map([...old.sources, ...track.sources].map(source => [`${source.kind}:${source.externalId}`, source])).values()] } : { ...track, liked: false, downloaded: false }); }
        tracks = [...merged.values()];
      }
      const known = new Set(tracks.map(track => track.id));
      if (changes.liked) {
        const add = changes.liked.add.filter(id => known.has(id)), remove = new Set(changes.liked.remove), adding = new Set(add);
        const time = Date.now(), at = changes.liked.at ?? {};
        // A like both devices hold keeps its earliest time: a like is as old as when it was first made.
        for (const id of add) delete unliked[id];
        tracks = tracks.map(track => adding.has(track.id) && !track.liked ? { ...track, liked: true, likedAt: at[track.id] ?? formerTime(track.id) ?? time }
          : adding.has(track.id) && at[track.id] !== undefined && at[track.id]! < (track.likedAt ?? Infinity) ? { ...track, likedAt: at[track.id] }
          : remove.has(track.id) && track.liked ? dropLike(track) : track);
        playlists = playlists.map(playlist => playlist.id === 'liked' ? { ...playlist, trackIds: likedOrder(tracks) } : playlist);
      }
      if (changes.playlists) {
        const removed = new Set(changes.playlists.remove), upserts = new Map(changes.playlists.upsert.map(item => [item.id, item]));
        playlists = playlists.filter(playlist => playlist.id === 'liked' || !removed.has(playlist.id)).map(playlist => {
          const next = upserts.get(playlist.id); if (!next) return playlist; upserts.delete(playlist.id);
          // Tracks that exist only on this device (local files) are not synced: keep them.
          const incoming = new Set(next.trackIds), own = playlist.trackIds.filter(id => !incoming.has(id) && changes.deviceOnly?.(id));
          return { ...playlist, title: next.title, trackIds: [...next.trackIds.filter(id => known.has(id)), ...own] };
        });
        for (const next of upserts.values()) playlists = [...playlists, { id: next.id, title: next.title, trackIds: next.trackIds.filter(id => known.has(id)), artwork: { seed: fingerprintSeed(next.id), variant: 'ribbon' }, kind: 'playlist' }];
      }
      if (changes.history) history = changes.history.filter(id => known.has(id)).slice(0, 100);
      snapshot = { ...snapshot, tracks, playlists, history }; emit(true, true); save(false);
      if (changes.liked) commitLikes();
    },
    async resolvePlayback(id) { const source = byId.get(id)?.sources.find(source => source.kind === 'local'); return { source: source ?? null, ...(source ? { uri: source.externalId } : {}) }; },
    async getWaveform(id) { return waves.get(id) ?? null; },
    async search(query, filters) {
      const needle = query.trim().toLocaleLowerCase();
      const tracks = snapshot.tracks.filter(track => (!needle || `${track.title} ${track.artist.name}`.toLocaleLowerCase().includes(needle)) && (filters.source === 'all' || track.sources.some(source => source.kind === filters.source)));
      return { tracks, artists: [...new Map(tracks.map(track => [track.artist.id, track.artist])).values()], playlists: snapshot.playlists.filter(playlist => `${playlist.title}`.toLocaleLowerCase().includes(needle)) };
    },
    getRecent: () => recent,
    remember(query) { const value = query.trim().slice(0, 100); if (value) { recent = [value, ...recent.filter(q => q !== value)].slice(0, 6); save(false); } },
    clearRecent() { recent = []; save(false); },
    flush,
    dispose() { try { flush(); } catch { /* Storage can become unavailable while closing. */ } listeners.clear(); },
  };
}
