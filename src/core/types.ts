import type { MusicLink } from './providers/links';
export type SourceKind = 'sc' | 'yt' | 'ya' | 'local' | (string & {});
export type PlaybackFailureReason = 'network' | 'auth' | 'region' | 'protected' | 'preview' | 'unavailable' | 'unsupported' | 'file' | 'timeout' | 'decoder';
export interface TrackSource { url?: string; kind: SourceKind; externalId: string }
export interface Artwork { seed: number; variant: 'ribbon' | 'orbit' | 'haze' | 'terrain'; url?: string }
export interface Artist { id: string; name: string; artwork: Artwork }
/** `loudness`: whole-track RMS in dBFS (computed on the device), used for volume normalization. */
/** `rhythm`: base64 bass energy, 20 frames per second (beat visuals). */
/** `compressed`: SoundCloud's own wave, see waveLevels(). */
export interface Waveform { samples: readonly number[]; compressed?: boolean; progress?: number; status?: 'ready' | 'building' | 'deferred'; cached?: boolean; loudness?: number; rhythm?: string }
export interface Track {
  id: string; title: string; artist: Artist; duration: number;
  sources: readonly TrackSource[]; explicit: boolean; liked: boolean; playbackHint?: 'protected' | 'preview' | 'unavailable';
  downloaded: boolean; addedAt: number; artwork: Artwork; albumId?: string;
  /** When the track was liked; "Liked" is ordered by it, newest first. */
  likedAt?: number;
  /** When another version was chosen for the track: search, imports and sync no longer change it back. */
  replacedAt?: number;
  /** Album as tagged in the file (local music) or given by the service. */
  album?: { title: string; artist?: string; year?: number };
  /** Position on the album, from tags: track and disc number. */
  trackNo?: number; discNo?: number;
}
export interface Playlist {
  id: string; title: string; titleKey?: string; descriptionKey?: string;
  trackIds: readonly string[]; artwork: Artwork; kind: 'liked' | 'playlist';
  /** Found on a service: its tracks are loaded from the link when it is opened. */
  link?: MusicLink; author?: string; count?: number;
}
export type RepeatMode = 'off' | 'all' | 'one';
/** `chosen`: put in its place by the listener; the DJ mode leaves it there. */
/** `fresh`: a recommendation put among the likes. */
export interface QueueEntry { id: string; trackId: string; chosen?: boolean; fresh?: boolean }
export interface PlayerState {
  queue: readonly QueueEntry[]; currentIndex: number; trackId: string | null;
  position: number; playing: boolean; shuffle: boolean; repeat: RepeatMode;
  /** `beats`: length of a beat-matched overlap in beats; absent in an ordinary crossfade. */
  crossfade?: { from: string; to: string; beats?: number; progress: number; duration: number; fromPosition: number; toPosition: number };
  transition?: { id: number; kind: 'manual' | 'crossfade'; from: string; to: string; duration: number; direction: 1 | -1 };
  resolving?: boolean; notice?: { id: number; key: 'player.fallback' | 'player.skipped' | 'player.alternative' | 'state.notDownloaded' | 'player.audioError' | `player.error.${PlaybackFailureReason}`; from?: SourceKind; to?: SourceKind };
  sleepTimer?: { remaining: number; endOfTrack: boolean; gain: number };
}
/** One sung word of a line (seconds from the track start); `text` keeps its trailing space. */
export interface LyricsWord { time: number; end?: number; text: string }
export interface LyricsLine { time: number; text: string; words?: readonly LyricsWord[] }
/** `synced: false` means plain text: lines carry no timing. `words: true` — every timed line has word timings. */
/** What a text was matched to; another length means another version or edit. */
export interface LyricsMatch { title?: string; artist?: string; duration?: number }
export interface Lyrics { match?: LyricsMatch; providerId?: string; musixmatchId?: string; trackId: string; language: string; lines: readonly LyricsLine[]; creditKey: string; synced?: boolean; words?: boolean }
export type TrackSort = 'added' | 'title' | 'artist' | 'duration';
export type SettingValue = string | number | boolean;
export type SettingsValues = Record<string, SettingValue>;
export interface LibrarySnapshot {
  tracks: readonly Track[]; playlists: readonly Playlist[];
  recommendations: readonly string[]; history: readonly string[];
}
export interface SearchFilters { source: SourceKind | 'all'; type: 'tracks' | 'artists' | 'playlists' }
export interface SearchResults { tracks: readonly Track[]; artists: readonly Artist[]; playlists: readonly Playlist[] }
export type Unsubscribe = () => void;
