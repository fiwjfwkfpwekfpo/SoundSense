import type { LibraryApi, PlayerApi } from '../api';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import type { PlayerState, Track, Unsubscribe } from '../types';

export const STATS_PREFIX = 'ss_stats_v1_', STATS_INDEX_KEY = 'ss_stats_v1', STATS_OPEN_KEY = 'ss_stats_open_v1';
/** Listens from other devices, by month: { "<device>:<day>": rows }. */
export const STATS_REMOTE_PREFIX = 'ss_stats_r1_', STATS_REMOTE_INDEX_KEY = 'ss_stats_r1';
/** One listen: start (ms), track id, seconds heard, track length (s), source, device, flags (1 skipped, 2 offline copy). */
export type ListenRow = [number, string, number, number, string, string, number];
export type StatsRange = 'week' | 'month' | 'year' | 'all';
export interface StatsReport {
  range: StatsRange; from: number; to: number; since: number | null;
  seconds: number; plays: number; tracks: number; artists: number; newArtists: number; skips: number; likes: number;
  topTracks: { id: string; plays: number; seconds: number }[];
  topArtists: { name: string; trackId: string; plays: number; seconds: number }[];
  topAlbums: { title: string; artist: string; trackId: string; plays: number }[];
  sources: { kind: string; seconds: number }[]; devices: { kind: string; seconds: number }[];
  offlineShare: number; nightShare: number;
  hours: number[]; weekdays: number[];
  busiestDay: { day: string; seconds: number } | null; bestMonth: { month: string; seconds: number } | null;
  streak: number; currentStreak: number;
  firstPlay: { id: string; at: number } | null;
  repeatDay: { id: string; day: string; plays: number } | null;
  mostSkipped: { id: string; count: number } | null;
}
/** How a track is received: listens finished and given up, older ones count less. */
export interface Taste { finished: number; skipped: number }
export interface StatsApi {
  report(range: StatsRange, now?: number): StatsReport;
  /** Every track heard on any device. */
  taste(now?: number): ReadonlyMap<string, Taste>;
  subscribe(listener: () => void): Unsubscribe;
  /** For the debug screen: every stored month and the listen being counted now. */
  inspect(): { rows: number; months: string[]; remoteRows: number; remoteDays: number; open: { trackId: string; heard: number } | null };
  /** Sync: this device's listens as one chunk per day ("<self>:<day>"), plus the chunks received from other devices. */
  syncValues(self: string): ReadonlyMap<string, readonly ListenRow[]>;
  /** Sync: chunks from other devices. A chunk with an invalid row is refused whole. */
  applyRemote(chunks: Readonly<Record<string, unknown>>, self: string): string[];
  exportJson(): string;
  flush(): void;
  dispose(): void;
}
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
interface Options { library: Pick<LibraryApi, 'getTrack' | 'getSnapshot'>; player: Pick<PlayerApi, 'subscribe' | 'getSnapshot'>; storage?: Storage; diagnostics?: DiagnosticsApi; device: string; sourceOf?(trackId: string): string | undefined }
interface Session { id: string; start: number; heard: number; pos: number; at: number; running: boolean; source: string; offline: boolean; savedAt: number }

/** A listen counts as a play after 30 s or half the track, whichever comes first. */
export const counts = (row: Pick<ListenRow, 2 | 3> | ListenRow) => row[2] >= 30 || (row[3] > 0 && row[2] >= row[3] / 2);
const HALF_LIFE = 30 * 86_400_000;
const pad = (value: number) => String(value).padStart(2, '0');
const monthOf = (ms: number) => { const date = new Date(ms); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`; };
const dayOf = (ms: number) => { const date = new Date(ms); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; };
const dayNumber = (day: string) => Math.round(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86_400_000);
const top = <T>(map: Map<string, T>, score: (value: T) => number, limit: number) => [...map.entries()].sort((a, b) => score(b[1]) - score(a[1])).slice(0, limit);
/** "A, B feat. C" credits each artist separately. */
export const artistNames = (name: string) => [...new Set(name.split(/\s*,\s*|\s+&\s+|\s+(?:feat|ft)\.?\s+/i).map(part => part.trim()).filter(Boolean))];
const valid = (row: unknown): row is ListenRow => Array.isArray(row) && row.length === 7 && Number.isFinite(row[0]) && typeof row[1] === 'string' && Number.isFinite(row[2]) && Number.isFinite(row[3]) && typeof row[4] === 'string' && typeof row[5] === 'string' && Number.isInteger(row[6]);

export function createStats({ library, player, storage, diagnostics, device, sourceOf }: Options): StatsApi {
  const months = new Map<string, ListenRow[]>(), dirty = new Set<string>(), listeners = new Set<() => void>();
  let index: string[] = [];
  try { const saved = JSON.parse(storage?.getItem(STATS_INDEX_KEY) ?? 'null'); if (Array.isArray(saved)) index = saved.filter((month: unknown) => typeof month === 'string' && /^\d{4}-\d{2}$/.test(month)).sort(); }
  catch (error) { diagnostics?.record('stats', 'index.damaged', { message: String(error) }, 'warn'); }
  function load(month: string): ListenRow[] {
    let rows = months.get(month);
    if (rows) return rows;
    try { const saved = JSON.parse(storage?.getItem(STATS_PREFIX + month) ?? '[]'); rows = Array.isArray(saved) ? saved.filter(valid) : []; if (Array.isArray(saved) && rows.length !== saved.length) diagnostics?.record('stats', 'month.dropped', { month, dropped: saved.length - rows.length }, 'warn'); }
    catch (error) { rows = []; diagnostics?.record('stats', 'month.damaged', { month, message: String(error) }, 'error'); }
    months.set(month, rows); return rows;
  }
  const remote = new Map<string, Record<string, ListenRow[]>>(), remoteDirty = new Set<string>();
  let remoteIndex: string[] = [];
  try { const saved = JSON.parse(storage?.getItem(STATS_REMOTE_INDEX_KEY) ?? 'null'); if (Array.isArray(saved)) remoteIndex = saved.filter((month: unknown) => typeof month === 'string' && /^\d{4}-\d{2}$/.test(month)).sort(); }
  catch (error) { diagnostics?.record('stats', 'remote.index.damaged', { message: String(error) }, 'warn'); }
  function loadRemote(month: string): Record<string, ListenRow[]> {
    let chunks = remote.get(month);
    if (chunks) return chunks;
    chunks = {};
    try { const saved = JSON.parse(storage?.getItem(STATS_REMOTE_PREFIX + month) ?? '{}'); if (saved && typeof saved === 'object') for (const [key, rows] of Object.entries(saved)) if (Array.isArray(rows) && rows.every(valid)) chunks[key] = rows as ListenRow[]; }
    catch (error) { diagnostics?.record('stats', 'remote.damaged', { month, message: String(error) }, 'error'); }
    remote.set(month, chunks); return chunks;
  }
  let version = 0, syncCache: { self: string; version: number; map: Map<string, readonly ListenRow[]> } | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined, notifyTimer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(saveTimer); saveTimer = undefined;
    try {
      for (const month of dirty) { const text = JSON.stringify(months.get(month) ?? []); storage?.setItem(STATS_PREFIX + month, text); diagnostics?.record('stats', 'save', { month, rows: months.get(month)?.length ?? 0, bytes: text.length }); }
      if (dirty.size) storage?.setItem(STATS_INDEX_KEY, JSON.stringify(index));
      dirty.clear();
      for (const month of remoteDirty) storage?.setItem(STATS_REMOTE_PREFIX + month, JSON.stringify(remote.get(month) ?? {}));
      if (remoteDirty.size) storage?.setItem(STATS_REMOTE_INDEX_KEY, JSON.stringify(remoteIndex));
      remoteDirty.clear();
      saveOpen(true);
    } catch (error) { diagnostics?.record('stats', 'save.failed', { message: String(error) }, 'error'); }
  }
  function add(row: ListenRow) {
    const month = monthOf(row[0]), rows = load(month);
    rows.push(row); dirty.add(month); version++;
    if (!index.includes(month)) { index = [...index, month].sort(); }
    if (!saveTimer) saveTimer = setTimeout(flush, 3000);
    clearTimeout(notifyTimer); notifyTimer = setTimeout(() => { for (const listener of listeners) listener(); }, 300);
  }

  // The listen being counted now. Heard time grows only by how far the position moved while
  // playing, and never faster than the clock allows, so seeks forward add nothing.
  let session: Session | undefined;
  function saveOpen(force = false) {
    if (!storage) return;
    const now = Date.now();
    if (!force && session && now - session.savedAt < 10_000) return;
    try { storage.setItem(STATS_OPEN_KEY, session ? JSON.stringify([session.start, session.id, Math.round(session.heard), session.source, session.offline]) : 'null'); if (session) session.savedAt = now; }
    catch { /* Retried at the next save. */ }
  }
  function open(state: PlayerState, now: number) {
    const id = state.trackId!, track = library.getTrack(id);
    session = { id, start: now, heard: 0, pos: state.position, at: now, running: state.playing && !state.resolving, source: sourceOf?.(id) ?? defaultSource(track), offline: !!track?.downloaded, savedAt: 0 };
    diagnostics?.record('stats', 'open', { trackId: id, position: Math.round(state.position), source: session.source });
  }
  function close(reason: string) {
    const current = session; if (!current) return; session = undefined;
    const duration = Math.round(library.getTrack(current.id)?.duration ?? 0), heard = Math.round(current.heard);
    const skipped = reason === 'change' && current.pos < duration * .5 && heard < duration * .5;
    const row: ListenRow = [current.start, current.id, heard, duration, current.source, device, (skipped ? 1 : 0) | (current.offline ? 2 : 0)];
    diagnostics?.record('stats', 'close', { trackId: current.id, reason, heard, duration, position: Math.round(current.pos), skipped, counted: counts(row), source: current.source });
    if (heard >= 1 || skipped) add(row);
    saveOpen(true);
  }
  function observe(state: PlayerState) {
    const now = Date.now();
    if (session && session.id !== state.trackId) close('change');
    if (!state.trackId) return;
    const running = state.playing && !state.resolving;
    if (!session) { if (running) open(state, now); return; }
    const elapsed = (now - session.at) / 1000, moved = state.position - session.pos;
    if (session.running && running && moved > 0) {
      // Up to 4× speed plus timer jitter; anything bigger is a seek.
      if (moved <= elapsed * 4 + 1.5) session.heard += moved;
      else diagnostics?.record('stats', 'jump', { trackId: session.id, from: Math.round(session.pos), to: Math.round(state.position), elapsed: Math.round(elapsed) });
    }
    // Repeat one (or a replay from the end) starts the same track over: that is a new listen.
    const duration = library.getTrack(session.id)?.duration ?? 0;
    if (running && moved < -5 && state.position < 5 && duration && session.pos >= duration - 10) { close('repeat'); open(state, now); return; }
    session.pos = state.position; session.at = now; session.running = running;
    saveOpen();
  }
  function defaultSource(track: Track | undefined) { return track?.sources.find(source => source.kind === 'local')?.kind ?? track?.sources[0]?.kind ?? 'unknown'; }
  // A listen left open when the app was closed or killed.
  try {
    const left = JSON.parse(storage?.getItem(STATS_OPEN_KEY) ?? 'null');
    if (Array.isArray(left) && Number.isFinite(left[0]) && typeof left[1] === 'string' && Number.isFinite(left[2])) {
      const duration = Math.round(library.getTrack(left[1])?.duration ?? 0);
      diagnostics?.record('stats', 'restore', { trackId: left[1], heard: left[2], duration });
      if (left[2] >= 1) add([left[0], left[1], left[2], duration, typeof left[3] === 'string' ? left[3] : 'unknown', device, left[4] ? 2 : 0]);
      storage?.setItem(STATS_OPEN_KEY, 'null');
    }
  } catch (error) { diagnostics?.record('stats', 'restore.failed', { message: String(error) }, 'warn'); }
  const unsubscribe = player.subscribe(observe);
  observe(player.getSnapshot());
  diagnostics?.record('stats', 'start', { months: index.length, device });

  function rowsBetween(from: number, to: number) {
    const rows: ListenRow[] = [];
    const first = monthOf(from), last = monthOf(to);
    for (const month of index) if (month >= first && month <= last) for (const row of load(month)) if (row[0] >= from && row[0] < to) rows.push(row);
    for (const month of remoteIndex) if (month >= first && month <= last) for (const chunk of Object.values(loadRemote(month))) for (const row of chunk) if (row[0] >= from && row[0] < to) rows.push(row);
    return rows;
  }
  function report(range: StatsRange, now = Date.now()): StatsReport {
    const started = performance.now(), date = new Date(now);
    const from = range === 'week' ? now - 7 * 86_400_000 : range === 'month' ? now - 30 * 86_400_000 : range === 'year' ? new Date(date.getFullYear(), 0, 1).getTime() : 0;
    const all = index.length || remoteIndex.length ? rowsBetween(0, now + 1) : [];
    // The track playing now counts too, as far as it has been heard.
    if (session && session.heard >= 1) all.push([session.start, session.id, Math.round(session.heard), Math.round(library.getTrack(session.id)?.duration ?? 0), session.source, device, session.offline ? 2 : 0]);
    const rows = from ? all.filter(row => row[0] >= from) : all;
    const tracks = new Map<string, { plays: number; seconds: number }>(), artists = new Map<string, { name: string; trackId: string; plays: number; seconds: number; best: number }>();
    const albums = new Map<string, { title: string; artist: string; trackId: string; plays: number }>();
    const sources = new Map<string, number>(), devices = new Map<string, number>(), days = new Map<string, number>(), monthsSeen = new Map<string, number>();
    const perDay = new Map<string, number>(), skipped = new Map<string, number>();
    const hours = Array<number>(24).fill(0), weekdays = Array<number>(7).fill(0);
    let seconds = 0, plays = 0, skips = 0, offline = 0, night = 0, first: ListenRow | undefined;
    for (const row of rows) {
      const [at, id, heard] = row, track = library.getTrack(id), counted = counts(row), when = new Date(at), day = dayOf(at);
      seconds += heard;
      sources.set(row[4], (sources.get(row[4]) ?? 0) + heard); devices.set(row[5], (devices.get(row[5]) ?? 0) + heard);
      hours[when.getHours()]! += heard; weekdays[(when.getDay() + 6) % 7]! += heard;
      days.set(day, (days.get(day) ?? 0) + heard); monthsSeen.set(day.slice(0, 7), (monthsSeen.get(day.slice(0, 7)) ?? 0) + heard);
      if (row[6] & 1) { skips++; skipped.set(id, (skipped.get(id) ?? 0) + 1); }
      if (!counted) continue;
      plays++; if (row[6] & 2) offline++; if (when.getHours() < 5) night++;
      if (!first || at < first[0]) first = row;
      const entry = tracks.get(id) ?? { plays: 0, seconds: 0 }; entry.plays++; entry.seconds += heard; tracks.set(id, entry);
      const key = `${id}|${day}`; perDay.set(key, (perDay.get(key) ?? 0) + 1);
      if (!track) continue;
      for (const name of artistNames(track.artist.name)) {
        const artistKey = name.toLocaleLowerCase(), artist = artists.get(artistKey) ?? { name, trackId: id, plays: 0, seconds: 0, best: 0 };
        artist.plays++; artist.seconds += heard; if (entry.plays > artist.best) { artist.best = entry.plays; artist.trackId = id; } artists.set(artistKey, artist);
      }
      if (track.album?.title) { const albumKey = `${track.album.title}|${track.album.artist ?? track.artist.name}`.toLocaleLowerCase(), album = albums.get(albumKey) ?? { title: track.album.title, artist: track.album.artist ?? track.artist.name, trackId: id, plays: 0 }; album.plays++; albums.set(albumKey, album); }
    }
    // Artists heard for the first time in this period.
    let newArtists = artists.size;
    if (from) { const before = new Set<string>(); for (const row of all) if (row[0] < from && counts(row)) { const name = library.getTrack(row[1])?.artist.name; if (name) for (const part of artistNames(name)) before.add(part.toLocaleLowerCase()); } newArtists = [...artists.keys()].filter(name => !before.has(name)).length; }
    const playedDays = [...days.keys()].map(dayNumber).sort((a, b) => a - b);
    let streak = 0, run = 0, previous = -2;
    for (const day of playedDays) { run = day === previous + 1 ? run + 1 : 1; previous = day; streak = Math.max(streak, run); }
    const today = dayNumber(dayOf(now)); let currentStreak = 0;
    if (playedDays.length && playedDays.at(-1)! >= today - 1) { currentStreak = 1; for (let index = playedDays.length - 1; index > 0 && playedDays[index - 1] === playedDays[index]! - 1; index--) currentStreak++; }
    const busiest = top(days, value => value, 1)[0], best = top(monthsSeen, value => value, 1)[0], repeat = top(perDay, value => value, 1)[0], skip = top(skipped, value => value, 1)[0];
    const likes = library.getSnapshot().tracks.filter(track => track.liked && (track.likedAt ?? 0) >= from && (track.likedAt ?? 0) <= now).length;
    const result: StatsReport = {
      range, from, to: now, since: all.length ? all.reduce((min, row) => Math.min(min, row[0]), Infinity) : null,
      seconds: Math.round(seconds), plays, tracks: tracks.size, artists: artists.size, newArtists, skips, likes,
      topTracks: top(tracks, value => value.plays * 1e7 + value.seconds, 10).map(([id, value]) => ({ id, ...value })),
      topArtists: top(artists, value => value.plays * 1e7 + value.seconds, 10).map(([, { best: _best, ...value }]) => value),
      topAlbums: top(albums, value => value.plays, 5).filter(([, value]) => value.plays > 1).map(([, value]) => value),
      sources: [...sources].map(([kind, value]) => ({ kind, seconds: value })).sort((a, b) => b.seconds - a.seconds),
      devices: [...devices].map(([kind, value]) => ({ kind, seconds: value })).sort((a, b) => b.seconds - a.seconds),
      offlineShare: plays ? offline / plays : 0, nightShare: plays ? night / plays : 0, hours, weekdays,
      busiestDay: busiest ? { day: busiest[0], seconds: busiest[1] } : null,
      bestMonth: best && (range === 'year' || range === 'all') ? { month: best[0], seconds: best[1] } : null,
      streak, currentStreak,
      firstPlay: first ? { id: first[1], at: first[0] } : null,
      repeatDay: repeat && repeat[1] >= 3 ? { id: repeat[0].slice(0, repeat[0].lastIndexOf('|')), day: repeat[0].slice(repeat[0].lastIndexOf('|') + 1), plays: repeat[1] } : null,
      mostSkipped: skip && skip[1] >= 2 ? { id: skip[0], count: skip[1] } : null,
    };
    diagnostics?.record('stats', 'report', { range, rows: rows.length, plays, seconds: result.seconds, ms: Math.round(performance.now() - started) });
    return result;
  }
  function taste(now = Date.now()): ReadonlyMap<string, Taste> {
    const result = new Map<string, Taste>();
    for (const [at, id, heard, duration] of index.length || remoteIndex.length ? rowsBetween(0, now + 1) : []) {
      const weight = .5 ** ((now - at) / HALF_LIFE), share = duration ? heard / duration : counts([at, id, heard, duration, '', '', 0]) ? 1 : 0;
      const entry = result.get(id) ?? { finished: 0, skipped: 0 }; result.set(id, entry);
      if (share >= .85) entry.finished += weight; else if (share >= .5) entry.finished += weight / 2;
      // Under three seconds is leafing through the queue: it says little about the track.
      else entry.skipped += heard < 3 ? weight * .1 : weight;
    }
    return result;
  }
  return {
    report, taste,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    inspect: () => {
      const chunks = remoteIndex.flatMap(month => Object.values(loadRemote(month)));
      return { rows: index.reduce((sum, month) => sum + load(month).length, 0), months: [...index], remoteRows: chunks.reduce((sum, rows) => sum + rows.length, 0), remoteDays: chunks.length, open: session ? { trackId: session.id, heard: Math.round(session.heard) } : null };
    },
    syncValues(self) {
      if (syncCache?.self === self && syncCache.version === version) return syncCache.map;
      const map = new Map<string, ListenRow[]>();
      for (const month of index) for (const row of load(month)) { const key = `${self}:${dayOf(row[0])}`; const list = map.get(key); if (list) list.push(row); else map.set(key, [row]); }
      for (const month of remoteIndex) for (const [key, rows] of Object.entries(loadRemote(month))) if (!key.startsWith(`${self}:`)) map.set(key, rows);
      syncCache = { self, version, map };
      return map;
    },
    applyRemote(chunks, self) {
      const accepted: string[] = [];
      let refused = 0;
      for (const [key, rows] of Object.entries(chunks)) {
        const match = /^([0-9a-f]{16}):(\d{4}-\d{2})-\d{2}$/.exec(key);
        if (!match || match[1] === self || !Array.isArray(rows) || !rows.every(valid)) { refused++; continue; }
        const month = match[2]!, stored = loadRemote(month);
        stored[key] = rows as ListenRow[]; remoteDirty.add(month); accepted.push(key);
        if (!remoteIndex.includes(month)) remoteIndex = [...remoteIndex, month].sort();
      }
      if (accepted.length) { version++; if (!saveTimer) saveTimer = setTimeout(flush, 3000); clearTimeout(notifyTimer); notifyTimer = setTimeout(() => { for (const listener of listeners) listener(); }, 300); }
      diagnostics?.record('stats', 'sync.received', { accepted: accepted.length, refused, rows: accepted.reduce((sum, key) => sum + ((chunks[key] as unknown[])?.length ?? 0), 0) }, refused ? 'warn' : 'info');
      return accepted;
    },
    exportJson: () => JSON.stringify({ version: 1, device, months: Object.fromEntries(index.map(month => [month, load(month)])), remote: Object.fromEntries(remoteIndex.map(month => [month, loadRemote(month)])), open: session ?? null }),
    flush,
    dispose() { unsubscribe(); flush(); clearTimeout(notifyTimer); listeners.clear(); },
  };
}
