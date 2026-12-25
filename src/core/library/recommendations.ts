import type { HttpClient } from '../system/http';
import { getJson } from '../system/http';
import type { LibraryApi } from '../api';
import type { Track, Unsubscribe } from '../types';
import { artistNames, cleanTitle, stripVersion, uploadTitle } from '../lyrics/lyrics';
import type { Taste } from './stats';

/**
 * Recommendations in the spirit of Riff (MIT, rootscripts/riff): a taste profile
 * from likes and listens, candidates that SoundCloud, YouTube Music and Deezer
 * play after a seed track, then hand-made scoring. Everything runs on the device
 * against public APIs; no SoundSense server is involved.
 */
export interface Seed { trackId: string; artist: string; title: string; weight: number }
export interface Candidate { artist: string; title: string; duration?: number; match: number; source: 'deezer' | 'soundcloud' | 'radio'; seedWeight: number; /** The seed track it came from. */ seed?: string; track?: Track }
export interface Profile { seeds: readonly Seed[]; /** From -1 (always skipped) to 1 and a little more. */ artists: ReadonlyMap<string, number>; topArtists: ReadonlySet<string>; cyrillic: boolean; heard: ReadonlySet<string> }
export type RecommendationPhase = 'idle' | 'loading' | 'ready' | 'empty' | 'error';
export interface RecommendationState { phase: RecommendationPhase; updatedAt: number }
export interface RecommendationsApi {
  getSnapshot(): RecommendationState; subscribe(listener: (state: RecommendationState) => void): Unsubscribe;
  /** Refreshes when the list is older than `maxAge` (or always with `force`). */
  refresh(options?: { force?: boolean; maxAge?: number }): Promise<void>;
}

export function normalizeArtist(name: string): string {
  return String(name || '').replace(/\b(official|vevo|records|topic)\b/gi, '').replace(/\s*-\s*topic$/i, '').replace(/[^\p{L}\p{N}\s&-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
export function trackKey(artist: string, title: string): string {
  let a = String(artist || '').toLowerCase(), t = String(title || '').toLowerCase();
  t = t.replace(/\s*\([^)]*official[^)]*\)/gi, '').replace(/\s*\[[^\]]*\]/gi, '').replace(/\s*\([^)]*(video|audio|remaster(ed)?|lyrics?|visualizer)[^)]*\)/gi, '');
  t = t.replace(/\s*(feat\.?|ft\.?)\s+[^(\[-]+/gi, '').replace(/\s*\((feat\.?|ft\.?)[^)]*\)/gi, '');
  a = a.replace(/\s*(feat\.?|ft\.?)\s+.*$/gi, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return `${a}::${t}`;
}
const firstArtist = (name: string) => name.split(/,|&| feat\.? | ft\.? | x /i)[0]!.trim();
/** One key for a song and its slowed, sped up or remixed uploads. */
const songKey = (artist: string, title: string) => trackKey(normalizeArtist(firstArtist(artist)), stripVersion(cleanTitle(title)) || title);

/** Who performs each track. Uploads are often titled "Artist - Title" and credited to the account that posted them. */
export function creditTracks(tracks: readonly Track[]): Map<string, { artists: string[]; title: string }> {
  const parts = tracks.map(track => ({ track, ...uploadTitle(track) })), known = new Map<string, number>();
  const names = (value: string) => artistNames(value).map(name => ({ name, key: normalizeArtist(name) })).filter(item => item.key);
  for (const { track, left } of parts) for (const { key } of [...names(track.artist.name), ...(left ? names(left) : [])]) known.set(key, (known.get(key) ?? 0) + 1);
  return new Map(parts.map(({ track, title, left, right }) => {
    const own = names(track.artist.name), first = left ? names(left) : [], last = right ? names(right.replace(/\(.*$/, '')) : [];
    const mine = (list: typeof own) => list.some(item => own.some(other => other.key === item.key)), weight = (list: typeof own) => Math.max(0, ...list.map(item => known.get(item.key) ?? 0));
    let artists = own, name = title;
    // "Title - Artist" when the account or a name known from other tracks stands on the right.
    if (left && right && last.length && !mine(first) && (mine(last) || weight(last) > weight(first))) { artists = last; name = left; }
    else if (left && right && first.length && left.length < 80) { artists = first; name = right; }
    return [track.id, { artists: artists.map(item => item.name), title: name }];
  }));
}

/**
 * Finished listens count for a track and its artists, skipped ones against them; likes add a little.
 * Without listening stats the play history stands in for finished listens.
 */
export function buildProfile(library: Pick<LibraryApi, 'getSnapshot' | 'getTrack' | 'getPlayCounts'>, taste: ReadonlyMap<string, Taste> = new Map()): Profile {
  const snapshot = library.getSnapshot(), plays = library.getPlayCounts?.() ?? {};
  const listens = taste.size ? taste : new Map(snapshot.history.map((id, index) => [id, { finished: .97 ** index + Math.min(2, Math.max(0, (plays[id] ?? 1) - 1) * .5), skipped: 0 }]));
  const heardIds = new Set([...listens.keys(), ...snapshot.history]);
  const tracks = [...new Map([...snapshot.tracks.filter(track => track.liked), ...[...heardIds].flatMap(id => library.getTrack(id) ?? [])].map(track => [track.id, track])).values()].filter(track => track.artist.name && track.title);
  const credits = creditTracks(tracks), heard = new Set<string>(), totals = new Map<string, Taste & { likes: number }>();
  const rate = ({ finished, skipped }: Taste) => (finished - skipped) / (finished + skipped + 3);
  let cyrillic = 0;
  for (const track of tracks) {
    const { artists, title } = credits.get(track.id)!, listen = listens.get(track.id);
    heard.add(trackKey(track.artist.name, track.title)).add(songKey(artists[0] ?? track.artist.name, title));
    if (/[Ѐ-ӿ]/.test(track.title)) cyrillic++;
    for (const key of new Set(artists.map(normalizeArtist))) { const total = totals.get(key) ?? { finished: 0, skipped: 0, likes: 0 }; totals.set(key, total); total.finished += listen?.finished ?? 0; total.skipped += listen?.skipped ?? 0; if (track.liked) total.likes++; }
  }
  const artists = new Map([...totals].map(([key, total]) => [key, rate(total) + .05 * Math.log1p(total.likes)]));
  const seeds = tracks.flatMap((track): Seed[] => {
    const credit = credits.get(track.id)!, listen = listens.get(track.id), own = listen ? rate(listen) : 0;
    const weight = (track.liked ? .5 : 0) + own + Math.max(...credit.artists.map(name => artists.get(normalizeArtist(name)) ?? 0), -1);
    return weight > .05 && (track.liked || own > 0) ? [{ trackId: track.id, artist: credit.artists.join(', ') || track.artist.name, title: cleanTitle(credit.title) || credit.title, weight }] : [];
  }).sort((a, b) => b.weight - a.weight);
  const perArtist = new Map<string, number>();
  const varied = seeds.filter(seed => { const key = normalizeArtist(firstArtist(seed.artist)), count = perArtist.get(key) ?? 0; perArtist.set(key, count + 1); return count < 2; });
  const topArtists = new Set([...totals].sort((a, b) => b[1].finished + b[1].likes / 3 - a[1].finished - a[1].likes / 3).slice(0, 8).map(([name]) => name));
  return { seeds: varied.slice(0, 60), artists, topArtists, cyrillic: tracks.length > 0 && cyrillic / tracks.length > .4, heard };
}

/** Weighted random draw without replacement, one track per artist while there are enough artists. */
export function pickSeeds(seeds: readonly Seed[], count = 4, random = Math.random): Seed[] {
  let pool = [...seeds]; const picked: Seed[] = [];
  while (picked.length < count && pool.length) {
    let r = random() * pool.reduce((sum, seed) => sum + seed.weight, 0);
    let index = pool.findIndex(seed => (r -= seed.weight) <= 0); if (index < 0) index = pool.length - 1;
    const [seed] = pool.splice(index, 1), others = pool.filter(item => firstArtist(item.artist) !== firstArtist(seed!.artist));
    picked.push(seed!); if (others.length) pool = others;
  }
  return picked;
}

/** Sum of match × seed weight per track, +0.6 for new artists (−0.4 for top ones), how known artists are received, Cyrillic bonus, a little noise. One seed fills at most 40 % of the list. */
export function rankCandidates(candidates: readonly Candidate[], profile: Pick<Profile, 'artists' | 'topArtists' | 'cyrillic' | 'heard'>, avoid: ReadonlySet<string>, limit = 25, random = Math.random): Candidate[] {
  const grouped = new Map<string, { best: Candidate; score: number; artist: string }>();
  for (const candidate of candidates) {
    const key = songKey(candidate.artist, candidate.title); if (key.startsWith('::') || key.endsWith('::') || profile.heard.has(key) || profile.heard.has(trackKey(candidate.artist, candidate.title)) || avoid.has(key)) continue;
    const score = candidate.match * candidate.seedWeight, current = grouped.get(key);
    if (!current) grouped.set(key, { best: candidate, score, artist: normalizeArtist(firstArtist(candidate.artist)) });
    else { current.score += score; if (candidate.track && !current.best.track) current.best = candidate; }
  }
  const top = [...profile.topArtists];
  const scored = [...grouped.values()].map(entry => {
    const isTop = top.some(name => name && (entry.artist === name || entry.artist.includes(name) || name.includes(entry.artist)));
    const score = entry.score + (isTop ? -.4 : .6) + (profile.artists.get(entry.artist) ?? 0) + (profile.cyrillic && /[Ѐ-ӿ]/.test(entry.best.title) ? .3 : 0) + random() * .15;
    return { ...entry, isTop, rank: score };
  }).sort((a, b) => b.rank - a.rank);
  const maxTop = Math.max(1, Math.floor(limit * .3)), maxSeed = Math.ceil(limit * .4), perArtist = new Map<string, number>(), perSeed = new Map<string, number>(), result: Candidate[] = []; let tops = 0;
  for (const item of scored) {
    const names = [...new Set([item.artist, ...artistNames(item.best.artist).map(normalizeArtist)])], count = Math.max(...names.map(name => perArtist.get(name) ?? 0)), seed = item.best.seed ?? '', same = perSeed.get(seed) ?? 0; if (count >= 2 || item.isTop && tops >= maxTop || seed && same >= maxSeed) continue;
    perSeed.set(seed, same + 1); for (const name of names) perArtist.set(name, (perArtist.get(name) ?? 0) + 1); if (item.isTop) tops++; result.push(item.best);
    if (result.length >= limit) break;
  }
  return result;
}

const SEEDS = 6;
const shuffle = <T,>(values: readonly T[], random = Math.random) => values.map(value => [random(), value] as const).sort((a, b) => a[0] - b[0]).map(([, value]) => value);
async function pool<T, R>(items: readonly T[], size: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (next < items.length) { const index = next++; results[index] = await run(items[index]!); } }));
  return results;
}

export function createRecommendations(options: {
  http: HttpClient; library: LibraryApi; searchMusic(query: string, signal?: AbortSignal): Promise<readonly Track[]>;
  /** What SoundCloud plays after one of its tracks. */
  related?(trackId: string, signal?: AbortSignal): Promise<readonly Track[]>;
  /** The radio YouTube Music starts from one of its songs. */
  radio?(trackId: string, signal?: AbortSignal): Promise<readonly Track[]>;
  storage?: Pick<Storage, 'getItem' | 'setItem'>; limit?: number; taste?(): ReadonlyMap<string, Taste>;
}): RecommendationsApi {
  const KEY = 'ss_recommendations_v1', listeners = new Set<(state: RecommendationState) => void>();
  let state: RecommendationState = { phase: 'idle', updatedAt: 0 }, running: Promise<void> | undefined, recent: string[] = [];
  try { const saved = JSON.parse(options.storage?.getItem(KEY) ?? 'null'); if (saved && Number.isFinite(saved.updatedAt)) { state = { phase: options.library.getSnapshot().recommendations.length ? 'ready' : 'idle', updatedAt: saved.updatedAt }; if (Array.isArray(saved.recent)) recent = saved.recent.filter((key: unknown) => typeof key === 'string').slice(0, 300); } } catch {}
  const publish = (next: RecommendationState) => { state = next; for (const listener of listeners) listener(state); };
  const artistIds = new Map<string, Promise<string | null>>();
  const deezer = <T,>(path: string, signal: AbortSignal) => getJson(options.http, `https://api.deezer.com/${path}`, signal) as Promise<T>;
  type DeezerTracks = { data?: { title?: string; duration?: number; artist?: { name?: string } }[] };
  function artistId(name: string, signal: AbortSignal) {
    const key = normalizeArtist(name); let value = artistIds.get(key);
    if (!value) { value = deezer<{ data?: { id?: number }[] }>(`search/artist?q=${encodeURIComponent(name)}&limit=1`, signal).then(data => data.data?.[0]?.id ? String(data.data[0].id) : null).catch(() => null); artistIds.set(key, value); }
    return value;
  }
  async function deezerCandidates(seed: Seed, signal: AbortSignal): Promise<Candidate[]> {
    const id = await artistId(firstArtist(seed.artist), signal); if (!id) return [];
    const [related, radio] = await Promise.all([
      deezer<{ data?: { id?: number; name?: string }[] }>(`artist/${id}/related?limit=25`, signal).catch(() => ({ data: [] })),
      deezer<DeezerTracks>(`artist/${id}/radio?limit=40`, signal).catch(() => ({ data: [] })),
    ]);
    const relatedTracks = await pool(shuffle(related.data ?? []).slice(0, 6), 3, async (artist, ) => {
      if (!artist.id) return [];
      const top = await deezer<DeezerTracks>(`artist/${artist.id}/top?limit=15`, signal).catch(() => ({ data: [] }));
      const index = (related.data ?? []).indexOf(artist);
      return shuffle(top.data ?? []).slice(0, 4).map(item => ({ artist: item.artist?.name || artist.name || '', title: item.title || '', duration: item.duration, match: 1 - Math.min(1, index / 12) * .6, source: 'deezer' as const, seedWeight: seed.weight, seed: seed.trackId }));
    });
    return [...relatedTracks.flat(), ...shuffle(radio.data ?? []).slice(0, 25).map(item => ({ artist: item.artist?.name || '', title: item.title || '', duration: item.duration, match: .7, source: 'deezer' as const, seedWeight: seed.weight, seed: seed.trackId }))];
  }
  /** Tracks that a service plays after the seed, the closest first. */
  function following(seed: Seed, tracks: readonly Track[], source: 'soundcloud' | 'radio', match: number): Candidate[] {
    const usable = tracks.filter(track => track.id !== seed.trackId && !track.playbackHint && track.duration >= 60 && track.duration <= 480), credits = creditTracks(usable);
    return usable.slice(0, 30).map((track, index) => ({ artist: credits.get(track.id)!.artists.join(', ') || track.artist.name, title: credits.get(track.id)!.title, match: match * (1 - index / 60), source, seedWeight: seed.weight, seed: seed.trackId, track }));
  }
  async function soundCloudCandidates(seed: Seed, signal: AbortSignal): Promise<Candidate[]> {
    const id = options.library.getTrack(seed.trackId)?.sources.find(source => source.kind === 'sc')?.externalId;
    return id && options.related ? following(seed, await options.related(id, signal).catch(() => []), 'soundcloud', 1) : [];
  }
  async function radioCandidates(seed: Seed, signal: AbortSignal): Promise<Candidate[]> {
    if (!options.radio) return [];
    const song = await playable({ artist: seed.artist, title: seed.title, match: 1, source: 'radio', seedWeight: 1 }, signal);
    return song ? following(seed, await options.radio(song.id, signal).catch(() => []), 'radio', 1.3) : [];
  }
  // A service that refuses searches takes seconds for each refusal: the list is made without it.
  let refusals = 0;
  async function searchSongs(query: string, signal: AbortSignal): Promise<readonly Track[]> {
    if (refusals >= 2) return [];
    try { return await options.searchMusic(query, signal); } catch { refusals++; return []; }
  }
  /** Deezer gives names only: find the same recording on YouTube Music to make it playable. */
  async function playable(candidate: Candidate, signal: AbortSignal): Promise<Track | undefined> {
    if (candidate.track) return candidate.track;
    const found = await searchSongs(`${candidate.artist} ${candidate.title}`, signal);
    const wanted = songKey(candidate.artist, candidate.title);
    return found.slice(0, 6).find(track => songKey(track.artist.name, track.title) === wanted && (!candidate.duration || !track.duration || Math.abs(candidate.duration - track.duration) <= 5));
  }
  async function run(): Promise<void> {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 60_000), signal = controller.signal;
    refusals = 0; publish({ ...state, phase: 'loading' });
    try {
      const profile = buildProfile(options.library, options.taste?.());
      if (!profile.seeds.length) { options.library.setRecommendations?.([]); publish({ phase: 'empty', updatedAt: Date.now() }); return; }
      const limit = options.limit ?? 25, seeds = pickSeeds(profile.seeds, SEEDS);
      const candidates = (await pool(seeds, 2, async seed => (await Promise.all([soundCloudCandidates(seed, signal), radioCandidates(seed, signal), deezerCandidates(seed, signal).catch(() => [])])).flat())).flat();
      const ranked = rankCandidates(candidates, profile, new Set(recent), limit * 2);
      const resolved: { track: Track; key: string }[] = [];
      await pool(ranked, 3, async candidate => { if (resolved.length >= limit) return; const track = await playable(candidate, signal); if (track) resolved.push({ track, key: songKey(candidate.artist, candidate.title) }); });
      const chosen = [...new Map(resolved.map(item => [item.track.id, item])).values()].slice(0, limit), unique = chosen.map(item => item.track);
      if (!unique.length) throw new Error('No playable recommendations');
      options.library.addTracks(unique.map(track => options.library.getTrack(track.id) ?? track)); options.library.setRecommendations?.(unique.map(track => track.id));
      recent = [...chosen.map(item => item.key), ...recent].slice(0, 300);
      const updatedAt = Date.now(); try { options.storage?.setItem(KEY, JSON.stringify({ updatedAt, recent })); } catch {}
      publish({ phase: 'ready', updatedAt });
    } catch { publish({ ...state, phase: options.library.getSnapshot().recommendations.length ? 'ready' : 'error' }); }
    finally { clearTimeout(timeout); }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    refresh({ force = false, maxAge = 6 * 60 * 60_000 } = {}) {
      if (running) return running;
      if (!force && state.updatedAt && Date.now() - state.updatedAt < maxAge && options.library.getSnapshot().recommendations.length) return Promise.resolve();
      return running = run().finally(() => { running = undefined; });
    },
  };
}
