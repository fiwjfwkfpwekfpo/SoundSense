import type { LibrarySnapshot, Lyrics, PlayerState, SearchFilters, SearchResults, SettingsValues, SettingValue, Track, TrackSort, Unsubscribe, Waveform } from './types';
import type { ImportChoice, ImportCollection, ImportJob, ImportRequest, ImportSource } from './importing/imports';
import type { MusicLink } from './providers/links';
import type { EnvironmentApi } from './system/environment';
import type { HapticsApi } from './system/haptics';
import type { Extensions } from './runtime';
import type { LocalAudioMetadata, LocalFileSelection, LocalAudioFile, LocalScanProgress } from './library/local';
import type { ChartsApi } from './library/charts';
import type { ArtistsApi } from './library/artists';
import type { UpdatesApi } from './updates/updates';
import type { DiagnosticsApi } from './diagnostics/diagnostics';
export interface LibraryApi {
  getSnapshot(): LibrarySnapshot;
  subscribe(listener: (snapshot: LibrarySnapshot) => void): Unsubscribe;
  getTrack(id: string): Track | undefined;
  getPlaylistTracks(id: string, query?: string, sort?: TrackSort): readonly Track[];
  setLiked(id: string, liked: boolean): void;
  /** `at`: its place in the playlist; the end when absent. */
  addToPlaylist(playlistId: string, trackId: string, at?: number): void;
  addToPlaylistBatch?(playlistId: string, trackIds: readonly string[]): void;
  createPlaylist(title: string): string;
  removeFromPlaylist(playlistId: string, trackId: string): void;
  deletePlaylist(playlistId: string): void;
  addTracks(tracks: readonly Track[]): void;
  /** Puts another version of the song in the track's place: the id, likes, playlists and history stay. */
  /** `at`: when the choice was made, for one that comes from another device. */
  replaceTrack?(id: string, replacement: Track, at?: number): void;
  /**
   * Forgets tracks that only passed by in a search or a chart: not liked, downloaded, heard or kept in a list.
   * `used`: ids needed elsewhere. Returns how many are gone.
   */
  prune?(used: Iterable<string>, maxAge?: number): number;
  recordPlay(trackId: string): void;
  /** How many times each track was started (for the taste profile). */
  getPlayCounts?(): Readonly<Record<string, number>>;
  setRecommendations?(trackIds: readonly string[]): void;
  /** Device-measured loudness (dBFS RMS) for normalization; may analyse the stream. */
  getLoudness?(trackId: string): Promise<number | undefined>;
  setDownloaded(id: string, downloaded: boolean): void;
  setDownloadedBatch?(updates: readonly { id: string; downloaded: boolean }[]): void;
  /** Device sync: applies what another device sent, in one change (src/core/sync). */
  /** Likes the user removed by hand: track id → time. Only these removals are synced. */
  userUnlikes?(): Readonly<Record<string, number>>;
  applyRemote?(changes: import('./sync/engine').RemoteChanges): void;
  resolvePlayback(trackId: string): Promise<{ source: import('./types').TrackSource | null; uri?: string; switchedFrom?: import('./types').SourceKind }>;
  getWaveform(trackId: string, signal?: AbortSignal): Promise<Waveform | null>;
  subscribeWaveform?(trackId: string, listener: (waveform: Waveform) => void): Unsubscribe;
  /** Bass energy of the track, 20 frames per second, 0–255 (device analysis; undefined where unavailable). */
  getRhythm?(trackId: string, signal?: AbortSignal): Promise<Uint8Array | undefined>;
  setWaveformTargets?(trackIds: readonly string[]): void;
}
export interface SearchApi {
  search(query: string, filters: SearchFilters, signal?: AbortSignal, partial?: (results: SearchResults) => void): Promise<SearchResults>;
  getRecent(): readonly string[];
  remember(query: string): void;
  clearRecent(): void;
}
export interface PlayerApi {
  getSnapshot(): PlayerState;
  subscribe(listener: (state: PlayerState) => void): Unsubscribe;
  /** Current position straight from the audio clock (extrapolated between native reports); cheap to call every frame. */
  livePosition?(): { position: number; rate: number; playing: boolean };
  play(trackIds: readonly string[], index?: number): void;
  toggle(): void;
  next(): void;
  /** The track a manual next or previous action would select, before media preparation. */
  adjacentTrackId(direction: 1 | -1): string | undefined;
  /** false always selects the previous entry instead of restarting the current one. */
  previous(restartIfPlayed?: boolean): void;
  skipTo(entryId: string): void;
  seek(seconds: number): void;
  setShuffle(enabled: boolean): void;
  cycleRepeat(): void;
  enqueue(trackId: string, next?: boolean): void;
  move(entryId: string, toIndex: number): void;
  /** The DJ mode's own choice of the next entry; a listener's choice is made with move() or enqueue(). */
  placeNext?(entryId: string): void;
  /** Replaces everything after the current track; entries without an id are new. */
  setUpcoming?(entries: readonly (import('./types').QueueEntry | Omit<import('./types').QueueEntry, 'id'>)[]): void;
  remove(entryId: string): void;
  clearUpcoming(): void;
  resume(): void;
  setSleepTimer(minutes: number | 'track' | null): void;
  /** Unsaved cuts of the playing track: it repeats with them until `null` or another track. */
  previewCuts?(cuts: import('./audio/cuts').Cuts | null): void;
  dispose(): void;
}
export interface LyricsApi {
  getLyrics(trackId: string, signal?: AbortSignal, options?: { deeper?: boolean }): Promise<Lyrics | null>;
  /** A more precise text arrived after the first answer (word timings after line timings). */
  onUpdate?(listener: (trackId: string, lyrics: Lyrics | null) => void): () => void;
}
export interface SettingsApi {
  getSnapshot(): SettingsValues;
  subscribe(listener: (values: SettingsValues) => void): Unsubscribe;
  set(key: string, value: SettingValue): void;
  setMany(values: SettingsValues): void;
  reset(keys?: readonly string[]): void;
  isPersistent(): boolean;
}
export interface FilesApi {
  /** Save a UTF-8 JSON document with an explicit user-selected destination on Android. */
  saveJson(filename: string, text: string, purpose?: 'diagnostics'): Promise<'saved' | 'cancelled'>;
  readClipboard(): Promise<string>;
  pickFolder(): Promise<readonly { name: string; uri: string }[] | null>;
  pickAudio(kind: 'files' | 'folder'): Promise<LocalFileSelection | null>;
  readAudioMetadata(files: readonly LocalAudioFile[], progress: (value: LocalScanProgress) => void, signal?: AbortSignal): Promise<readonly LocalAudioMetadata[]>;
}
export interface ImportApi {
  getSnapshot(): ImportJob | null;
  subscribe(listener: (job: ImportJob | null) => void): Unsubscribe;
  start(request: ImportRequest): void;
  retry(): void;
  cancel(): void;
  resolve(index: number, candidateId: string | null, kind?: 'uncertain' | 'missing'): void;
  authorize(source: import('./importing/imports').ImportSource): Promise<void>;
  loginYandex(): Promise<readonly ImportCollection[]>;
  inspect?(source: ImportSource, link?: MusicLink, signal?: AbortSignal): Promise<readonly ImportChoice[]>;
  resolveLink(link: MusicLink): Promise<MusicLink>;
  openTrack(link: MusicLink): Promise<string>;
  dispose(): void;
}
export interface PlaybackPowerState { unrestricted: boolean; powerSave: boolean }
export interface PlaybackPowerApi { getStatus(): Promise<PlaybackPowerState>; request(): Promise<void>; subscribe(listener: (value: PlaybackPowerState) => void): () => void }
export interface AppApi {
  /** Swaps a track's source and details for the chosen version and drops what was cached for the old one. */
  replaceTrack?(id: string, replacement: Track): Promise<void>;
  restartInterface?(): Promise<void>;
  shareLinks?: ReturnType<typeof import('./importing/share').createShareLinks>;
  exportTrack?(track: Track, send: boolean): Promise<unknown>;
  clearLyricsCache?(): void;
  /** Texts timed by the listener. */
  ownLyrics?: import('./lyrics/own').OwnLyricsApi;
  /** Sends a timed text to LRCLIB, where every player finds it. */
  publishLyrics?(track: import('./lyrics/publish').PublishedTrack, lines: readonly import('./types').LyricsLine[], signal?: AbortSignal): Promise<void>;
  lyricsTools?: ReturnType<typeof import('./lyrics/lyrics-tools').createLyricsTools>;
  playbackPower?: PlaybackPowerApi;
  performance?: { sampleTransition(durationMs: number): Promise<Record<string, number | string | boolean>> };
  account?: import('./providers/accounts').AccountApi;
  /** Desktop: false when there is no system keyring and account tokens sit in a file only this user can read. */
  accountEncrypted?(): Promise<boolean>;
  audioSettings?: import('./audio/audio-settings').AudioSettingsApi;
  offline?: import('./library/offline').OfflineApi;
  /** Beat-matched transitions (desktop). */
  dj?: import('./dj/dj').DjApi;
  /** Parts cut out of tracks. */
  trims?: import('./library/trims').TrimsApi;
  /** Listening statistics, counted and kept on this device. */
  stats?: import('./library/stats').StatsApi;
  /** Device-to-device sync (likes, playlists, history, synced settings). */
  sync?: import('./sync/engine').SyncApi;
  library: LibraryApi; search: SearchApi; player: PlayerApi;
  lyrics: LyricsApi; settings: SettingsApi; files: FilesApi; imports: ImportApi; environment: EnvironmentApi; haptics: HapticsApi;
  extensions: Extensions;
  charts?: ChartsApi;
  artists?: ArtistsApi;
  recommendations?: import('./library/recommendations').RecommendationsApi;
  updates?: UpdatesApi;
  /** Plugins (beta channel only). */
  plugins?: import('./plugins/host').PluginsApi;
  pluginCatalog?: import('./plugins/catalog').PluginCatalogApi;
  /** Update channel chosen in Settings. Changing it reloads the app (beta loads the debug tools). */
  diagnostics?: DiagnosticsApi;
  /** Debug tools: which services answer from this network. */
  connectivity?: { check(onResult: (result: import('./diagnostics/diagnostics').ServiceAnswer) => void): Promise<void> };
  waveCache?: {
    getStats(): Promise<{ bytes: number; count: number; limit: number }>;
    clear(): Promise<void>;
  };
  capabilities?: { downloads: boolean; soundProcessing: boolean };
  /** Animated covers (Apple Music motion artwork). */
  liveCovers?: import('./providers/covers/live-covers').LiveCoversApi;
}
