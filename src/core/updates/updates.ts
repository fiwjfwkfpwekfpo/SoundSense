import { verifyAsync } from '@noble/ed25519';
import pinnedKey from './update-key.json';
import { releaseFileUrls, repositoryHeaders } from '../system/repository';
import type { HttpClient } from '../system/http';
import type { Unsubscribe } from '../types';

export const UPDATE_CONTEXT = 'SoundSense/update-manifest/v1\n';
export type UpdateFeed = 'stable' | 'beta';
export type UpdatePlatform = 'android' | 'linux-appimage' | 'windows' | 'windows-x64';
export interface UpdateArtifact { filename: string; size: number; sha256: string; urls: readonly string[] }
export interface UpdateManifest {
  schema: 1; version: string; versionCode: number; publishedAt: string; channel?: UpdateFeed;
  notes: { ru: readonly string[]; en: readonly string[] };
  /** Desktop changelog; `notes` are Android's. Older manifests have only `notes`. */
  desktopNotes?: { ru: readonly string[]; en: readonly string[] };
  /**
   * The version each platform is at. A release can change only Android or only the desktop app; the other
   * platform keeps its previous version, so it is not offered an update. Older manifests have no `platforms`.
   */
  platforms?: Partial<Record<'android' | 'desktop', { version: string; versionCode: number }>>;
  artifacts: Partial<Record<UpdatePlatform, UpdateArtifact>>;
}
export interface SignedUpdate { schema: 1; payload: string; signature: string }
export type UpdatePhase = 'idle' | 'checking' | 'current' | 'behind' | 'available' | 'downloading' | 'ready' | 'installing' | 'permission' | 'error';
export interface UpdateState { phase: UpdatePhase; manifest?: UpdateManifest; downloaded: number; total: number; error?: 'network' | 'signature' | 'invalid' | 'channel' | 'rollback' | 'download' | 'install' | 'unsupported'; source?: string }
export interface UpdateInstaller {
  download(artifact: UpdateArtifact, progress: (bytes: number) => void, signal: AbortSignal, versionCode: number): Promise<string>;
  install(token: string): Promise<'opened' | 'permission'>;
}
export interface UpdatesApi {
  getSnapshot(): UpdateState; subscribe(listener: (state: UpdateState) => void): Unsubscribe;
  setReceivePrereleases(enabled: boolean): Promise<void>;
  check(options?: { silent?: boolean }): Promise<void>; download(): Promise<void>; install(): Promise<void>; cancel(): void;
  readonly supported: boolean; readonly installed: { version: string; versionCode: number };
}
export class UpdateFailure extends Error { constructor(readonly code: NonNullable<UpdateState['error']>) { super(code); } }
export function hexBytes(input: string): Uint8Array { if (!/^(?:[a-f\d]{2})+$/i.test(input)) throw new UpdateFailure('invalid'); return Uint8Array.from(input.match(/../g)!, value => parseInt(value, 16)); }
function https(input: unknown): input is string { if (typeof input !== 'string' || input.length > 4096) return false; try { const url = new URL(input); return url.protocol === 'https:' && !url.username && !url.password && !url.hash; } catch { return false; } }
export async function verifyUpdate(text: string, publicKey = pinnedKey.publicKey): Promise<UpdateManifest> {
  if (text.length > 200_000) throw new UpdateFailure('invalid');
  let envelope: SignedUpdate;
  try { envelope = JSON.parse(text); } catch { throw new UpdateFailure('invalid'); }
  if (!envelope || envelope.schema !== 1 || typeof envelope.payload !== 'string' || !/^[A-Za-z\d+/]*={0,2}$/.test(envelope.payload) || typeof envelope.signature !== 'string' || !/^[a-f\d]{128}$/i.test(envelope.signature)) throw new UpdateFailure('signature');
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(envelope.payload), value => value.charCodeAt(0)); } catch { throw new UpdateFailure('invalid'); }
  const prefix = new TextEncoder().encode(UPDATE_CONTEXT), message = new Uint8Array(prefix.length + bytes.length); message.set(prefix); message.set(bytes, prefix.length);
  try { if (!await verifyAsync(hexBytes(envelope.signature), message, hexBytes(publicKey), { zip215: false })) throw new Error('Signature mismatch'); } catch { throw new UpdateFailure('signature'); }
  let manifest: UpdateManifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new UpdateFailure('invalid'); }
  if (!manifest || manifest.schema !== 1 || typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-z\d.-]+)?$/i.test(manifest.version) || !Number.isSafeInteger(manifest.versionCode) || manifest.versionCode < 1 || !Number.isFinite(Date.parse(manifest.publishedAt)) || !manifest.artifacts || typeof manifest.artifacts !== 'object') throw new UpdateFailure('invalid');
  if (manifest.channel !== undefined && manifest.channel !== 'stable' && manifest.channel !== 'beta') throw new UpdateFailure('invalid');
  const validNotes = (value: UpdateManifest['notes'] | undefined) => !!value && ['ru', 'en'].every(locale => { const notes = value[locale as 'ru' | 'en']; return Array.isArray(notes) && notes.length <= 100 && notes.every(line => typeof line === 'string' && line.length <= 2000); });
  if (!validNotes(manifest.notes) || manifest.desktopNotes !== undefined && !validNotes(manifest.desktopNotes)) throw new UpdateFailure('invalid');
  if (manifest.platforms !== undefined) {
    if (!manifest.platforms || typeof manifest.platforms !== 'object') throw new UpdateFailure('invalid');
    for (const [platform, target] of Object.entries(manifest.platforms)) {
      if (!['android', 'desktop'].includes(platform) || !target || typeof target.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[a-z\d.-]+)?$/i.test(target.version) || !Number.isSafeInteger(target.versionCode) || target.versionCode < 1 || target.versionCode > manifest.versionCode) throw new UpdateFailure('invalid');
    }
  }
  for (const [platform, artifact] of Object.entries(manifest.artifacts)) {
    if (!['android', 'linux-appimage', 'windows', 'windows-x64'].includes(platform) || !artifact || !/^[a-z\d][a-z\d._-]{0,180}$/i.test(artifact.filename) || !Number.isSafeInteger(artifact.size) || artifact.size <= 0 || artifact.size > 512 * 1024 * 1024 || !/^[a-f\d]{64}$/i.test(artifact.sha256) || !Array.isArray(artifact.urls) || !artifact.urls.length || artifact.urls.length > 12 || !artifact.urls.every(https)) throw new UpdateFailure('invalid');
  }
  if (!Object.keys(manifest.artifacts).length) throw new UpdateFailure('invalid');
  return manifest;
}
/**
 * The manifest as one platform sees it: its own version and changelog. Undefined when the release has
 * nothing for this platform yet.
 */
export function forPlatform(manifest: UpdateManifest, platform: UpdatePlatform): UpdateManifest | undefined {
  if (!manifest.artifacts[platform]) return undefined;
  const key = platform === 'android' ? 'android' : 'desktop';
  const notes = key === 'desktop' ? manifest.desktopNotes ?? manifest.notes : manifest.notes;
  if (!manifest.platforms) return { ...manifest, notes };
  const target = manifest.platforms[key];
  return target ? { ...manifest, version: target.version, versionCode: target.versionCode, notes } : undefined;
}
export function createUpdates(options: { http: HttpClient; installed: { version: string; versionCode: number }; platform: UpdatePlatform; receivePrereleases?: boolean; urls?: (feed: UpdateFeed) => readonly string[]; installer?: UpdateInstaller; storage?: Pick<Storage, 'getItem' | 'setItem'>; publicKey?: string }): UpdatesApi {
  let state: UpdateState = { phase: 'idle', downloaded: 0, total: 0 }, token = '', controller: AbortController | undefined;
  let receivePrereleases = options.receivePrereleases === true;
  // Ed25519 verification in JS is slow on phones; periodic checks usually fetch the same manifest.
  const verified = new Map<UpdateFeed, { text: string; manifest: UpdateManifest }>();
  // Keep the existing counters so opting out can return to the ordinary feed immediately.
  const highestKey = { stable: 'ss_update_highest_seen', beta: 'ss_update_highest_seen_beta' };
  const highest = { stable: 0, beta: 0 };
  for (const feed of ['stable', 'beta'] as const) {
    try {
      const saved = Number(options.storage?.getItem(highestKey[feed]));
      if (Number.isSafeInteger(saved) && saved > 0) highest[feed] = saved;
    } catch { /* The in-memory counter still guards this session. */ }
  }
  const listeners = new Set<(state: UpdateState) => void>();
  const publish = (value: UpdateState) => { state = value; for (const listener of listeners) listener(state); };

  async function readFeed(feed: UpdateFeed, signal: AbortSignal): Promise<{ source: string; manifest?: UpdateManifest } | { error: NonNullable<UpdateState['error']> }> {
    let error: NonNullable<UpdateState['error']> = 'network';
    const urls = options.urls?.(feed) ?? releaseFileUrls(`${feed}.json`);
    for (const url of [...new Set(urls)].slice(0, 12)) {
      if (signal.aborted) break;
      if (!https(url)) { error = 'invalid'; continue; }
      try {
        const headers = repositoryHeaders(url), text = await options.http.text(url, signal, headers ? { headers } : undefined);
        if (signal.aborted) break;
        const cached = verified.get(feed);
        const manifest = cached?.text === text ? cached.manifest : await verifyUpdate(text, options.publicKey);
        if (signal.aborted) break;
        if ((manifest.channel ?? 'stable') !== feed) throw new UpdateFailure('channel');
        if (manifest.versionCode < highest[feed]) throw new UpdateFailure('rollback');
        verified.set(feed, { text, manifest });
        if (manifest.versionCode > highest[feed]) {
          highest[feed] = manifest.versionCode;
          try { options.storage?.setItem(highestKey[feed], String(manifest.versionCode)); } catch { /* In-memory counter already updated. */ }
        }
        return { source: url, manifest: forPlatform(manifest, options.platform) };
      } catch (failure) { if (failure instanceof UpdateFailure) error = failure.code; }
    }
    return { error };
  }

  const api: UpdatesApi = {
    supported: !!options.installer, installed: options.installed, getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async setReceivePrereleases(enabled) {
      if (enabled === receivePrereleases) return;
      receivePrereleases = enabled;
      const active = ['downloading', 'ready', 'permission', 'installing'].includes(state.phase);
      // An ordinary update already in progress can finish under either preference.
      if (active && (enabled || state.manifest?.channel !== 'beta')) return;
      controller?.abort(); token = '';
      publish({ phase: 'idle', downloaded: 0, total: 0 });
      await api.check();
    },
    async check(checkOptions = {}) {
      if (['downloading', 'ready', 'permission', 'installing', 'checking'].includes(state.phase)) return;
      controller?.abort(); const current = controller = new AbortController();
      // A background check never flashes "checking" or replaces a known result with a network error.
      const before = state, silent = !!checkOptions.silent && ['available', 'current', 'behind'].includes(before.phase);
      if (!silent) publish({ phase: 'checking', downloaded: 0, total: 0 });
      const feeds: UpdateFeed[] = receivePrereleases ? ['stable', 'beta'] : ['stable'];
      const results = await Promise.all(feeds.map(feed => readFeed(feed, current.signal)));
      if (current.signal.aborted) return;
      const candidates = results.filter(result => 'source' in result);
      // Compare platform versions. Equal builds prefer the ordinary release, including a dual-published build.
      const newest = candidates.sort((a, b) => (b.manifest?.versionCode ?? 0) - (a.manifest?.versionCode ?? 0))[0];
      if (newest) {
        const manifest = newest.manifest;
        const difference = (manifest?.versionCode ?? options.installed.versionCode) - options.installed.versionCode;
        publish({ phase: difference > 0 ? 'available' : difference < 0 ? 'behind' : 'current', manifest, source: newest.source, downloaded: 0, total: manifest?.artifacts[options.platform]?.size ?? 0 });
        return;
      }
      if (silent) return;
      const errors = results.flatMap(result => 'error' in result ? [result.error] : []);
      publish({ phase: 'error', error: errors.find(error => error !== 'network') ?? 'network', downloaded: 0, total: 0 });
    },
    async download() {
      const manifest = state.manifest;
      if (!['available', 'error'].includes(state.phase) || !manifest || manifest.versionCode <= options.installed.versionCode || manifest.channel === 'beta' && !receivePrereleases) return;
      const artifact = manifest.artifacts[options.platform];
      if (!options.installer || !artifact) { publish({ ...state, phase: 'error', error: 'unsupported' }); return; }
      controller?.abort(); const current = controller = new AbortController(); token = '';
      publish({ ...state, phase: 'downloading', downloaded: 0, total: artifact.size, error: undefined });
      try {
        const downloadedToken = await options.installer.download(artifact, bytes => { if (!current.signal.aborted) publish({ ...state, downloaded: Math.min(artifact.size, Math.max(0, bytes)) }); }, current.signal, manifest.versionCode);
        if (!current.signal.aborted) { token = downloadedToken; publish({ ...state, phase: 'ready', downloaded: artifact.size }); }
      }
      catch { if (!current.signal.aborted) publish({ ...state, phase: 'error', error: 'download' }); }
    },
    async install() {
      if (!options.installer || !token || !['ready', 'permission'].includes(state.phase) || state.manifest?.channel === 'beta' && !receivePrereleases) return;
      controller?.abort(); const current = controller = new AbortController();
      publish({ ...state, phase: 'installing', error: undefined });
      try { const result = await options.installer.install(token); if (!current.signal.aborted) publish({ ...state, phase: result === 'permission' ? 'permission' : 'ready' }); }
      catch { if (!current.signal.aborted) publish({ ...state, phase: 'error', error: 'install' }); }
    },
    cancel() {
      controller?.abort(); token = '';
      const code = state.manifest?.versionCode;
      const phase = code === undefined ? 'idle' : code > options.installed.versionCode ? 'available' : code < options.installed.versionCode ? 'behind' : 'current';
      publish({ ...state, phase, error: undefined, downloaded: 0 });
    },
  };
  return api;
}
