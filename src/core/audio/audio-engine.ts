import type { Operation } from '../diagnostics/operation';
import type { Track, PlaybackFailureReason } from '../types';
import type { Cuts } from './cuts';
import type { Overlap } from './crossfade';
export class PlaybackFailure extends Error {
  constructor(readonly reason: PlaybackFailureReason, message: string, readonly status?: number, readonly code?: string) { super(message); this.name = 'PlaybackFailure'; }
}
/** Codes of a request that never reached the server: Java's and Node's. */
const OFFLINE = /^(UnknownHost|NoRouteToHost|Connect|Socket|SSL\w*)Exception$|^(ENOTFOUND|EAI_AGAIN|ECONN\w+|ENETUNREACH|EHOSTUNREACH|EPIPE)$/;
export function playbackFailureReason(error: unknown): PlaybackFailureReason {
  if (error instanceof PlaybackFailure) return error.reason;
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}, status = Number(value.status ?? /^HTTP_(\d+)$/.exec(String(value.code))?.[1]), message = String(value.message ?? error);
  return value.kind === 'auth' || value.kind === 'expired' ? 'auth' : value.kind === 'region' || status === 451 ? 'region' : status === 401 || status === 403 ? 'auth' : value.kind === 'not_found' || status === 404 ? 'unavailable' : /timed?\s*out|timeout/i.test(message) ? 'timeout' : /drm|widevine|fairplay/i.test(message) ? 'protected' : /network|fetch|connection|http|net::|socket|resolve host|end of stream/i.test(message) || OFFLINE.test(String(value.code)) ? 'network' : /content:|file|permission/i.test(message) ? 'file' : 'decoder';
}
export type AudioSlot = 'a' | 'b';
export interface AudioStream { uri: string; provider?: string; headers?: Readonly<Record<string, string>> }
export interface AudioEvent {
  type: 'error' | 'pause' | 'play' | 'next' | 'previous' | 'shuffle' | 'repeat' | 'like' | 'seek' | 'advanced' | 'ended'; slot?: AudioSlot; liked?: boolean; position?: number; reason?: PlaybackFailureReason; message?: string; code?: string; status?: number;
  /** "advanced": the engine switched from `slot` to `to` on its own (armed hand-off). */
  to?: AudioSlot; trackId?: string; seconds?: number; manual?: boolean; at?: number;
  /** A decision the engine waits for: unacknowledged, it goes on through its own queue copy (see AudioEngine.queue). */
  id?: number;
  /** Delivered long after it happened (the WebView was frozen): the engine has already acted, re-read its state instead. */
  stale?: boolean;
}
/** The queue the engine may follow by itself while the UI thread is frozen: the current track first, then what plays next. */
export interface EngineQueue { cursor?: number; items: readonly { track: Track; processing: import('./audio-settings').AudioProcessing; cuts?: Cuts }[]; crossfade: number; auto: boolean }
export interface EngineSnapshot { current: AudioSlot; armed: string; slots: Record<AudioSlot, { trackId: string; ready: boolean; playing: boolean; ended: boolean; buffering: boolean; position: number; rate?: number }> }
/** Where the engine may switch to the armed next slot by itself: crossfade window (media seconds of the current slot) or the end. */
export interface HandOffPlan extends Overlap { track: Track; at: number; until: number; position: number }
/** Each slot maps to one source + GainNode in a future real engine. No UI dependency. */
export interface AudioEngine {
  /** Select metadata even when a prepared slot is reused while paused. */
  select?(slot: AudioSlot, track: Track): void;
  prepare(slot: AudioSlot, track: Track, intent?: 'play' | 'preload', load?: Operation): Promise<void>;
  start(slot: AudioSlot, position: number): void;
  pause(slot: AudioSlot): void;
  stop(slot: AudioSlot): void;
  seek(slot: AudioSlot, position: number): void;
  gain(slot: AudioSlot, value: number): void;
  /** Loop the slot natively (repeat one): keeps working while the UI thread is frozen in the background. */
  loop?(slot: AudioSlot, enabled: boolean): void;
  processing?(slot: AudioSlot, values: import('./audio-settings').AudioProcessing, trackId: string): void;
  /** Parts of a track to jump over; a cut that reaches the end of the track ends it (see engineCuts). */
  cuts?(trackId: string, cuts: Cuts): void;
  /** Schedule a short envelope on the audio clock, even while JS timers are throttled. */
  fadeOut(slot: AudioSlot, seconds: number): void;
  /** The media clock is authoritative: buffering must never advance a pretend playhead. */
  /** `stale`: the last report arrived long after it was sent (frozen WebView); do not act on it. */
  clock?(slot: AudioSlot): { position: number; playing: boolean; ended: boolean; buffering: boolean; rate?: number; stale?: boolean };
  crossfade?(from: AudioSlot, to: AudioSlot, seconds: number, position: number, overlap?: Overlap): void;
  /** Beat-matched overlap: the engine keeps both tracks in step and trades their bass. */
  mix?(from: AudioSlot, to: AudioSlot, mix: import('../dj/mix').Mix): void;
  /**
   * Arm a native switch to the prepared `to` slot (null disarms). The engine then crossfades or
   * starts it by itself and reports "advanced", so a frozen/throttled WebView cannot miss it.
   */
  arm?(from: AudioSlot, to: AudioSlot, plan: HandOffPlan | null): void;
  /** Keep the engine's copy of the queue current, so it can continue alone when JavaScript is frozen. */
  queue?(queue: EngineQueue): void;
  /** What the engine is playing now (after stale events). */
  sync?(): Promise<EngineSnapshot>;
  subscribe?(listener: (event: AudioEvent) => void): () => void;
  dispose(): void;
}
