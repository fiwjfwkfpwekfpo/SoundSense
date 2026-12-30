import type { LibraryApi, SettingsApi } from '../api';
import type { Track } from '../types';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import { playbackFailureReason } from '../audio/audio-engine';
export interface OfflineEntry { id: string; manual?: boolean; provider?: string; state: 'queued' | 'downloading' | 'complete' | 'partial'; progress: number; bytes: number; error?: string }
export interface OfflineState { entries: readonly OfflineEntry[]; bytes: number; limit: number }
export interface OfflineApi {
  getSnapshot(): OfflineState;
  subscribe(listener: (state: OfflineState) => void): () => void;
  download(track: Track): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  dispose(): void;
}
export interface OfflinePort {
  /** Keep completed cached bytes, even if the provider is offline. */
  keep?(id: string): Promise<boolean>;
  getSnapshot(): Promise<OfflineState>;
  configure(options: { automatic: boolean; wifiOnly: boolean; limitMb: number }): Promise<void>;
  download(options: { id: string; uri: string; headers?: Readonly<Record<string, string>> }): Promise<void>;
  remove(options: { id: string }): Promise<void>;
  clear(): Promise<void>;
  /** Liked tracks are evicted last. */
  setPreferred?(options: { ids: readonly string[] }): Promise<void>;
  subscribe(listener: (state: OfflineState) => void): () => void;
}
export interface OfflineOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  online?: { get(): boolean; subscribe(listener: (online: boolean) => void): () => void };
}
const WANTED_KEY = 'ss_downloads_v1', START = 10_000, WAITS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000], MAX_TRIES = 12;
/** The track itself cannot be downloaded; anything else is worth another try. */
const HOPELESS = new Set(['region', 'protected', 'preview', 'unavailable', 'unsupported', 'file']);
/** Native/web storage adapters own bytes. Core reconciles only verified complete files with the library. */
export function createOffline(library: LibraryApi, settings: SettingsApi, port: OfflinePort, resolve: (track: Track) => Promise<string | import('../audio/audio-engine').AudioStream>, diagnostics?: DiagnosticsApi, options: OfflineOptions = {}): OfflineApi {
  let state: OfflineState = { entries: [], bytes: 0, limit: 0 }, disposed = false;
  const listeners = new Set<(state: OfflineState) => void>();
  /*
   * Tracks asked for and not here yet. A lost connection or a closed app does not cancel them:
   * each is looked up again (links expire) until it is complete, removed or cannot be had at all.
   */
  const wanted = new Map<string, { tries: number; started: boolean; busy: boolean; timer?: ReturnType<typeof setTimeout> }>();
  const remember = () => { try { options.storage?.setItem(WANTED_KEY, JSON.stringify([...wanted.keys()])); } catch { /* Kept in memory. */ } };
  function forget(id: string) { const item = wanted.get(id); if (!item) return; clearTimeout(item.timer); wanted.delete(id); remember(); }
  function later(id: string, ms?: number) {
    const item = wanted.get(id); if (!item || disposed) return;
    if (item.tries >= MAX_TRIES) { diagnostics?.record('offline', 'gave-up', { trackId: id }, 'warn'); forget(id); return; }
    const wait = ms ?? WAITS[Math.min(item.tries++, WAITS.length - 1)]!;
    item.started = false; clearTimeout(item.timer); item.timer = setTimeout(() => { if (options.online?.get() === false) return; void attempt(id).catch(() => {}); }, wait);
    if (ms === undefined) diagnostics?.record('offline', 'retry.later', { trackId: id, tries: item.tries, wait });
  }
  /** Rejects only when the track cannot be downloaded at all. */
  async function attempt(id: string) {
    const item = wanted.get(id), track = library.getTrack(id); if (!item || item.busy || item.started) return; if (!track) { forget(id); return; }
    item.busy = true; clearTimeout(item.timer);
    try {
      if (await port.keep?.(id)) { forget(id); return; }
      const stream = await resolve(track); if (wanted.get(id) !== item) return;
      await port.download({ id, ...(typeof stream === 'string' ? { uri: stream } : stream) }); item.started = true;
      diagnostics?.record('offline', 'requested', { trackId: id });
    } catch (error) {
      if (wanted.get(id) !== item) return;
      const reason = playbackFailureReason(error); diagnostics?.record('offline', 'request.failed', { trackId: id, reason, message: String(error) }, 'warn');
      if (HOPELESS.has(reason)) { forget(id); throw error; }
      later(id);
    } finally { item.busy = false; }
    // A download that broke off before its request was answered has told so already and stays silent.
    if (wanted.get(id) === item && item.started && !disposed) item.timer = setTimeout(() => follow(state), START);
  }
  /** What the storage says about the tracks still wanted. */
  function follow(value: OfflineState) {
    for (const [id, item] of [...wanted]) {
      const entry = value.entries.find(entry => entry.id === id);
      if (entry?.state === 'complete' && entry.manual !== false) forget(id);
      else if (item.started && !item.busy && (!entry || entry.state === 'partial')) {
        // Waiting for Wi-Fi is not a failure.
        if (entry?.error === 'wifi') item.tries = Math.min(item.tries, 2);
        later(id);
      }
    }
  }
  const resumeAll = () => { for (const [id, item] of wanted) if (!item.started && !item.busy) { item.tries = 0; void attempt(id).catch(() => {}); } };
  const accept = (value: OfflineState) => {
    if (disposed) return;
    follow(value);
    state = value; const complete = new Set(value.entries.filter(entry => entry.state === 'complete' && entry.manual !== false).map(entry => entry.id));
    const updates = library.getSnapshot().tracks.filter(track => !track.sources.some(source => source.kind === 'local') && track.downloaded !== complete.has(track.id)).map(track => ({ id: track.id, downloaded: complete.has(track.id) }));
    if (updates.length) { if (library.setDownloadedBatch) library.setDownloadedBatch(updates); else for (const update of updates) library.setDownloaded(update.id, update.downloaded); }
    for (const listener of listeners) listener(state);
  };
  let configured = '';
  const configure = () => {
    const values = settings.getSnapshot(), options = { automatic: values.autoCache !== false, wifiOnly: values.wifiOnly !== false, limitMb: Number(values.storageLimit ?? 4) * 1024 }, key = JSON.stringify(options);
    if (key === configured) return; configured = key;
    void port.configure(options).catch(error => { if (configured === key) configured = ''; diagnostics?.record('offline', 'configure.failed', { message: String(error) }, 'error'); });
  };
  let preferredKey = '', preferredFrom: readonly Track[] | undefined;
  const prefer = () => { const { tracks } = library.getSnapshot(); if (tracks === preferredFrom) return; preferredFrom = tracks; const ids = tracks.filter(track => track.liked).map(track => track.id), key = ids.join(','); if (key === preferredKey || !port.setPreferred) return; preferredKey = key; void port.setPreferred({ ids }).catch(() => { preferredKey = ''; preferredFrom = undefined; }); };
  const unsubscribeLibrary = library.subscribe(prefer); prefer();
  try { const saved = JSON.parse(options.storage?.getItem(WANTED_KEY) ?? '[]'); if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string' && library.getTrack(id)) { wanted.set(id, { tries: 0, started: false, busy: false }); later(id, START); } } catch { /* Nothing was waiting. */ }
  const unsubscribeOnline = options.online?.subscribe(online => { if (online) resumeAll(); });
  configure(); const unsubscribe = port.subscribe(accept), unsubscribeSettings = settings.subscribe(configure);
  void port.getSnapshot().then(accept).catch(error => diagnostics?.record('offline', 'index.failed', { message: String(error) }, 'error'));
  return {
    getSnapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async download({ id }) { if (!wanted.has(id)) { wanted.set(id, { tries: 0, started: false, busy: false }); remember(); } await attempt(id); },
    async remove(id) { forget(id); await port.remove({ id }); }, async clear() { for (const id of [...wanted.keys()]) forget(id); await port.clear(); },
    dispose() { disposed = true; for (const item of wanted.values()) clearTimeout(item.timer); unsubscribeOnline?.(); unsubscribe(); unsubscribeSettings(); unsubscribeLibrary(); listeners.clear(); },
  };
}
