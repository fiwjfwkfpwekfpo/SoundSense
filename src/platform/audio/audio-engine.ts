import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AudioEngine, AudioSlot, AudioEvent, AudioStream, EngineQueue, EngineSnapshot } from '../../core/audio/audio-engine';
import type { Track } from '../../core/types';
import { overlapGains } from '../../core/audio/crossfade';
import { firstSecond, FOREVER, landing } from '../../core/audio/cuts';
import type { Cuts } from '../../core/audio/cuts';
import { mediaUrl } from '../storage/local-media';
import { desktop, desktopMediaUrl } from '../system/desktop';
import { playbackFailureReason } from '../../core/audio/audio-engine';
import type { PlaybackFailureReason } from '../../core/types';
import type { DiagnosticsApi } from '../../core/diagnostics/diagnostics';
import type { Operation } from '../../core/diagnostics/operation';
import { createToneStage } from './audio-effects';
import type { AudioEffects } from '../../core/audio/audio-effects';
import { processingRate, processingPitch } from '../../core/audio/audio-settings';
import { debugHooks } from '../../core/diagnostics/debug-hooks';
import { filterClock } from '../../core/audio/clock-filter';
import { connectOutput } from './output-limiter';
import { clearBass, setStretch, startMix } from './mix';
import type { MixSlot } from './mix';
import { recoverStream } from './stream-recovery';
import { loadPitchShifter, playbackPlan } from './pitch-shifter';

interface AudioClock { position: number; playing: boolean; ended: boolean; buffering: boolean; rate?: number }
export interface NativeAudioPlugin {
  prepare(options: { slot: AudioSlot; uri: string; headers?: Readonly<Record<string, string>>; trackId: string; title: string; artist: string; duration: number }): Promise<void>;
  command(options: { action: string; slot?: AudioSlot; position?: number; gain?: number; seconds?: number; to?: AudioSlot; metadata?: Record<string, unknown>; reason?: string; message?: string; processing?: { rate: number; pitch: number; volume: number; effects?: AudioEffects }; trackId?: string; at?: number; until?: number; duration?: number; fadeOut?: number; fadeIn?: number; ms?: number; id?: number; items?: readonly unknown[]; crossfade?: number; auto?: boolean; client?: string; cuts?: Cuts }): Promise<void>;
  pendingLikes(): Promise<Record<string, string>>;
  acknowledgeLikes(values: Record<string, string>): Promise<void>;
  addListener(event: 'likesChanged', listener: () => void): Promise<{ remove(): Promise<void> }>;
  sync(): Promise<EngineSnapshot>;
  getDiagnostics(): Promise<{ entries: readonly unknown[] }>;
  addListener(event: 'state', listener: (value: { slot: AudioSlot; at?: number; duration?: number; backend?: string; offline?: boolean } & AudioClock) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'action', listener: (value: AudioEvent) => void): Promise<{ remove(): Promise<void> }>;
}
export const NativeAudio = registerPlugin<NativeAudioPlugin>('AudioEngine');
interface EngineOptions {
  diagnostics?: DiagnosticsApi; errorText?: (reason: PlaybackFailureReason) => string;
  /** For the service's own SoundCloud lookup while the WebView is frozen. */
  soundCloudClient?: () => Promise<string>;
  /** A link resolved ahead of time and still valid, handed to the service with the queue. */
  peekStream?: (trackId: string) => (AudioStream & { until: number }) | undefined;
}
/** A decision event older than this was not answered in time: the service has gone on by itself (AudioPlaybackService.DECISION_MS is 2.5 s). */
const DECISION_STALE_MS = 2000;
/** The output sleeps after this long without playback, so a short pause resumes at once. */
const IDLE_MS = 10_000;
/** A jump over a cut fades out and in for this long, so that it does not click. */
const SPLICE = .02;
/** The end of a kept part is scheduled this many seconds before it is heard, so that a page that hangs meanwhile lets nothing through. */
const MUTE_AHEAD = 5;
/** From here on the jump itself is timed; until then the end is corrected every so often. */
const JUMP_AHEAD = .5, CORRECT_MS = 400;
type Resolve = (track: Track, signal?: AbortSignal, load?: Operation) => Promise<string | AudioStream>;
const streamValue = (value: string | AudioStream): AudioStream => typeof value === 'string' ? { uri: value } : value;
export function createAudioEngine(resolve: Resolve, options: EngineOptions = {}): AudioEngine {
  return Capacitor.isNativePlatform() ? nativeEngine(resolve, options) : webEngine(resolve, desktop ? options.diagnostics : undefined);
}
function nativeEngine(resolve: Resolve, options: EngineOptions): AudioEngine {
  const generation = { a: 0, b: 0 }, rates = { a: 1, b: 1 }, clock: Record<AudioSlot, AudioClock & { sampledAt: number }> = { a: empty(), b: empty() };
  const resolving: Partial<Record<AudioSlot, AbortController>> = {};
  const listeners = new Set<(event: AudioEvent) => void>();
  let disposed = false;
  // Hidden WebView: one position report a second is enough (the service switches tracks by itself).
  const visibility = () => { void NativeAudio.command({ action: 'reporting', ms: document.hidden ? 1000 : 250 }).catch(() => {}); };
  if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', visibility); if (document.hidden) visibility(); }
  function empty() { return { position: 0, playing: false, ended: false, buffering: true, sampledAt: performance.now() }; }
  const subscriptions = [NativeAudio.addListener('state', value => {
    const { at, duration: _duration, backend: _backend, offline: _offline, slot, ...sample } = value;
    // Reports queued while the WebView was frozen describe the past: the player re-reads the engine state instead.
    late[slot] = !!at && Date.now() - at > DECISION_STALE_MS;
    // Reports are filtered: some streams report a jittery position while the audio plays evenly.
    clock[slot] = filterClock(clock[slot], sample, performance.now() - (at ? Math.max(0, Math.min(1000, Date.now() - at)) : 0), sample.rate ?? rates[slot]);
    debugHooks.clock?.(value.slot, value);
  }), NativeAudio.addListener('action', value => {
    // The service already switched slots: start the new clock where it started the audio.
    if (value.type === 'advanced' && value.to && !(value.at && Date.now() - value.at > DECISION_STALE_MS)) late[value.to] = false;
    if (value.type === 'advanced' && value.to) clock[value.to] = { position: value.position ?? 0, playing: true, ended: false, buffering: false, sampledAt: performance.now() - (value.at ? Math.max(0, Math.min(1000, Date.now() - value.at)) : 0) };
    // Decisions are acknowledged at once while they are fresh; a late one was already handled by the service.
    let event: AudioEvent = value;
    if (typeof value.id === 'number') {
      const latency = value.at ? Date.now() - value.at : 0;
      if (latency > DECISION_STALE_MS) { event = { ...value, stale: true }; options.diagnostics?.record('system-player', 'decision.stale', { type: value.type, latencyMs: latency }, 'warn'); }
      else void NativeAudio.command({ action: 'ack', id: value.id }).catch(() => {});
    }
    for (const listener of listeners) listener(event);
  })];
  let client = '', clientRequested = false, sentQueue = '', lastQueue: EngineQueue | undefined;
  const late: Record<AudioSlot, boolean> = { a: false, b: false };
  function sendQueue(queue: EngineQueue) {
    const items = queue.items.map(({ track, processing, cuts }) => {
      const stream = options.peekStream?.(track.id);
      return { trackId: track.id, title: track.title, artist: track.artist.name, artwork: track.artwork.url ?? '', liked: track.liked, duration: track.duration,
        rate: processingRate(processing), pitch: processingPitch(processing), volume: processing.volume, effects: processing.effects, cuts: cuts ?? [],
        sources: track.sources.filter(source => source.kind === 'sc' || source.kind === 'local').map(source => ({ kind: source.kind, id: source.externalId })),
        ...(stream && /^https:/.test(stream.uri) ? { stream: { uri: stream.uri, headers: stream.headers ?? {}, provider: stream.provider, until: stream.until } } : {}) };
    });
    const payload = { action: 'queue', items, cursor: queue.cursor ?? 0, crossfade: queue.crossfade, auto: queue.auto, client }, key = JSON.stringify(payload);
    if (key === sentQueue) return; sentQueue = key;
    void NativeAudio.command(payload).catch(() => { sentQueue = ''; });
  }
  function select(slot: AudioSlot, track: Track) { void NativeAudio.command({ action: 'select', slot, metadata: { trackId: track.id, title: track.title, artist: track.artist.name, duration: track.duration, artwork: track.artwork.url ?? '', liked: track.liked } }).catch(() => options.diagnostics?.record('system-player', 'select.failed', { trackId: track.id }, 'warn')); }
  function command(action: string, slot?: AudioSlot, options: { position?: number; gain?: number; seconds?: number; to?: AudioSlot; loop?: boolean; fadeOut?: number; fadeIn?: number } = {}) { void NativeAudio.command({ action, slot, ...options }).catch(() => { if (!disposed) for (const listener of listeners) listener({ type: 'error', slot }); }); }
  return {
    select,
    async prepare(slot, track, intent = 'play', load) {
      const token = ++generation[slot]; clock[slot] = empty();
      resolving[slot]?.abort(); const controller = resolving[slot] = new AbortController();
      if (intent === 'play') select(slot, track);
      try {
        const stream = streamValue(await resolve(track, controller.signal, load));
        if (disposed || token !== generation[slot]) throw new DOMException('Superseded', 'AbortError');
        await NativeAudio.prepare({ slot, ...stream, trackId: track.id, title: track.title, artist: track.artist.name, duration: track.duration });
        if (disposed || token !== generation[slot]) throw new DOMException('Superseded', 'AbortError');
        clock[slot] = { ...empty(), buffering: false };
      } catch (error) {
        if (!disposed && token === generation[slot] && intent === 'play' && !(error instanceof DOMException && error.name === 'AbortError')) {
          const reason = playbackFailureReason(error);
          void NativeAudio.command({ action: 'failure', slot, reason, message: options.errorText?.(reason) ?? reason }).catch(() => {});
        }
        throw error;
      }
    },
    start(slot, position) { clock[slot] = { position, playing: true, ended: false, buffering: false, sampledAt: performance.now() }; command('start', slot, { position }); },
    pause(slot) { clock[slot] = { ...this.clock!(slot), playing: false, sampledAt: performance.now() }; command('pause', slot); },
    stop(slot) { generation[slot]++; resolving[slot]?.abort(); clock[slot] = empty(); command('stop', slot); },
    seek(slot, position) { clock[slot] = { ...clock[slot], position, ended: false, sampledAt: performance.now() }; command('seek', slot, { position }); },
    gain(slot, gain) { command('gain', slot, { gain }); }, loop(slot, loop) { command('loop', slot, { loop }); }, fadeOut(slot, seconds) { command('fadeOut', slot, { seconds }); },
    processing(slot, values, trackId) { rates[slot] = processingRate(values); void NativeAudio.command({ action: 'processing', slot, trackId, processing: { rate: rates[slot], pitch: processingPitch(values), volume: values.volume, effects: values.effects } }).catch(() => options.diagnostics?.record('audio', 'processing.failed', { slot }, 'error')); },
    cuts(trackId, cuts) { void NativeAudio.command({ action: 'cuts', trackId, cuts }).catch(() => options.diagnostics?.record('audio', 'cuts.failed', { trackId }, 'warn')); },
    crossfade(from, to, seconds, position, overlap) { clock[to] = { position, playing: true, ended: false, buffering: false, sampledAt: performance.now() }; command('crossfade', from, { to, seconds, position, fadeOut: overlap?.fadeOut ?? seconds, fadeIn: overlap?.fadeIn ?? seconds }); },
    arm(from, to, plan) {
      if (!plan) { void NativeAudio.command({ action: 'disarm', slot: from }).catch(() => {}); return; }
      const { track } = plan;
      void NativeAudio.command({ action: 'arm', slot: from, to, trackId: track.id, at: plan.at, until: plan.until, duration: plan.duration, fadeOut: plan.fadeOut, fadeIn: plan.fadeIn, position: plan.position, metadata: { trackId: track.id, title: track.title, artist: track.artist.name, duration: track.duration, artwork: track.artwork.url ?? '', liked: track.liked } })
        .catch(() => options.diagnostics?.record('system-player', 'arm.failed', { trackId: track.id }, 'warn'));
    },
    queue(queue) {
      lastQueue = queue;
      if (!clientRequested && options.soundCloudClient) { clientRequested = true; void options.soundCloudClient().then(value => { client = value; if (lastQueue) sendQueue(lastQueue); }).catch(() => { clientRequested = false; }); }
      sendQueue(queue);
    },
    async sync() {
      const snapshot = await NativeAudio.sync();
      for (const slot of ['a','b'] as const) {
        const sample = snapshot.slots[slot];
        if (sample.rate) rates[slot] = sample.rate;
        clock[slot] = { ...sample, sampledAt: performance.now() }; late[slot] = false;
      }
      return snapshot;
    },
    clock(slot) { const sample = clock[slot]; return { ...sample, stale: late[slot], rate: rates[slot], position: sample.position + (sample.playing && !sample.buffering && !sample.ended ? Math.min(1.5, (performance.now() - sample.sampledAt) / 1000) * rates[slot] : 0) }; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    dispose() { disposed = true; if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility); resolving.a?.abort(); resolving.b?.abort(); command('dispose'); for (const subscription of subscriptions) void subscription.then(handle => handle.remove()); listeners.clear(); },
  };
}
function webEngine(resolve: Resolve, diagnostics?: DiagnosticsApi): AudioEngine {
  const context = new AudioContext();
  const master = context.createGain();
  let output: Promise<MessagePort | undefined> | undefined;
  let monitored: AudioSlot | undefined, overlapping: AudioSlot | undefined, outputPort: MessagePort | undefined;
  const prepareOutput = () => output ??= connectOutput(context, master, diagnostics).then(port => { outputPort = port; return port; });
  if (diagnostics) void prepareOutput();
  function meter(slot?: AudioSlot, from?: AudioSlot) {
    monitored = slot; overlapping = from;
    if (diagnostics) outputPort?.postMessage(slot ? { trackId: slots[slot].trackId, overlapFrom: from ? slots[from].trackId : undefined } : null);
  }
  let disposed = false, idleTimer: ReturnType<typeof setTimeout> | undefined;
  // A running context renders silence and holds the sound device: it sleeps while nothing plays.
  const idle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (disposed || context.state !== 'running' || !slots.a.media.paused || !slots.b.media.paused) return; diagnostics?.record('audio', 'output.suspended'); void context.suspend().catch(() => {}); }, IDLE_MS);
  };
  // Both slots feed the same peak limiter, including the sum during a crossfade.
  const make = () => {
    const media = new Audio(); media.preload = 'auto'; media.crossOrigin = 'anonymous';
    const source = context.createMediaElementSource(media), volume = context.createGain(), splice = context.createGain(), gain = context.createGain();
    source.connect(volume); const tone = createToneStage(context, volume, splice); splice.connect(gain); gain.connect(master); gain.gain.value = 0;
    return { media, source, volume, splice, finished: false, loop: false, cutTimer: undefined as ReturnType<typeof setTimeout> | undefined, gain, tone, shifter: undefined as AudioWorkletNode | undefined, shift: 1, rate: 1, stretch: 1, bass: undefined as MixSlot['bass'], trackId: '', generation: 0, waiting: false, resolving: undefined as AbortController | undefined, hls: undefined as import('hls.js').default | undefined };
  };
  const slots = { a: make(), b: make() };
  const cuts = new Map<string, Cuts>(), cutsIn = (slot: AudioSlot) => cuts.get(slots[slot].trackId) ?? [];
  function level(slot: AudioSlot, value: number, seconds: number) { const gain = slots[slot].splice.gain, now = context.currentTime; gain.cancelScheduledValues(now); gain.setValueAtTime(seconds ? 1 - value : value, now); if (seconds) gain.linearRampToValueAtTime(value, now + seconds); }
  /** Seeking again to where a track already waits would only delay it. */
  const place = (media: HTMLMediaElement, position: number) => { if (Math.abs(media.currentTime - position) > .001) media.currentTime = position; };
  function leaveCut(slot: AudioSlot) { const target = slots[slot]; clearTimeout(target.cutTimer); target.cutTimer = undefined; target.finished = false; if (cutsIn(slot).length) level(slot, 1, 0); }
  /** The browser starts a repeated track over from the first second of the file, also when that is cut out: such a track is started over here. */
  function applyLoop(slot: AudioSlot) { const target = slots[slot]; target.media.loop = target.loop && !firstSecond(cutsIn(slot)); }
  function jump(slot: AudioSlot, position: number) {
    const target = slots[slot], { media, generation } = target; media.currentTime = position;
    if (media.paused) void media.play().catch(() => {});
    media.addEventListener('seeked', () => { if (generation !== target.generation || target.finished) return; level(slot, 1, SPLICE); watchCuts(slot); }, { once: true });
  }
  /** Waits for the next cut of the playing track and jumps over it. */
  function watchCuts(slot: AudioSlot) {
    const target = slots[slot], { media } = target; clearTimeout(target.cutTimer); target.cutTimer = undefined;
    if (media.paused || target.finished || disposed) return;
    const over = target.loop && !media.loop && Number.isFinite(media.duration) ? [media.duration, FOREVER] as const : undefined;
    const next = cutsIn(slot).find(cut => cut[1] > media.currentTime + .001) ?? over; if (!next) return;
    const ahead = (next[0] - media.currentTime) / Math.max(.25, media.playbackRate);
    if (ahead > MUTE_AHEAD) { target.cutTimer = setTimeout(() => watchCuts(slot), Math.min(1000, (ahead - MUTE_AHEAD) * 1000 + 1)); return; }
    // The sound is closed by the audio clock, one buffer early: that clock moves a whole buffer at a time.
    const gain = target.splice.gain, now = context.currentTime, close = now + Math.max(0, ahead - SPLICE - (context.baseLatency || 0));
    gain.cancelScheduledValues(now); gain.setValueAtTime(1, now); gain.setValueAtTime(1, close); gain.linearRampToValueAtTime(0, close + SPLICE);
    if (ahead > JUMP_AHEAD) { target.cutTimer = setTimeout(() => watchCuts(slot), Math.min(CORRECT_MS, (ahead - JUMP_AHEAD / 2) * 1000)); return; }
    target.cutTimer = setTimeout(() => {
      const end = next[1] >= FOREVER;
      if (end && !target.loop) { target.finished = true; media.pause(); return; }
      jump(slot, end ? firstSecond(cutsIn(slot)) : next[1]);
    }, Math.max(0, ahead) * 1000);
  }
  let endMix: (() => void) | undefined, mixed: AudioSlot | undefined;
  const leaveMix = (slot: AudioSlot) => { endMix?.(); endMix = undefined; setStretch(slots[slot], 1); clearBass(slots[slot], context.currentTime); };
  const listeners = new Set<(event: AudioEvent) => void>();
  for (const slot of ['a', 'b'] as const) {
    const { media } = slots[slot];
    media.addEventListener('waiting', () => slots[slot].waiting = true); media.addEventListener('playing', () => { slots[slot].waiting = false; if (!media.seeking) watchCuts(slot); });
    media.addEventListener('ended', () => { if (!slots[slot].loop || !media.ended) return; clearTimeout(slots[slot].cutTimer); level(slot, 0, 0); jump(slot, firstSecond(cutsIn(slot))); });
    media.addEventListener('error', () => { if (media.currentSrc) for (const listener of listeners) listener({ type: 'error', slot }); });
  }
  return {
    async prepare(slot, track, _intent, load) {
      const readyOutput = prepareOutput();
      const target = slots[slot], token = ++target.generation; if (mixed === slot) { endMix?.(); mixed = undefined; }
      target.resolving?.abort(); const controller = target.resolving = new AbortController();
      const { uri, headers, provider } = streamValue(await resolve(track, controller.signal, load));
      if (token !== target.generation) throw new DOMException('Superseded', 'AbortError');
      target.hls?.destroy(); target.hls = undefined; target.media.pause(); target.waiting = true;
      // Desktop: streams that need headers (User-Agent…) go through ss-media://stream, which <audio> can read.
      const url = desktop && /^https:/.test(uri) ? desktopMediaUrl(uri, headers, desktop.cache ? track.id : undefined) : await mediaUrl(uri);
      if (token !== target.generation) throw new DOMException('Superseded', 'AbortError');
      leaveCut(slot); target.trackId = track.id; applyLoop(slot);
      // A trimmed track waits at its first heard second, so nothing before it is loaded or played.
      const opening = firstSecond(cutsIn(slot));
      const hlsStream = /\.m3u8(?:\?|$)/i.test(url);
      const source = { ...(load ? { run: load.run } : {}), trackId: track.id, provider: provider ?? 'unknown',
        delivery: uri.startsWith('ss-media:') ? 'cache' : uri.startsWith('file:') ? 'file' : hlsStream ? 'hls' : 'stream', outputSampleRate: context.sampleRate };
      const nativeHls = hlsStream && !!target.media.canPlayType('application/vnd.apple.mpegurl');
      // Chromium can report native HLS support while hiding the selected audio format.
      // MediaSource exposes the actual fragments and honours provider request headers.
      const Hls = hlsStream && (desktop || !nativeHls) ? (await import('hls.js')).default : undefined;
      if (token !== target.generation) throw new DOMException('Superseded', 'AbortError');
      if (Hls?.isSupported()) {
        const player = target.hls = new Hls({ startPosition: opening || -1, maxBufferLength: 12, maxMaxBufferLength: 30, xhrSetup(xhr) { for (const [key, value] of Object.entries(headers ?? {})) if (!/^(user-agent|origin|referer)$/i.test(key)) xhr.setRequestHeader(key, value); } });
        if (diagnostics) {
          let bitrate: number | null = null, measured = false, audioOnly = true;
          let format: { codec: string | null; channels: number | null; sampleRate: number | null } | undefined;
          const report = () => {
            if (!format || controller.signal.aborted) return;
            diagnostics.record('audio', 'stream.format', { ...source, ...format, bitrate: audioOnly ? bitrate : null });
            measured = true;
          };
          target.hls.on(Hls.Events.FRAG_LOADED, (_, { frag, payload }) => {
            if (frag.duration <= 0 || frag.sn === 'initSegment' || measured && bitrate !== null) return;
            bitrate = Math.round(payload.byteLength * 8 / frag.duration);
            if (measured) report();
          });
          target.hls.on(Hls.Events.BUFFER_CODECS, (_, { audio, video }) => {
            if (!audio) return;
            audioOnly = !video;
            const fallback = { codec: audio.codec ?? null, channels: audio.metadata?.channelCount ?? null, sampleRate: null };
            const info = audio.initSegment?.length ? import('../../debug/stream-format').then(m => m.formatFromBytes(audio.initSegment!, audio.container)).catch(() => fallback) : Promise.resolve(fallback);
            void info.then(parsed => { format = parsed; report(); });
          });
        }
        if (nativeHls) player.on(Hls.Events.ERROR, (_, error) => {
          if (!error.fatal || controller.signal.aborted || target.hls !== player || target.media.readyState >= 1) return;
          player.destroy(); target.hls = undefined; target.media.src = url; target.media.load();
        });
        const stopRecovery = recoverStream(Hls, player, target.media, reason => { if (target.hls === player) for (const listener of listeners) listener({ type: 'error', slot, reason }); });
        player.on(Hls.Events.DESTROYING, stopRecovery);
        player.loadSource(url); player.attachMedia(target.media);
      } else {
        if (hlsStream && !nativeHls) throw new Error('HLS is not supported');
        target.media.src = url; target.media.load();
      }
      target.media.defaultPlaybackRate = target.rate; setStretch(target, 1); clearBass(target, context.currentTime);
      await new Promise<void>((ok, fail) => {
        const timeout = setTimeout(() => finish(new Error('Audio load timeout')), 25000);
        function finish(error?: Error) { clearTimeout(timeout); target.media.removeEventListener('loadedmetadata', ready); target.media.removeEventListener('error', bad); error ? fail(error) : ok(); }
        const ready = () => finish(), bad = () => finish(new Error('Audio unavailable'));
        target.media.addEventListener('loadedmetadata', ready, { once: true }); target.media.addEventListener('error', bad, { once: true });
        if (target.media.readyState >= 1) finish();
      });
      if (token !== target.generation) throw new DOMException('Superseded', 'AbortError');
      if (opening) target.media.currentTime = opening;
      target.waiting = false;
      if (diagnostics && hlsStream && !target.hls) diagnostics.record('audio', 'stream.format.unavailable', { ...source, reason: 'native-hls' });
      if (diagnostics && !hlsStream) {
        void import('../../debug/stream-format').then(m => m.probeStream(url, target.media.duration, controller.signal))
          .then(format => { if (!controller.signal.aborted) diagnostics.record('audio', 'stream.format', { ...source, ...format }); })
          .catch(() => { if (!controller.signal.aborted) diagnostics.record('audio', 'stream.format.unavailable', source); });
      }
      await readyOutput;
      if (token !== target.generation) throw new DOMException('Superseded', 'AbortError');
    },
    start(slot, position) { const target = slots[slot]; clearTimeout(idleTimer); meter(slot); void context.resume(); leaveCut(slot); place(target.media, landing(cutsIn(slot), position)); void target.media.play().catch(() => { for (const listener of listeners) listener({ type: 'error', slot }); }); watchCuts(slot); },
    pause(slot) { slots[slot].media.pause(); leaveCut(slot); if (monitored === slot) meter(); idle(); }, stop(slot) { idle(); if (monitored === slot) meter(); else if (overlapping === slot) meter(monitored); const target = slots[slot]; if (mixed === slot) { endMix?.(); mixed = undefined; } target.generation++; target.resolving?.abort(); target.media.pause(); leaveCut(slot); target.hls?.destroy(); target.hls = undefined; target.media.removeAttribute('src'); target.media.load(); },
    seek(slot, position) { const media = slots[slot].media; if (media.readyState < 1) return; leaveCut(slot); media.currentTime = landing(cutsIn(slot), position); watchCuts(slot); },
    cuts(trackId, value) { if (value.length) cuts.set(trackId, value); else cuts.delete(trackId); for (const slot of ['a', 'b'] as const) if (slots[slot].trackId === trackId) { leaveCut(slot); applyLoop(slot); if (!value.length) level(slot, 1, 0); watchCuts(slot); } },
    loop(slot, enabled) { const target = slots[slot]; if (target.loop === enabled) return; target.loop = enabled; applyLoop(slot); if (!target.finished) { leaveCut(slot); watchCuts(slot); } },
    gain(slot, value) { clearBass(slots[slot], context.currentTime); const gain = slots[slot].gain.gain; gain.cancelScheduledValues(context.currentTime); gain.setValueAtTime(Math.max(0, Math.min(1, value)), context.currentTime); },
    fadeOut(slot, seconds) { const gain = slots[slot].gain.gain; gain.cancelScheduledValues(context.currentTime); gain.setValueAtTime(gain.value, context.currentTime); gain.linearRampToValueAtTime(0, context.currentTime + seconds); },
    mix(from, to, mix) {
      endMix?.(); mixed = to;
      endMix = startMix(context, master, slots[from], slots[to], mix, position => { this.start(to, position); meter(to, from); }, (event, detail) => diagnostics?.record('audio', event, detail));
    },
    crossfade(from, to, seconds, position, overlap = { duration: seconds, fadeOut: seconds, fadeIn: seconds }) { leaveMix(from); leaveMix(to); this.start(to, position); meter(to, from); const fromCurve = new Float32Array(256), toCurve = new Float32Array(256); for (let index = 0; index < 256; index++) { const gain = overlapGains(index / 255 * seconds, overlap); fromCurve[index] = gain.from; toCurve[index] = gain.to; } for (const [slot, curve] of [[from, fromCurve], [to, toCurve]] as const) { const gain = slots[slot].gain.gain; gain.cancelScheduledValues(context.currentTime); gain.setValueCurveAtTime(curve, context.currentTime, seconds); } },
    clock(slot) { const target = slots[slot], media = target.media; return { position: media.currentTime, playing: !media.paused, ended: media.ended && !target.loop || target.finished, buffering: target.waiting || media.readyState < 3, rate: media.playbackRate }; },
    processing(slot, values) {
      const target = slots[slot], plan = playbackPlan(processingRate(values), processingPitch(values));
      target.rate = plan.rate; setStretch(target, target.stretch); target.media.preservesPitch = plan.preservesPitch;
      target.volume.gain.setTargetAtTime(Math.max(0, Math.min(4, values.volume)), context.currentTime, .03);
      target.tone.apply(values.effects);
      target.shift = plan.shift;
      if (Math.abs(plan.shift - 1) < 1e-3) {
        if (target.shifter) {
          target.source.disconnect(target.shifter); target.shifter.port.postMessage('stop'); target.shifter.disconnect(); target.shifter = undefined;
          target.source.connect(target.volume);
        }
        return;
      }
      void loadPitchShifter(context).then(ok => {
        if (!ok || disposed || Math.abs(target.shift - 1) < 1e-3) return;
        if (!target.shifter) {
          target.shifter = new AudioWorkletNode(context, 'soundsense-pitch', { outputChannelCount: [2] });
          target.source.disconnect(target.volume); target.source.connect(target.shifter).connect(target.volume);
        }
        target.shifter.parameters.get('ratio')!.setValueAtTime(target.shift, context.currentTime);
      });
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    dispose() { disposed = true; clearTimeout(idleTimer); endMix?.(); for (const slot of ['a', 'b'] as const) { this.stop(slot); slots[slot].tone.disconnect(); slots[slot].gain.disconnect(); slots[slot].bass?.disconnect(); } void context.close(); listeners.clear(); },
  };
}
