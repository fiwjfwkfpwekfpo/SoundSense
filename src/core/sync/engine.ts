import type { LibraryApi, SettingsApi } from '../api';
import type { Track, SettingValue } from '../types';
import { after, digest, fingerprint, isGone, mergeLists, newerHere, normalizeCode, pairingCode, prune, remoteWins, stamp } from './merge';
import type { Meta, Stamp } from './merge';
/*
 * Device-to-device sync (SPEC §9, "напрямую"). Devices of one group meet through a signalling
 * server and then talk directly (WebRTC data channel, see src/platform/sync/sync-transport.ts).
 * A pairing code (8 characters, 5 minutes) hands the group key to a new device; every connection
 * then proves it knows the key (HMAC challenge) before anything else is accepted.
 * On connect the devices compare one digest per collection and exchange only what differs;
 * while connected every change is pushed at once. Each item is merged on its own (merge.ts).
 */
export type Collection = 'likes' | 'playlists' | 'history' | 'settings' | 'stats' | 'trims' | 'replacements';
export type SyncCategory = Exclude<Collection, 'replacements'> | 'theme' | 'playing';
export const syncCategories: readonly SyncCategory[] = ['likes','playlists','history','stats','trims','settings','theme','playing'];
const themeKey = (key:string) => /^(appearance|motion)/.test(key);
const COLLECTIONS: readonly Collection[] = ['likes', 'playlists', 'history', 'settings', 'stats', 'trims', 'replacements'];
/** Fingerprint slot of a like tombstone the user made by hand; the only removal other devices adopt. */
export const USER_REMOVAL = 'u';
const MASS_REMOVAL = 50;
const STORAGE_KEY = 'ss_sync_v1', LINK_TTL = 5 * 60_000, KEEP_TOMBSTONES = 120 * 86_400_000, BATCH = 80, REDIAL = 15_000, PING = 15_000, DEAD = 40_000, HANDSHAKE = 10_000, WATCH = 5_000, BACKOFF = 5_000, BACKOFF_MAX = 60_000, DIAL_MAX = 10 * 60_000, SEEK = 5;

export interface RemoteChanges {
  tracks?: readonly Track[];
  liked?: { add: readonly string[]; remove: readonly string[]; /** When each added like was made on its device. */ at?: Readonly<Record<string, number>> };
  playlists?: { upsert: readonly { id: string; title: string; trackIds: readonly string[] }[]; remove: readonly string[] };
  history?: readonly string[];
  /** Tracks that exist only on this device (local files) and are never sent. */
  deviceOnly?(trackId: string): boolean;
}
export interface SyncConnection { readonly peer: string; send(message: unknown): void; onMessage(listener: (message: unknown) => void): void; onClose(listener: () => void): void; close(): void }
export interface SyncEndpoint {
  connect(target: string): Promise<SyncConnection>; onConnection(listener: (connection: SyncConnection) => void): void;
  /** The signalling identity is gone for good (server dropped it, peer destroyed): the engine opens a new one. */
  onClose?(listener: () => void): void;
  /** The app or the network came back: find out now whether the signalling still answers. */
  check?(): void;
  /** For the debug screen: every signalling server and whether it is connected. */
  inspect?(): readonly SignalServer[];
  close(): void;
}
export interface SignalServer { name: string; connected: boolean; /** When it last answered. */ seen?: number }
/** For the debug screen. */
export interface SyncInspection {
  servers: readonly SignalServer[];
  devices: readonly { id: string; name: string; connected: boolean; since?: number; ping?: number; fails: number; retryIn?: number; error?: string }[];
  items: Readonly<Partial<Record<Collection, number>>>;
}
/** Opens a signalling identity (`ss-…`); resolves once the server accepted it. */
export type OpenEndpoint = (id: string) => Promise<SyncEndpoint>;

export interface SyncDevice { id: string; name: string; kind: 'desktop' | 'phone' | 'web'; online: boolean; lastSeen?: number; playing?: NowPlaying }
export interface NowPlaying { track: Track; position: number; playing: boolean; at: number }
export interface SyncState {
  categories: Partial<Record<SyncCategory,boolean>>;
  linked: boolean; device: { id: string; name: string; kind: SyncDevice['kind'] }; devices: readonly SyncDevice[];
  linking?: { code: string; until: number } | { error: string };
  joining?: { busy: true } | { error: string };
  lastSync?: number; connecting: boolean;
}
export interface SyncApi {
  getSnapshot(): SyncState; subscribe(listener: (state: SyncState) => void): () => void;
  setCategory(category:SyncCategory, enabled:boolean):void;
  /** Shows a pairing code; another device enters it to join this device's group. */
  showCode(): Promise<void>; stopCode(): void;
  join(code: string): Promise<void>;
  unlink(deviceId: string): void; leave(): void; rename(name: string): void;
  /** Plays here what another device is playing, from the same position. */
  continueFrom(deviceId: string): void;
  /** The network or the app came back: redial now instead of waiting for the next retry. */
  nudge(): void;
  inspect(): SyncInspection;
  dispose(): void;
}
interface Member { name: string; kind: SyncDevice['kind']; t: number; del?: boolean }
interface Saved { categories?:Partial<Record<SyncCategory,boolean>>; seen?: Record<string, number>; device: { id: string; name: string; kind: SyncDevice['kind'] }; group?: { id: string; secret: string }; members: Record<string, Member>; meta: Partial<Record<Collection, Record<string, Stamp>>>; lastSync?: number;
  /** Tracks of a playlist before it was edited with no device around: edits made on both sides are then put together. */
  base?: Record<string, readonly string[]> }
interface Options {
  library: Pick<LibraryApi, 'getSnapshot' | 'subscribe' | 'getTrack'> & { applyRemote?: LibraryApi['applyRemote']; userUnlikes?: LibraryApi['userUnlikes'] };
  settings: Pick<SettingsApi, 'getSnapshot' | 'subscribe' | 'setMany'>;
  /** Setting keys that follow the user across devices (schema `sync: true`). */
  syncedSettings(): readonly string[];
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  open: OpenEndpoint;
  device: { name: string; kind: SyncDevice['kind'] };
  nowPlaying?(): Omit<NowPlaying, 'at'> | null;
  subscribePlayer?(listener: () => void): () => void;
  play?(track: Track, position: number, playing: boolean): void;
  /** Another version was chosen for a track on another device. */
  replace?(trackId: string, version: Track): void;
  now?(): number;
  diagnostics?: import('../diagnostics/diagnostics').DiagnosticsApi;
  /** Parts cut out of tracks. */
  trims?: Pick<import('../library/trims').TrimsApi, 'getSnapshot' | 'applyRemote' | 'subscribe'>;
  /** Listening stats: one chunk of listens per device and day. Every device writes only its own chunks. */
  stats?: Pick<import('../library/stats').StatsApi, 'syncValues' | 'applyRemote' | 'subscribe'>;
}
const hex = (count: number) => [...crypto.getRandomValues(new Uint8Array(count))].map(value => value.toString(16).padStart(2, '0')).join('');
async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))].map(value => value.toString(16).padStart(2, '0')).join('');
}
/** A track is synced unless it exists only as a local file on this device. */
const syncable = (track: Track | undefined): track is Track => !!track && track.sources.some(source => source.kind !== 'local');
/** What another device needs to know about a track (no paths, download state or local files). */
const portable = (track: Track): Track => ({ ...track, sources: track.sources.filter(source => source.kind !== 'local'), liked: false, likedAt: undefined, downloaded: false });
type Message = { t: string; [key: string]: unknown };

export function createSync(options: Options): SyncApi {
  const log = (event: string, data: Record<string, unknown> = {}, level: 'info' | 'warn' = 'info') => options.diagnostics?.record('sync', event, data, level);
  const short = (id?: string) => id?.slice(0, 6);
  const now = options.now ?? Date.now;
  let saved: Saved;
  try { saved = JSON.parse(options.storage?.getItem(STORAGE_KEY) ?? 'null'); } catch { saved = undefined as unknown as Saved; }
  if (!saved?.device?.id) saved = { device: { id: hex(8), ...options.device }, members: {}, meta: {} };
  saved.device = { ...saved.device, kind: options.device.kind };
  let persistTimer: ReturnType<typeof setTimeout> | undefined;
  const write = () => { clearTimeout(persistTimer); persistTimer = undefined; try { options.storage?.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* Kept in memory. */ } };
  const persist = () => { clearTimeout(persistTimer); persistTimer = setTimeout(write, 500); };
  const listeners = new Set<(state: SyncState) => void>();
  const peers = new Map<string, { connection: SyncConnection; authed: boolean; nonce: string; remote?: string; outgoing: boolean; seen: number; since: number; pinged: number; answered: number; ping?: number }>();
  /** Per device: how many dials failed in a row and when the next one is allowed. */
  const dialing = new Map<string, { fails: number; next: number; busy: boolean; error?: string }>();
  const presence = new Map<string, NowPlaying>();
  let endpoint: SyncEndpoint | undefined, opening: Promise<void> | undefined, linkEndpoint: SyncEndpoint | undefined, linkTimer: ReturnType<typeof setTimeout> | undefined;
  let linking: SyncState['linking'], joining: SyncState['joining'], disposed = false, applying = false, redial: ReturnType<typeof setInterval> | undefined, watcher: ReturnType<typeof setInterval> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined, attempts = 0;
  const enabled = (category:SyncCategory | Collection) => saved.categories?.[category as SyncCategory] !== false;
  const active = (collection:Collection) => collection === 'replacements' || enabled(collection) || collection === 'settings' && enabled('theme');
  const include = (collection:Collection, key:string) => enabled(collection === 'settings' && themeKey(key) ? 'theme' : collection);
  let state = build();
  function build(): SyncState {
    const devices = Object.entries(saved.members).filter(([id, member]) => id !== saved.device.id && !member.del).map(([id, member]) => {
      const peer = [...peers.values()].find(value => value.authed && value.remote === id);
      return { id, name: member.name, kind: member.kind, online: !!peer, lastSeen: peer ? now() : saved.seen?.[id], ...(enabled('playing') && presence.get(id) ? { playing: presence.get(id)! } : {}) };
    });
    return {categories:saved.categories ?? {}, linked: !!saved.group, device: saved.device, devices, ...(linking ? { linking } : {}), ...(joining ? { joining } : {}), ...(saved.lastSync ? { lastSync: saved.lastSync } : {}), connecting: !!opening };
  }
  const publish = () => { state = build(); for (const listener of listeners) listener(state); };

  // ---------- local values ----------
  function values(collection: Collection): ReadonlyMap<string, unknown> {
    const library = options.library.getSnapshot();
    // The value of a like is when it was made, so every device orders "Liked" the same way.
    if (collection === 'likes') return new Map(library.tracks.filter(track => track.liked && syncable(track)).map(track => [track.id, track.likedAt ?? 1]));
    if (collection === 'playlists') return new Map(library.playlists.filter(playlist => playlist.kind === 'playlist').map(playlist => [playlist.id, { title: playlist.title, trackIds: playlist.trackIds.filter(id => syncable(options.library.getTrack(id))) }]));
    if (collection === 'history') return new Map(library.history.filter(id => syncable(options.library.getTrack(id))).map(id => [id, 1]));
    if (collection === 'stats') return options.stats?.syncValues(saved.device.id) ?? new Map();
    // Cuts of a track this device does not have yet are passed on as well.
    if (collection === 'trims') return new Map(Object.entries(options.trims?.getSnapshot() ?? {}).filter(([id]) => { const track = options.library.getTrack(id); return !track || syncable(track); }));
    if (collection === 'replacements') return new Map(library.tracks.filter(track => track.replacedAt && syncable(track)).map(track => [track.id, track.replacedAt]));
    const settings = options.settings.getSnapshot();
    return new Map(options.syncedSettings().filter(key => key in settings).map(key => [key, settings[key]]));
  }
  let lastTop = options.library.getSnapshot().history[0];
  /*
   * A like may disappear here for many reasons: the user removed it, a reimport replaced the
   * track, storage failed to load, a bug. Only the first one may spread to other devices.
   * Removals the library recorded as the user's own become tombstones marked USER_REMOVAL;
   * any other disappearance keeps the like in sync and is restored here when the track exists.
   */
  function guardLikes(before: Record<string, Stamp>, next: Record<string, Stamp>, time: number) {
    const manual = options.library.userUnlikes?.() ?? {}, restore: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      const old = before[key];
      if (!isGone(value) || !old || isGone(old)) continue;
      if (manual[key]) { next[key] = [after(time, old), USER_REMOVAL, 1]; continue; }
      next[key] = old;
      const track = options.library.getTrack(key);
      if (track && !track.liked && syncable(track)) restore.push(key);
    }
    if (!restore.length) return;
    options.diagnostics?.record('sync', 'likes.restored', { count: restore.length }, 'warn');
    if (!applying && options.library.applyRemote) queueMicrotask(() => { if (!disposed) options.library.applyRemote?.({ liked: { add: restore, remove: [] } }); });
  }
  /**
   * Only the user gives and removes likes. A like that merely looks different (its time was settled with another
   * device, an update writes it down differently) keeps its old stamp: a new one would beat a removal made
   * elsewhere meanwhile. At startup the library may also be older than the stamps: a like from before its removal is dropped.
   */
  function stampLikes(before: Meta, current: ReadonlyMap<string, unknown>, time: number, startup: boolean): Record<string, Stamp> {
    const next = stamp(before, current, time), stale: string[] = [];
    for (const [key, value] of current) {
      const old = before[key], made = typeof value === 'number' ? value : 1;
      if (old && !isGone(old)) next[key] = [old[0], next[key]![1]];
      else if (startup && !old) next[key] = [Math.min(time, made), next[key]![1]];
      else if (startup && old && old[1] === USER_REMOVAL && made <= old[0]) { next[key] = old; stale.push(key); }
    }
    if (stale.length && options.library.applyRemote) {
      log('likes.stale', { count: stale.length }, 'warn');
      queueMicrotask(() => { if (!disposed) options.library.applyRemote?.({ liked: { add: [], remove: stale } }); });
    }
    return next;
  }
  /** What a collection is made of: while it stays the same, there is nothing to fingerprint. */
  function sources(collection: Collection): readonly unknown[] {
    if (collection === 'stats') return [options.stats?.syncValues(saved.device.id)];
    if (collection === 'trims') return [options.trims?.getSnapshot()];
    if (collection === 'settings') { const settings = options.settings.getSnapshot(); return options.syncedSettings().map(key => settings[key]); }
    const { tracks, playlists, history } = options.library.getSnapshot();
    return collection === 'likes' || collection === 'replacements' ? [tracks] : collection === 'playlists' ? [tracks, playlists] : [tracks, history];
  }
  /** Playlists as last seen, to know what an edit started from. */
  let lists: ReadonlyMap<string, unknown> = new Map();
  const listOf = (value: unknown) => (value as { trackIds?: readonly string[] } | undefined)?.trackIds;
  function keepBase(before: Meta | undefined, next: Meta, current: ReadonlyMap<string, unknown>) {
    const alone = !applying && !authed().length;
    if (alone) for (const [key, value] of Object.entries(next)) {
      const known = before?.[key], list = listOf(lists.get(key));
      if (list && known && !isGone(known) && !isGone(value) && known[1] !== value[1] && !saved.base?.[key]) saved.base = { ...saved.base, [key]: list };
    }
    lists = current;
  }
  function dropBase(keys: readonly string[]) { if (saved.base) { for (const key of keys) delete saved.base[key]; persist(); } }
  const stamped = new Map<Collection, { meta: unknown; from: readonly unknown[] }>();
  /**
   * Restamps changed items; returns what changed since the last look, per collection.
   * At `startup` a missing item was not removed by the user: the app was closed before the library reached
   * the disk. It is forgotten instead of buried, so the other devices send it again.
   */
  function restamp(startup = false): Partial<Record<Collection, string[]>> {
    const time = now(), changed: Partial<Record<Collection, string[]>> = {}; let touched = false;
    for (const collection of COLLECTIONS) {
      if (!active(collection)) continue;
      const from = sources(collection), last = stamped.get(collection);
      if (last && last.meta === saved.meta[collection] && last.from.length === from.length && last.from.every((value, index) => value === from[index])) continue;
      const current = values(collection); let before = saved.meta[collection];
      if (startup && before) {
        const manual = collection === 'likes' ? options.library.userUnlikes?.() ?? {} : {}, all = Object.entries(before);
        const kept = all.filter(([key, value]) => isGone(value) || current.has(key) || manual[key] || collection === 'likes' && !!options.library.getTrack(key));
        if (kept.length < all.length && collection !== 'history') log('items.missing', { collection, count: all.length - kept.length }, 'warn');
        before = Object.fromEntries(kept);
      }
      let next: Record<string, Stamp>;
      if (collection === 'history') {
        // History is ordered by play time. Entries that fall off the end are not "removed".
        const order = [...current.keys()];
        next = stamp(before && Object.fromEntries(Object.entries(before).filter(([key]) => current.has(key))), current, time, key => 1 + (order.length - order.indexOf(key)));
        const top = order[0]; if (before && top && top !== lastTop && !applying) next[top] = [after(time, before[top]), fingerprint(1)];
        lastTop = top;
      } else {
        // A setting that came with an update holds its default: it must not win over a choice made elsewhere.
        if (collection === 'settings' && before) before = { ...Object.fromEntries([...current].filter(([key]) => !before![key]).map(([key, value]) => [key, [1, fingerprint(value)] as const])), ...before };
        next = prune(collection === 'likes' && before ? stampLikes(before, current, time, startup) : stamp(before, current, time), time, KEEP_TOMBSTONES);
      }
      if (collection === 'playlists') keepBase(before, next, current);
      if (collection === 'likes' && before) guardLikes(before, next, time);
      const keys = Object.keys(next).filter(key => !before || before[key]?.[0] !== next[key]![0] || before[key]?.[1] !== next[key]![1]);
      if (keys.length && before) changed[collection] = keys;
      if (keys.length || !before || Object.keys(saved.meta[collection] ?? {}).length !== Object.keys(next).length) touched = true;
      saved.meta[collection] = next; stamped.set(collection, { meta: next, from });
    }
    if (touched) persist();
    return changed;
  }

  // ---------- messages ----------
  const authed = () => [...peers.values()].filter(peer => peer.authed);
  function entries(collection: Collection, keys: readonly string[]) {
    const meta = saved.meta[collection] ?? {}, current = values(collection), tracks = new Map<string, Track>();
    const out: Record<string, { m: Stamp; v?: unknown }> = {};
    for (const key of keys) {
      const m = meta[key]; if (!m) continue;
      if (!include(collection,key)) continue;
      out[key] = isGone(m) ? { m } : { m, v: current.get(key) };
      const ids = collection === 'playlists' ? (current.get(key) as { trackIds?: string[] } | undefined)?.trackIds ?? [] : ['settings', 'stats', 'trims'].includes(collection) ? [] : [key];
      for (const id of ids) { const track = options.library.getTrack(id); if (syncable(track)) tracks.set(id, portable(track)); }
    }
    return { entries: out, tracks: [...tracks.values()] };
  }
  /** Sends items in small batches: a data channel message must stay well below 256 KB. */
  function sendItems(connections: readonly SyncConnection[], collection: Collection, keys: readonly string[]) {
    // A day of listens weighs much more than a like.
    const size = collection === 'stats' ? 8 : BATCH;
    if (collection === 'playlists' && connections.length) dropBase(keys);
    for (let index = 0; index < keys.length; index += size) {
      const batch = entries(collection, keys.slice(index, index + size));
      if (!Object.keys(batch.entries).length) continue;
      for (const connection of connections) connection.send({ t: 'items', collection, ...batch });
    }
    if (keys.length) log('items.sent', { collection, count: keys.length, peers: connections.length });
  }
  const hashes = () => Object.fromEntries(COLLECTIONS.filter(active).map(collection => [collection, digest(saved.meta[collection] ?? {})]));
  function mergeMembers(remote: unknown): void {
    if (!remote || typeof remote !== 'object') return;
    let changed = false;
    for (const [id, member] of Object.entries(remote as Record<string, Member>)) {
      if (!member || typeof member.t !== 'number' || typeof member.name !== 'string') continue;
      const local = saved.members[id];
      if (!local || member.t > local.t) { saved.members[id] = { name: member.name.slice(0, 60), kind: member.kind, t: member.t, ...(member.del ? { del: true } : {}) }; changed = true; }
    }
    if (!changed) return;
    persist();
    if (saved.members[saved.device.id]?.del) { forget(); return; }
    for (const [key, peer] of peers) if (peer.remote && saved.members[peer.remote]?.del) { peer.connection.close(); peers.delete(key); }
    publish();
  }
  function apply(collection: Collection, received: Record<string, { m: Stamp; v?: unknown }>, tracks: readonly Track[]) {
    if (!active(collection)) return;
    const meta = { ...(saved.meta[collection] ?? {}) }, valid = new Map(tracks.filter(track => track && typeof track.id === 'string' && Array.isArray(track.sources)).map(track => [track.id, track]));
    const known = (id: string) => !!options.library.getTrack(id) || valid.has(id);
    const changes: RemoteChanges = { tracks: [...valid.values()], deviceOnly: id => !syncable(options.library.getTrack(id)) };
    let ignored = 0;
    const likeTimes: Record<string, number> = {}, versions: Track[] = [];
    const own = collection === 'playlists' && saved.base ? values('playlists') : undefined;
    const add: string[] = [], remove: string[] = [], upsert: { id: string; title: string; trackIds: string[] }[] = [], removed: string[] = [], settings: Record<string, SettingValue> = {}, chunks: Record<string, unknown> = {}, trims: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(received)) {
      if (!entry || !include(collection,key) || ['__proto__','constructor','prototype'].includes(key) || collection === 'playlists' && key === 'liked') continue;
      const {m,v} = entry;
      if (!Array.isArray(m) || typeof m[0] !== 'number') continue;
      // A like both devices hold keeps its earliest time, whichever stamp is newer: the devices agree in one exchange.
      if (collection === 'likes' && !isGone(m) && typeof v === 'number' && Number.isFinite(v) && v > 1) {
        const local = options.library.getTrack(key);
        if (local?.liked && v < (local.likedAt ?? Infinity)) { likeTimes[key] = v; if (!add.includes(key)) add.push(key); }
      }
      if (!remoteWins(meta[key], m)) continue;
      if (collection === 'stats') {
        // This device's own listens are kept here; a stale copy coming back is answered with ours.
        if (isGone(m) || key.startsWith(`${saved.device.id}:`) || !options.stats) continue;
        chunks[key] = v; continue;
      }
      // Only removals a user made by hand are adopted; unmarked tombstones (older versions, lost data) are ignored.
      if (collection === 'likes' && isGone(m) && m[1] !== USER_REMOVAL) {
        // Not liked here either: agree, so the devices stop comparing it at every meeting.
        if (!options.library.getTrack(key)?.liked) meta[key] = m; else ignored++;
        continue;
      }
      if (collection === 'replacements') {
        const track = options.library.getTrack(key), version = valid.get(key);
        if (isGone(m) || typeof v !== 'number' || !track || !version?.sources.length || version.replacedAt !== v || v <= (track.replacedAt ?? 0) || !options.replace) continue;
        versions.push(version); meta[key] = m; continue;
      }
      if (collection === 'likes' || collection === 'history') { if (!isGone(m) && !known(key)) continue; if (collection === 'likes') { if (isGone(m)) remove.push(key); else if (!add.includes(key)) add.push(key); if (typeof v === 'number' && Number.isFinite(v) && v > 1) likeTimes[key] = v; } }
      if (collection === 'playlists') {
        if (isGone(m)) removed.push(key);
        else { const value = v as { title?: unknown; trackIds?: unknown }; if (typeof value?.title !== 'string' || !Array.isArray(value.trackIds)) continue; const incoming = value.trackIds.filter((id): id is string => typeof id === 'string' && known(id)), base = saved.base?.[key], mine = listOf(own?.get(key)); upsert.push({ id: key, title: value.title.slice(0, 160), trackIds: base && mine ? mergeLists(base, mine, incoming) : incoming }); }
        dropBase([key]);
      }
      if (collection === 'trims') { if (!options.trims) continue; trims[key] = isGone(m) ? null : v; }
      if (collection === 'settings') { if (isGone(m) || !options.syncedSettings().includes(key) || typeof v !== typeof options.settings.getSnapshot()[key]) continue; settings[key] = v as SettingValue; }
      meta[key] = m;
    }
    if (ignored) options.diagnostics?.record('sync', 'likes.unmarkedRemovalIgnored', { count: ignored }, 'warn');
    if (collection === 'stats' && Object.keys(chunks).length) for (const key of options.stats!.applyRemote(chunks, saved.device.id)) meta[key] = received[key]!.m;
    // A batch that would wipe a large part of the likes at once is held back, whatever its marks say.
    const likedNow = collection === 'likes' ? options.library.getSnapshot().tracks.filter(track => track.liked).length : 0;
    if (collection === 'likes' && remove.length > MASS_REMOVAL && remove.length > likedNow * .2) {
      options.diagnostics?.record('sync', 'likes.massRemovalBlocked', { count: remove.length, liked: likedNow }, 'warn');
      for (const key of remove) { if (saved.meta[collection]?.[key]) meta[key] = saved.meta[collection]![key]!; else delete meta[key]; }
      remove.length = 0;
    }
    saved.meta[collection] = meta;
    if (collection === 'likes' && (add.length || remove.length)) changes.liked = { add: add.sort((a, b) => (meta[b]?.[0] ?? 0) - (meta[a]?.[0] ?? 0)), remove, at: Object.fromEntries(add.flatMap(key => likeTimes[key] ? [[key, likeTimes[key]]] : (meta[key]?.[0] ?? 0) > 1 ? [[key, meta[key]![0]]] : [])) };
    if (collection === 'playlists' && (upsert.length || removed.length)) changes.playlists = { upsert, remove: removed };
    if (collection === 'history') changes.history = Object.entries(meta).filter(([key, value]) => !isGone(value) && known(key)).sort((a, b) => b[1][0] - a[1][0]).map(([key]) => key).slice(0, 100);
    // The library writes a removed like at once: the reason has to be on the disk before it, or it looks like a loss.
    if (remove.length) write();
    applying = true;
    try {
      if (collection === 'settings') { if (Object.keys(settings).length) options.settings.setMany(settings); }
      else if (versions.length) for (const version of versions) options.replace!(version.id, version);
      else if (collection === 'trims') { if (Object.keys(trims).length) options.trims?.applyRemote(trims); }
      else if (changes.liked || changes.playlists || changes.history && fingerprint(changes.history) !== fingerprint(options.library.getSnapshot().history.filter(id => syncable(options.library.getTrack(id))))) options.library.applyRemote?.(changes);
      // Adopted stamps already match. What differs (an earlier like time kept here) is a local edit: send it back.
      const edited = restamp(), connections = authed().map(peer => peer.connection);
      if (connections.length) for (const [name, keys] of Object.entries(edited)) if (keys?.length) sendItems(connections, name as Collection, keys);
    } finally { applying = false; }
    saved.lastSync = now(); persist(); publish();
  }
  async function receive(key: string, raw: unknown) {
    const peer = peers.get(key); if (!peer || !raw || typeof raw !== 'object' || !saved.group) return;
    const message = raw as Message;
    peer.seen = now();
    if (message.t === 'hello') {
      if (message.group !== saved.group.id || typeof message.id !== 'string' || typeof message.nonce !== 'string') { log('hello.rejected', { device: short(String(message.id)), otherGroup: message.group !== saved.group.id }, 'warn'); peer.connection.close(); return; }
      peer.remote = message.id;
      peer.connection.send({ t: 'proof', mac: await hmac(saved.group.secret, `${message.nonce}|${saved.device.id}`) });
      return;
    }
    if (message.t === 'proof') {
      if (!peer.remote || message.mac !== await hmac(saved.group.secret, `${peer.nonce}|${peer.remote}`)) { options.diagnostics?.record('sync', 'proof.rejected', {}, 'warn'); peer.connection.close(); return; }
      if (saved.members[peer.remote]?.del) {
        // Removed while it was away: it learns that now and leaves the group.
        log('peer.removed', { device: short(peer.remote) }); peer.connection.send({ t: 'members', members: saved.members });
        setTimeout(() => { peers.delete(key); peer.connection.close(); }, 1500); return;
      }
      // Both devices may dial at once. Both keep the connection opened by the smaller device id.
      const smaller = saved.device.id < peer.remote ? saved.device.id : peer.remote;
      const keep = (value: { outgoing: boolean }) => (value.outgoing ? saved.device.id : peer.remote) === smaller;
      for (const [other, value] of peers) if (other !== key && value.remote === peer.remote && value.authed) {
        // An older link the other side dials around is broken for it: take the new one. Rule by id only for simultaneous dials.
        const stale = now() - value.since > HANDSHAKE * 2;
        if (!stale && keep(value) && !keep(peer)) { log('peer.duplicate', { device: short(peer.remote) }); peer.connection.close(); peers.delete(key); return; }
        value.connection.close(); peers.delete(other);
      }
      peer.authed = true; peer.answered = now(); dialing.delete(peer.remote); saved.seen = { ...saved.seen, [peer.remote]: now() }; persist(); publish();
      log('peer.connected', { device: short(peer.remote), name: saved.members[peer.remote]?.name, outgoing: peer.outgoing });
      peer.connection.send({ t: 'digest', members: saved.members, hashes: hashes() });
      const playing = enabled('playing') && options.nowPlaying?.(); if (playing && syncable(playing.track)) peer.connection.send({ t: 'now', ...playing, track: portable(playing.track), at: now() });
      return;
    }
    if (!peer.authed) return;
    if (message.t === 'ping') { peer.connection.send({ t: 'pong' }); return; }
    if (message.t === 'pong') { peer.answered = now(); peer.ping = peer.answered - peer.pinged; return; }
    // An edit made a moment ago is noted first: otherwise what arrives would be taken for newer.
    if (changeTimer && ['digest', 'meta', 'items'].includes(message.t)) note();
    if (message.t === 'digest') {
      mergeMembers(message.members);
      const theirs = (message.hashes ?? {}) as Record<string, string>, differs = COLLECTIONS.filter(collection => active(collection) && theirs[collection] !== undefined && theirs[collection] !== digest(saved.meta[collection] ?? {}));
      log('digest.received', { device: short(peer.remote), differs });
      for (const collection of differs) peer.connection.send({ t: 'meta', collection, meta: saved.meta[collection] ?? {} });
      if (!differs.length) { saved.lastSync = now(); persist(); publish(); }
    } else if (message.t === 'meta' && COLLECTIONS.includes(message.collection as Collection)) {
      const collection = message.collection as Collection;
      sendItems([peer.connection], collection, newerHere(saved.meta[collection] ?? {}, (message.meta ?? {}) as Meta));
    } else if (message.t === 'items' && COLLECTIONS.includes(message.collection as Collection) && message.entries && typeof message.entries === 'object') {
      log('items.received', { device: short(peer.remote), collection: message.collection, count: Object.keys(message.entries).length });
      apply(message.collection as Collection, message.entries as Record<string, { m: Stamp; v?: unknown }>, Array.isArray(message.tracks) ? message.tracks as Track[] : []);
    } else if (message.t === 'members') mergeMembers(message.members);
    else if (message.t === 'now' && peer.remote && enabled('playing')) {
      const track = message.track as Track | undefined;
      if (track && typeof track.id === 'string' && Array.isArray(track.sources)) presence.set(peer.remote, { track, position: Number(message.position) || 0, playing: !!message.playing, at: now() });
      else presence.delete(peer.remote);
      publish();
    }
  }
  function attach(connection: SyncConnection, outgoing = false) {
    if (!saved.group) { connection.close(); return; }
    const key = `${connection.peer}#${hex(4)}`, nonce = hex(16);
    const time = now();
    peers.set(key, { connection, authed: false, nonce, outgoing, seen: time, since: time, pinged: time, answered: time });
    // Messages are handled one after another: checking a proof is async, and the digest that
    // follows it must not be looked at before the connection counts as trusted.
    let queue = Promise.resolve();
    connection.onMessage(message => { queue = queue.then(() => receive(key, message)).catch(error => options.diagnostics?.record('sync', 'message.failed', { error: String(error) }, 'warn')); });
    connection.onClose(() => { const peer = peers.get(key); if (peer?.authed && peer.remote) { saved.seen = { ...saved.seen, [peer.remote]: now() }; persist(); } if (peer) log('peer.closed', { device: short(peer.remote), authed: peer.authed, seconds: Math.round((now() - peer.since) / 1000) }); peers.delete(key); if (peer?.remote) presence.delete(peer.remote); publish(); });
    connection.send({ t: 'hello', id: saved.device.id, group: saved.group.id, nonce });
  }
  const peerId = (device: string) => `ss-${saved.group!.id}-${device}`;
  /** Dials every known device that is not connected; failures back off per device (10 s … 10 min).
   *  An absent device dials by itself as soon as it is back, so there is no hurry here. */
  function dial(force = false) {
    if (!endpoint || !saved.group) return;
    const current = endpoint;
    for (const [id, member] of Object.entries(saved.members)) {
      if (id === saved.device.id || member.del || [...peers.values()].some(peer => peer.remote === id)) continue;
      const info = dialing.get(id) ?? { fails: 0, next: 0, busy: false }; dialing.set(id, info);
      if (info.busy || (!force && now() < info.next)) continue;
      info.busy = true;
      void current.connect(peerId(id)).then(connection => { info.fails = 0; info.next = 0; if (endpoint === current) attach(connection, true); else connection.close(); })
        .catch(error => { info.fails++; info.error = error instanceof Error ? error.message : String(error); info.next = now() + Math.min(DIAL_MAX, BACKOFF * 2 ** info.fails); if (info.fails <= 3 || info.fails % 10 === 0) log('dial.failed', { device: short(id), fails: info.fails, error: String(error) }); })
        .finally(() => { info.busy = false; });
    }
  }
  /** Drops connections that went silent (sleep, lost network) or never finished the handshake, and pings the rest. */
  function watch() {
    const time = now(); let dropped = false;
    for (const [key, peer] of peers) {
      // A link can break one way: messages still arrive, but ours are lost. Only answers to our pings prove it works.
      if (time - peer.seen > DEAD || peer.authed && time - peer.answered > DEAD + PING || (!peer.authed && time - peer.since > HANDSHAKE)) {
        peers.delete(key); if (peer.remote) presence.delete(peer.remote); dropped = true;
        options.diagnostics?.record('sync', peer.authed ? 'peer.silent' : 'handshake.timeout', {}, 'warn');
        try { peer.connection.close(); } catch { /* Already gone. */ }
      } else if (peer.authed && time - peer.pinged >= PING) { peer.pinged = time; peer.connection.send({ t: 'ping' }); }
    }
    if (dropped) { publish(); dial(); }
  }
  /** Opens a new signalling identity later: 5 s, 10 s, 20 s … 60 s. */
  function retry() {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { retryTimer = undefined; opening = undefined; start(); }, Math.min(BACKOFF_MAX, BACKOFF * 2 ** attempts++));
  }
  function start() {
    if (endpoint || opening || !saved.group || disposed) return;
    publish();
    opening = options.open(peerId(saved.device.id)).then(value => {
      if (disposed || !saved.group) { value.close(); return; }
      endpoint = value; attempts = 0;
      log('endpoint.opened', { devices: Object.values(saved.members).filter(member => !member.del).length });
      value.onClose?.(() => { if (endpoint !== value) return; options.diagnostics?.record('sync', 'endpoint.closed', {}, 'warn'); stop(); publish(); retry(); });
      endpoint.onConnection(connection => attach(connection)); dial();
      redial = setInterval(() => dial(), REDIAL); watcher = setInterval(watch, WATCH);
    }).catch(error => { options.diagnostics?.record('sync', 'open.failed', { error: String(error) }, 'warn'); retry(); })
      .finally(() => { if (endpoint) opening = undefined; publish(); });
  }
  function stop() { clearInterval(redial); clearInterval(watcher); clearTimeout(retryTimer); retryTimer = undefined; dialing.clear(); for (const peer of peers.values()) peer.connection.close(); peers.clear(); presence.clear(); endpoint?.close(); endpoint = undefined; opening = undefined; }
  function forget() { log('forgotten'); stop(); saved = { device: saved.device, members: {}, meta: {} }; persist(); publish(); }
  /** A later note about a device than the one known here, whatever the clocks say. */
  const noted = (id: string) => Math.max(now(), (saved.members[id]?.t ?? 0) + 1);
  function touchSelf() { saved.members[saved.device.id] = { name: saved.device.name, kind: saved.device.kind, t: noted(saved.device.id) }; }

  function ensureGroup() {
    if (saved.group) return;
    saved.group = {id:hex(6),secret:hex(32)}; saved.meta = {}; touchSelf(); restamp(); persist(); start();
  }

  // ---------- local changes ----------
  let changeTimer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    if (applying || !saved.group) return;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(note, 400);
  };
  function note() {
    clearTimeout(changeTimer); changeTimer = undefined;
    const keys = restamp(), connections = authed().map(peer => peer.connection); if (!connections.length) return;
    for (const [collection, list] of Object.entries(keys)) sendItems(connections, collection as Collection, list!);
  }
  const subscriptions = [options.library.subscribe(changed), options.settings.subscribe(changed), ...(options.stats ? [options.stats.subscribe(changed)] : []), ...(options.trims ? [options.trims.subscribe(changed)] : [])];
  let nowTimer: ReturnType<typeof setTimeout> | undefined, told: { key: string; position: number; playing: boolean; at: number } | undefined;
  if (options.subscribePlayer) subscriptions.push(options.subscribePlayer(() => {
    // The player reports many times a second while it plays: one look per interval, not one after it falls silent.
    nowTimer ??= setTimeout(() => {
      nowTimer = undefined;
      const connected = authed(); if (!connected.length) { told = undefined; return; }
      const candidate = enabled('playing') && options.nowPlaying?.(), time = now();
      const playing = candidate && syncable(candidate.track) ? candidate : null, key = playing ? `${playing.track.id}|${playing.playing}` : '', position = playing?.position ?? 0;
      const expected = told ? told.position + (told.playing ? (time - told.at) / 1000 : 0) : 0;
      if (told?.key === key && Math.abs(position - expected) < SEEK) return;
      told = { key, position, playing: !!playing?.playing, at: time };
      for (const peer of connected) peer.connection.send(playing ? { t: 'now', ...playing, track: portable(playing.track), at: time } : { t: 'now' });
    }, 800);
  }));
  function nudge() {
    if (disposed || !saved.group) return;
    // A dial in progress goes on: the window gets its focus back many times while a device is away.
    if (endpoint) { endpoint.check?.(); for (const [id, info] of dialing) if (!info.busy) dialing.delete(id); dial(true); return; }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = undefined; opening = undefined; attempts = 0; start(); }
  }
  const wake = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') nudge(); };
  if (typeof globalThis.addEventListener === 'function') { globalThis.addEventListener('online', wake); globalThis.addEventListener('focus', wake); }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake);
  if (saved.group) { restamp(true); start(); }

  return {
    getSnapshot: () => state,
    setCategory(category, on) {
      if (!syncCategories.includes(category) || enabled(category) === on) return;
      saved.categories = {...saved.categories,[category]:on};
      if (category === 'playing') {
        if (!on) { presence.clear(); for (const peer of authed()) peer.connection.send({t:'now'}); }
      }
      restamp(); persist(); publish();
      const collection = category === 'theme' ? 'settings' : category === 'playing' ? undefined : category;
      for (const peer of authed()) {
        peer.connection.send({t:'digest',members:saved.members,hashes:hashes()});
        // The digest makes the others ask for what is newer here; this asks them for what is newer there.
        if (on && collection) peer.connection.send({ t: 'meta', collection, meta: saved.meta[collection] ?? {} });
      }
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async showCode() {
      this.stopCode();
      ensureGroup();
      const code = pairingCode();
      try {
        linkEndpoint = await options.open(`ss-link-${code.toLowerCase()}`);
        linking = { code, until: now() + LINK_TTL }; publish(); log('code.shown');
        linkTimer = setTimeout(() => this.stopCode(), LINK_TTL);
        linkEndpoint.onConnection(connection => connection.onMessage(raw => {
          const message = raw as Message;
          if (message?.t !== 'join' || typeof (message.device as { id?: unknown })?.id !== 'string' || !saved.group) return;
          const device = message.device as { id: string; name: string; kind: SyncDevice['kind'] };
          saved.members[device.id] = { name: String(device.name).slice(0, 60), kind: device.kind, t: noted(device.id) }; touchSelf(); persist();
          connection.send({ t: 'welcome', group: saved.group, members: saved.members });
          setTimeout(() => connection.close(), 2000);
          for (const peer of authed()) peer.connection.send({ t: 'members', members: saved.members });
          options.diagnostics?.record('sync', 'linked', { kind: device.kind });
          this.stopCode(); publish();
        }));
      } catch (error) { linking = { error: 'sync.error.server' }; options.diagnostics?.record('sync', 'link.failed', { error: String(error) }, 'warn'); publish(); }
    },
    stopCode() { clearTimeout(linkTimer); linkEndpoint?.close(); linkEndpoint = undefined; if (linking && 'code' in linking) linking = undefined; publish(); },
    async join(input) {
      const code = normalizeCode(input);
      if (!code) { joining = { error: 'sync.error.code' }; publish(); return; }
      joining = { busy: true }; publish();
      let temporary: SyncEndpoint | undefined;
      try {
        temporary = await options.open(`ss-join-${hex(8)}`);
        const connection = await temporary.connect(`ss-link-${code.toLowerCase()}`);
        const welcome = await new Promise<Message>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('timeout')), 15_000);
          connection.onMessage(raw => { const message = raw as Message; if (message?.t === 'welcome') { clearTimeout(timer); resolve(message); } });
          connection.onClose(() => { clearTimeout(timer); reject(new Error('closed')); });
          connection.send({ t: 'join', device: saved.device });
        });
        const group = welcome.group as { id?: unknown; secret?: unknown };
        if (typeof group?.id !== 'string' || !/^[0-9a-f]{12}$/.test(group.id) || typeof group.secret !== 'string' || !/^[0-9a-f]{64}$/.test(group.secret)) throw new Error('bad welcome');
        stop();
        saved.group = { id: group.id, secret: group.secret }; saved.members = {}; saved.meta = {}; saved.base = undefined;
        mergeMembers(welcome.members); touchSelf(); restamp();
        // The joining device takes the group's settings; its likes and playlists are added to the group's.
        for (const [key, value] of Object.entries(saved.meta.settings ?? {})) saved.meta.settings![key] = [0, value[1]];
        persist();
        log('joined', { devices: Object.keys(saved.members).length });
        joining = undefined; start();
      } catch (error) {
        joining = { error: String(error).includes('timeout') || String(error).includes('closed') || String(error).includes('peer-unavailable') ? 'sync.error.notFound' : 'sync.error.server' };
        options.diagnostics?.record('sync', 'join.failed', { error: String(error) }, 'warn');
      } finally { temporary?.close(); publish(); }
    },
    unlink(deviceId) {
      const member = saved.members[deviceId]; if (!member || deviceId === saved.device.id) return;
      saved.members[deviceId] = { ...member, del: true, t: noted(deviceId) }; persist(); log('unlinked', { device: short(deviceId) });
      for (const peer of authed()) peer.connection.send({ t: 'members', members: saved.members });
      // The removed device must still receive the news before the connection goes.
      setTimeout(() => { for (const [key, peer] of peers) if (peer.remote === deviceId) { peer.connection.close(); peers.delete(key); } publish(); }, 1500);
      publish();
    },
    leave() {
      if (!saved.group) return;
      saved.members[saved.device.id] = { name: saved.device.name, kind: saved.device.kind, t: noted(saved.device.id), del: true };
      for (const peer of authed()) peer.connection.send({ t: 'members', members: saved.members });
      setTimeout(forget, 300);
    },
    rename(name) {
      const value = name.trim().slice(0, 60); if (!value) return;
      saved.device = { ...saved.device, name: value };
      if (saved.group) { touchSelf(); for (const peer of authed()) peer.connection.send({ t: 'members', members: saved.members }); }
      persist(); publish();
    },
    continueFrom(deviceId) {
      if (!enabled('playing')) return;
      const playing = presence.get(deviceId); if (!playing) return;
      const position = playing.position + (playing.playing ? (now() - playing.at) / 1000 : 0);
      options.play?.(playing.track, Math.max(0, Math.min(position, playing.track.duration - 1)), true);
    },
    nudge,
    inspect() {
      const time = now();
      return {
        servers: endpoint?.inspect?.() ?? [],
        devices: state.devices.map(({ id, name }) => {
          const peer = authed().find(value => value.remote === id), info = dialing.get(id);
          return { id, name, connected: !!peer, ...(peer ? { since: peer.since, ping: peer.ping } : {}), fails: info?.fails ?? 0, ...(info && !peer ? { retryIn: Math.max(0, info.next - time), error: info.error } : {}) };
        }),
        items: Object.fromEntries(COLLECTIONS.filter(active).map(collection => [collection, Object.values(saved.meta[collection] ?? {}).filter(value => !isGone(value)).length])),
      };
    },
    dispose() { disposed = true; if (typeof globalThis.removeEventListener === 'function') { globalThis.removeEventListener('online', wake); globalThis.removeEventListener('focus', wake); } if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', wake); clearTimeout(changeTimer); clearTimeout(nowTimer); this.stopCode(); stop(); subscriptions.forEach(dispose => dispose()); if (persistTimer) write(); listeners.clear(); },
  };
}
